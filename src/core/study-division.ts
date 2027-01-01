/**
 * Dividing a large study into folders and sessions. The tutor proposes a
 * division (the `propose_study_division` call's input), the learner edits it on
 * the card, and only the learner's confirmation creates anything
 * (server/study-division.ts). Browser-safe: contracts and pure rules only.
 */
import { Type, type Static } from "typebox";
import { healEncodedArguments } from "./argument-heal.ts";
import { newMessageId, type LhMarkerMessage, type LhMessage } from "./native-messages.ts";
import { STUDY_DIVISION_TOOL } from "./pending.ts";
import { boundaryParse } from "./tool-parts.ts";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";

export const MAX_STUDY_SESSIONS = 60;
/** Saved titles and folder names share the sidebar's single line. */
export const MAX_STUDY_NAME = 120;

const studySessionSchema = Type.Object({
	id: Type.String({ minLength: 1, maxLength: 64, description: "Short unique id, used only by `after` in this call." }),
	title: Type.String({ minLength: 1, maxLength: MAX_STUDY_NAME, description: "Session title in the learner's language, short enough for one sidebar line (about 40 characters). No numbering: the order already shows." }),
	teaches: Type.String({ minLength: 1, maxLength: 2000, description: "What this session covers: every topic from the learner's material that belongs here, plus any files or links they tied to those topics." }),
	after: Type.Optional(Type.Array(Type.String(), { description: "Ids of earlier sessions this one builds on directly. Omit when it can be studied on its own." })),
	practice: Type.Optional(Type.Boolean({ description: "true makes it a practice session (problems) instead of a lesson. Only when the learner asked for practice." })),
});

export const studyDivisionInputSchema = Type.Object({
	title: Type.String({ minLength: 1, maxLength: MAX_STUDY_NAME, description: "Name of the study, used for its folder. Short, in the learner's language." }),
	goal: Type.String({ minLength: 1, maxLength: 2000, description: "What the learner wants to be able to do once every session is done." }),
	background: Type.Optional(Type.String({ maxLength: 2000, description: "What every session should start from, as far as you know it: the learner's level, constraints, and where their project or files are. Omit if nothing." })),
	areas: Type.Array(Type.Object({
		name: Type.Optional(Type.String({ maxLength: MAX_STUDY_NAME, description: "Subfolder name. Omit it to put the sessions directly in the study's folder." })),
		sessions: Type.Array(studySessionSchema, { minItems: 1 }),
	}), { minItems: 1, description: "Areas and their sessions, both in study order." }),
});
export type StudyDivisionInput = Static<typeof studyDivisionInputSchema>;
export type StudyDivisionSession = Static<typeof studySessionSchema>;

/** The rules no schema carries; the tutor fixes the list and calls again. */
export function studyDivisionProblems(input: StudyDivisionInput): string[] {
	const problems: string[] = [];
	const sessions = input.areas.flatMap((area) => area.sessions);
	if (sessions.length < 2) problems.push("A division needs at least 2 sessions.");
	if (sessions.length > MAX_STUDY_SESSIONS) problems.push(`At most ${MAX_STUDY_SESSIONS} sessions; this has ${sessions.length}. Join related topics.`);
	if (!input.title.trim()) problems.push("title must not be blank.");
	const names = new Set<string>();
	for (const area of input.areas) {
		const name = studyNameKey(area.name ?? "");
		if (names.has(name)) problems.push(name ? `Two areas are named "${area.name}".` : "Only one area can omit its name.");
		names.add(name);
	}
	const known = new Set(sessions.map((session) => session.id));
	const before = new Set<string>();
	for (const session of sessions) {
		if (!session.title.trim()) problems.push(`Session "${session.id}" has a blank title.`);
		if (before.has(session.id)) problems.push(`Two sessions use the id "${session.id}".`);
		for (const id of session.after ?? []) {
			if (!known.has(id)) problems.push(`Session "${session.id}" comes after "${id}", which is not in this division.`);
			else if (!before.has(id)) problems.push(`Session "${session.id}" comes after "${id}", so "${id}" must be listed before it.`);
		}
		before.add(session.id);
	}
	return problems;
}

/** The tool boundary's own chain (heal, convert, check, rules) over the raw
 * arguments a record keeps; null for a partial or rejected call. */
export function parseStudyDivisionInput(raw: unknown): StudyDivisionInput | null {
	const input = boundaryParse<StudyDivisionInput>(studyDivisionInputSchema, healEncodedArguments(raw, studyDivisionInputSchema));
	return input && studyDivisionProblems(input).length === 0 ? input : null;
}

