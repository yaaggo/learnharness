import { createHash } from "node:crypto";
import { emit } from "../core/events.ts";
import type { ChatStore, SourceOrganizationStore } from "../core/ports.ts";
import type { ChatSettings } from "../core/contracts.ts";
import { MAX_STUDY_NAME, createdStudyOf, newStudyCreatedMessage, newStudyPartMessage, parseStudyDivisionRequest, planStudy, savedStudyProposal, studyNameKey, type StudyDivisionRequest } from "../core/study-division.ts";
import { placementOf, type SourceDirectory, type SourceFolder, type SourceOrganization } from "../core/source-organization.ts";
import { chatDeletionReserved } from "./chat-deletion-reservation.ts";
import { compactionInFlight } from "./compaction.ts";
import { requireFolderScopesUnchanged } from "./folder-deletion-scope.ts";
import { sourceDirectory } from "./source-organization.ts";
import { stores } from "./stores.ts";
import { isTurnRunning } from "./turn-liveness.ts";

export class StudyDivisionError extends Error {
	readonly status: number;
	readonly code: string;
	constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

export interface StudyDivisionDeps {
	chatStore: ChatStore;
	sourceOrganizationStore: SourceOrganizationStore;
	readDirectory(): SourceDirectory;
	/** A turn, compaction or deletion that owns the conversation's record. */
	isBusy(chatId: string): boolean;
	/** The new-session default, when the divided conversation has no model of its own. */
	newSessionSettings(): ChatSettings | undefined;
}

export interface StudyDivisionResult {
	folderId: string;
	sessions: { id: string; title: string }[];
}

/** Stable per proposal, so a repeated or resumed confirmation finds what the
 * first one made instead of making it again. */
const derivedId = (prefix: string, ...parts: string[]) => `${prefix}_${createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 20)}`;

/**
 * The learner's confirmation of one proposed division. Runs on one stack with
 * synchronous stores, so two confirmations never interleave. Sessions are
 * written first, then folders and placements in ONE organization write: until
 * that write lands nothing is filed, and a failure removes the sessions this
 * call made. Existing sessions are never renamed, moved or deleted; only the
 * divided conversation itself joins the study's folder.
 */
export function createStudyDivisionService(deps: StudyDivisionDeps) {
	function create(chatId: string, raw: unknown): StudyDivisionResult {
		const request = parseStudyDivisionRequest(raw);
		if (!request) throw new StudyDivisionError(400, "invalid", "Invalid study division request.");
		const origin = deps.chatStore.getChat(chatId);
		if (!origin) throw new StudyDivisionError(404, "not-found", "Session not found.");
		const input = savedStudyProposal(origin.messages, request.toolCallId);
		if (!input) throw new StudyDivisionError(404, "not-found", "This proposal is no longer in the session.");
		const done = createdStudyOf(origin.messages, request.toolCallId);
		if (done) {
			const placed = placementOf(deps.sourceOrganizationStore.read(), chatId)?.folderId;
			return { folderId: placed ?? "", sessions: done.sessions.map(({ id, title }) => ({ id, title })) };
		}
		if (deps.isBusy(chatId)) throw new StudyDivisionError(409, "busy", "Wait for the tutor to finish, then create the sessions.");
		const plan = planStudy(input, request);
		if (plan.sessions.length === 0) throw new StudyDivisionError(400, "empty", "Choose at least one session.");

		const directory = deps.readDirectory();
		const sessionIds = new Map(plan.sessions.map((session) => [session.id, derivedId("chat", chatId, request.toolCallId, session.id)]));
		const { organization, folderId } = placeStudy(directory.organization, chatId, request, plan, sessionIds);
		const existing = new Set(directory.sources.map((source) => source.id));
		requireFolderScopesUnchanged({ organization, sources: [...directory.sources, ...[...sessionIds.values()].filter((id) => !existing.has(id))
			.map((id) => ({ id, kind: "chat" as const, label: null, createdAt: null }))] });

		// The learner chose this conversation's model for this study.
		const settings = origin.settings?.model ? origin.settings : deps.newSessionSettings();
		const made: string[] = [];
		try {
			plan.sessions.forEach((session, index) => {
				const id = sessionIds.get(session.id)!;
				const isNew = deps.chatStore.getChat(id) === null;
				deps.chatStore.createSeededChat({
					id, title: session.title, ...(session.practice ? { kind: "practice" as const } : {}),
					messages: [newStudyPartMessage(plan, index, sessionIds, chatId)], ...(settings ? { settings } : {}),
				});
				if (isNew) made.push(id);
			});
			deps.sourceOrganizationStore.write(organization);
		} catch (error) {
			const left = made.filter((id) => { try { return !deps.chatStore.deleteChat(id); } catch { return true; } });
			console.error(`[chat ${chatId}] study division failed:`, error);
			throw new StudyDivisionError(500, "failed", left.length === 0
				? "Could not create the sessions. Nothing was created; try again."
				: "Could not finish creating the sessions. Some were left outside the folder; try again to finish.");
		}
		// Everything exists from here. The note to the tutor and the card's
		// created state share one marker; a failed write is retried by the
		// same button, which finds the sessions above and only adds the note.
		try { deps.chatStore.saveMessages(chatId, [...origin.messages, newStudyCreatedMessage(plan, request.toolCallId, sessionIds)]); }
		catch (error) {
			console.error(`[chat ${chatId}] study division note failed:`, error);
			throw new StudyDivisionError(500, "unrecorded", "The sessions were created, but this conversation could not be updated. Try again to finish.");
		}
		emit("record-changed", { chatId });
		return { folderId, sessions: plan.sessions.map((session) => ({ id: sessionIds.get(session.id)!, title: session.title })) };
	}
	return { create };
}

/** Folders, placements and study order for one plan. Pure over `state`. */
function placeStudy(state: SourceOrganization, chatId: string, request: StudyDivisionRequest, plan: ReturnType<typeof planStudy>, sessionIds: ReadonlyMap<string, string>) {
	const next = structuredClone(state);
	const home = placementOf(next, chatId)?.folderId ?? null;
	const rootId = derivedId("folder", chatId, request.toolCallId);
	const createdAt = new Date().toISOString();
	const child = (parentId: string | null, name: string) => next.folders.find((f) => f.parentId === parentId && studyNameKey(f.name) === studyNameKey(name));

	let root = next.folders.find((folder) => folder.id === rootId);
	if (!root) {
		// Dividing from inside a folder of that name means that folder.
		const current = next.folders.find((folder) => folder.id === home && studyNameKey(folder.name) === studyNameKey(plan.title));
		const same = current ?? child(home, plan.title);
		if (same && !request.existing) throw new StudyDivisionError(409, "folder-exists", `There is already a folder named "${same.name}".`);
		if (same && request.existing === "use") root = same;
		else {
			const parentId = current ? current.parentId : home;
			let name = plan.title;
			for (let n = 2; child(parentId, name); n++) name = `${plan.title.slice(0, MAX_STUDY_NAME - 5)} (${n})`;
			root = { id: rootId, name, parentId, createdAt };
			next.folders.push(root);
		}
	}
	const reused = root.id !== rootId;
	/** After everything already ordered in that folder. */
	const firstOrder = (folderId: string) => 1 + Math.max(0,
		...next.folders.filter((f) => f.parentId === folderId).map((f) => f.order ?? 0),
		...Object.values(next.placements).filter((p) => p.folderId === folderId).map((p) => p.order ?? 0));
	let folderOrder = firstOrder(root.id);
	for (const area of plan.areas) {
		let folder: SourceFolder = root;
		if (area.name !== null) {
			const areaId = derivedId("folder", chatId, request.toolCallId, String(area.index));
			const found = next.folders.find((f) => f.id === areaId) ?? (reused ? child(root.id, area.name) : undefined);
			folder = found ?? { id: areaId, name: area.name, parentId: root.id, createdAt, order: folderOrder++ };
			if (!found) next.folders.push(folder);
		}
		let order = firstOrder(folder.id);
		for (const session of plan.sessions) {
			const id = sessionIds.get(session.id)!;
			if (session.area !== area.index || placementOf(next, id)) continue;
			next.placements = { ...next.placements, [id]: { folderId: folder.id, order: order++ } };
		}
	}
	// The divided conversation leads its study, ahead of the sessions beside it.
	if (home !== root.id) next.placements = { ...next.placements, [chatId]: { ...placementOf(next, chatId), folderId: root.id, order: 0 } };
	return { organization: next, folderId: root.id };
}

export const studyDivision = createStudyDivisionService({
	chatStore: stores.chatStore,
	sourceOrganizationStore: stores.sourceOrganizationStore,
	readDirectory: () => sourceDirectory.read(),
	isBusy: (id) => isTurnRunning(id) || compactionInFlight(id) || chatDeletionReserved(id),
	newSessionSettings: () => {
		const strong = stores.settingsStore.readSettings()?.models?.strong;
		return strong?.model ? { model: { provider: strong.model.provider, id: strong.model.id }, thinkingLevel: strong.thinkingLevel } : undefined;
	},
});