/** The learner's version of one proposal. Everything else stays as proposed. */
export interface StudyDivisionRequest {
	/** The proposal: its tool call in the conversation being divided. */
	toolCallId: string;
	title: string;
	/** One name per proposed area, in order; ignored for an unnamed area. */
	areaNames: string[];
	/** The sessions kept, by proposal id. */
	sessions: { id: string; title: string }[];
	/** The answer when a folder with this name already exists. */
	existing?: "use" | "new";
}

export function parseStudyDivisionRequest(raw: unknown): StudyDivisionRequest | null {
	const text = (value: unknown): value is string => typeof value === "string" && value.length <= 400;
	if (!raw || typeof raw !== "object") return null;
	const { toolCallId, title, areaNames, sessions, existing } = raw as Record<string, unknown>;
	if (!text(toolCallId) || !text(title) || !Array.isArray(areaNames) || !areaNames.every(text) || !Array.isArray(sessions)) return null;
	if (existing !== undefined && existing !== "use" && existing !== "new") return null;
	if (!sessions.every((s) => s && typeof s === "object" && text(s.id) && text(s.title))) return null;
	return { toolCallId, title, areaNames, sessions: sessions.map(({ id, title }) => ({ id, title })), ...(existing ? { existing } : {}) };
}

export interface PlannedStudySession { id: string; title: string; teaches: string; area: number; practice: boolean; after: string[] }
export interface PlannedStudy { title: string; goal: string; background?: string; areas: { index: number; name: string | null }[]; sessions: PlannedStudySession[] }

const cleanName = (value: string, fallback: string) => value.replace(/\s+/g, " ").trim().slice(0, MAX_STUDY_NAME) || fallback;
/** Folder names match without regard to case, accents or spacing. */
export const studyNameKey = (name: string): string => name.replace(/\s+/g, " ").trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** What confirming creates: the proposal with the learner's edits. A session
 * that depended on a removed one inherits what the removed one built on. */
export function planStudy(input: StudyDivisionInput, request: StudyDivisionRequest): PlannedStudy {
	const kept = new Map(request.sessions.map((session) => [session.id, session.title]));
	const proposed = new Map(input.areas.flatMap((area) => area.sessions).map((session) => [session.id, session]));
	const prerequisites = (session: StudyDivisionSession): string[] => [...new Set((session.after ?? [])
		.flatMap((id) => kept.has(id) ? [id] : prerequisites(proposed.get(id)!)))];
	const sessions: PlannedStudySession[] = [];
	const areas: PlannedStudy["areas"] = [];
	input.areas.forEach((area, index) => {
		const own = area.sessions.filter((session) => kept.has(session.id));
		if (own.length === 0) return;
		const name = area.name?.trim();
		areas.push({ index, name: name ? cleanName(request.areaNames[index] ?? name, name) : null });
		for (const session of own) sessions.push({
			id: session.id, title: cleanName(kept.get(session.id)!, session.title), teaches: session.teaches, area: index,
			practice: session.practice === true, after: prerequisites(session),
		});
	});
	return { title: cleanName(request.title, input.title), goal: input.goal, ...(input.background?.trim() ? { background: input.background } : {}), areas, sessions };
}

// ─── saved records ───────────────────────────────────────────────────────────

export interface StudySessionRef { id: string; title: string }
/** UI payload of the `study-division` marker; never sent to a model. */
export type StudyDivisionDetails =
	/** Opens a session made by a division. */
	| { role: "part"; study: string; goal: string; area: string | null; title: string; teaches: string; position: number; total: number;
		originId: string; after: StudySessionRef[]; next: StudySessionRef | null }
	/** In the divided conversation, once the learner created the sessions. */
	| { role: "created"; toolCallId: string; study: string; sessions: (StudySessionRef & { area: string | null; after: string[] })[] };

const marker = (content: string, details: StudyDivisionDetails): LhMarkerMessage => ({
	id: newMessageId(), role: "custom", customType: "study-division", content, display: true, details, timestamp: Date.now(),
});

/** The opening context of one created session. Bracketed like every injected
 * context: markers reach the model in the learner's voice channel. */
export function newStudyPartMessage(plan: PlannedStudy, index: number, sessionIds: ReadonlyMap<string, string>, originId: string): LhMarkerMessage {
	const session = plan.sessions[index]!;
	const areaName = (area: number) => plan.areas.find((entry) => entry.index === area)?.name ?? null;
	const ref = (id: string): StudySessionRef => ({ id: sessionIds.get(id)!, title: plan.sessions.find((s) => s.id === id)!.title });
	const after = session.after.map(ref);
	const next = plan.sessions[index + 1];
	const others = plan.sessions.filter((other) => other !== session && !session.after.includes(other.id));
	const lines = [
		"[Session context] — this session is one part of a larger study. The learner approved this division; it is not a new request to divide.",
		"",
		`Study: ${plan.title}`,
		`Goal of the whole study: ${plan.goal}`,
		...(plan.background ? [`Known about the learner: ${plan.background}`] : []),
		"",
		`This session, ${index + 1} of ${plan.sessions.length}${areaName(session.area) ? ` (${areaName(session.area)})` : ""}: ${session.title}`,
		`Covers: ${session.teaches}`,
		...(after.length > 0 ? ["", "Builds on these sessions. They may not have been studied yet, so check before relying on them (`list_propositions` and the session tools take these ids, when available):",
			...after.map((s) => `- [${s.id}] ${s.title}`)] : []),
		...(others.length > 0 ? ["", "Left to the other sessions. Don't teach these here; name the session when one comes up:",
			...others.map((other) => `- ${areaName(other.area) ? `${areaName(other.area)}: ` : ""}${other.title}`)] : []),
	];
	return marker(lines.join("\n"), {
		role: "part", study: plan.title, goal: plan.goal, area: areaName(session.area), title: session.title, teaches: session.teaches,
		position: index + 1, total: plan.sessions.length, originId, after, next: next ? ref(next.id) : null,
	});
}

/** Tells the divided conversation's tutor what the learner created. */
export function newStudyCreatedMessage(plan: PlannedStudy, toolCallId: string, sessionIds: ReadonlyMap<string, string>): LhMarkerMessage {
	const areaName = (area: number) => plan.areas.find((entry) => entry.index === area)?.name ?? null;
	return marker([
		`[Session context] — the learner confirmed the division and created these sessions in the folder "${plan.title}":`,
		...plan.sessions.map((s) => `- [${sessionIds.get(s.id)}] ${areaName(s.area) ? `${areaName(s.area)}: ` : ""}${s.title}`),
		"The lessons happen in those sessions. This conversation stays as the study's overview.",
	].join("\n"), {
		role: "created", toolCallId, study: plan.title,
		sessions: plan.sessions.map((s) => ({ id: sessionIds.get(s.id)!, title: s.title, area: areaName(s.area), after: s.after.map((id) => sessionIds.get(id)!) })),
	});
}

const isMarker = (message: LhMessage): message is LhMarkerMessage => message.role === "custom" && message.customType === "study-division";

/** The accepted proposal behind a card, or null when that call never showed one. */
export function savedStudyProposal(messages: readonly LhMessage[], toolCallId: string): StudyDivisionInput | null {
	const accepted = messages.some((message) => message.role === "toolResult" && (message as ToolResultMessage).toolCallId === toolCallId &&
		(message as ToolResultMessage).toolName === STUDY_DIVISION_TOOL && !(message as ToolResultMessage).isError);
	if (!accepted) return null;
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i]!;
		if (message.role !== "assistant") continue;
		for (const block of (message as AssistantMessage).content) {
			if (block.type === "toolCall" && block.id === toolCallId && block.name === STUDY_DIVISION_TOOL) return parseStudyDivisionInput(block.arguments);
		}
	}
	return null;
}

export function createdStudyOf(messages: readonly LhMessage[], toolCallId?: string): Extract<StudyDivisionDetails, { role: "created" }> | null {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i]!;
		if (!isMarker(message)) continue;
		const details = message.details as StudyDivisionDetails;
		if (details?.role === "created" && (toolCallId === undefined || details.toolCallId === toolCallId)) return details;
	}
	return null;
}

export interface StudyDivisionsView {
	/** The newest shown proposal; an older card says it was replaced. */
	latest: string | null;
	created: Readonly<Record<string, Extract<StudyDivisionDetails, { role: "created" }>>>;
}

/** What the conversation's proposal cards need from its record. */
export function studyDivisionsView(messages: readonly LhMessage[]): StudyDivisionsView {
	let latest: string | null = null;
	const created: Record<string, Extract<StudyDivisionDetails, { role: "created" }>> = {};
	for (const message of messages) {
		if (message.role === "toolResult" && (message as ToolResultMessage).toolName === STUDY_DIVISION_TOOL && !(message as ToolResultMessage).isError) {
			latest = (message as ToolResultMessage).toolCallId;
		} else if (isMarker(message) && (message.details as StudyDivisionDetails)?.role === "created") {
			const details = message.details as Extract<StudyDivisionDetails, { role: "created" }>;
			created[details.toolCallId] = details;
		}
	}
	return { latest, created };
}
