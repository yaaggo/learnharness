import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lh-study-division-"));
process.env.LH_DATA_DIR = directory;
process.env.LH_AUTH_FILE = path.join(directory, "auth.json");
after(() => fs.rmSync(directory, { recursive: true, force: true }));

const { stores } = await import("../src/server/stores.ts");
const { createStudyDivisionService, StudyDivisionError } = await import("../src/server/study-division.ts");
const { sourceDirectory } = await import("../src/server/source-organization.ts");
const { parseStudyDivisionInput, planStudy, studyDivisionProblems, studyDivisionsView } = await import("../src/core/study-division.ts");
const { needsContinuation, toLlmMessages, nativeInputCause } = await import("../src/core/native-messages.ts");
const { coverageOf } = await import("../src/core/coverage.ts");
const { projectView } = await import("../src/core/view.ts");
const { buildSessionTree } = await import("../src/core/session-folders.ts");
type Input = import("../src/core/study-division.ts").StudyDivisionInput;
type Deps = import("../src/server/study-division.ts").StudyDivisionDeps;
type Message = import("../src/core/native-messages.ts").LhMessage;

/** Ten areas, 43 topics, invented: the shape of a real large request. */
const AREAS: Record<string, string[]> = {
	"Web basics": ["How a page loads", "HTML structure", "CSS layout", "JavaScript events", "HTTP requests"],
	"Supabase": ["Tables and keys", "Sign-in", "Row security", "Realtime channels"],
	"WebRTC": ["Peer connections", "Signaling", "STUN and TURN", "Data channels", "Reconnecting"],
	"Video and audio": ["Frames and codecs", "Bitrate", "Capturing a screen", "Echo and noise"],
	"Electron": ["Main and renderer", "Safe messages", "Windows and tray", "Packaging"],
	"Native Windows": ["Processes", "Input injection", "Screen capture", "Services", "Permissions"],
	"Remote control": ["Mapping the pointer", "Keyboard layouts", "Consent", "Session tokens"],
	"Android": ["Activities", "Services", "Media projection", "Accessibility input"],
	"Interface": ["States", "Feedback", "Accessible controls", "Small screens"],
	"Tests and release": ["Unit tests", "Network failures", "Signing", "Updates"],
};
const study = (): Input => ({
	title: "Remote viewer", goal: "Build a small remote viewer", background: "Knows basic JavaScript",
	areas: Object.entries(AREAS).map(([name, topics], a) => ({
		name, sessions: topics.map((title, t) => ({ id: `s${a}-${t}`, title, teaches: `Everything about ${title}`, ...(t > 0 ? { after: [`s${a}-${t - 1}`] } : {}) })),
	})),
});
const requestFor = (input: Input, callId = "call_1") => ({
	toolCallId: callId, title: input.title, areaNames: input.areas.map((area) => area.name ?? ""),
	sessions: input.areas.flatMap((area) => area.sessions).map(({ id, title }) => ({ id, title })),
});
function conversation(input: unknown = study(), callId = "call_1") {
	const chat = stores.chatStore.createChat("Everything for my project");
	stores.chatStore.saveMessages(chat.id, [
		{ id: `u_${callId}`, role: "user", content: "43 topics", timestamp: 1 },
		{ id: `a_${callId}`, role: "assistant", content: [{ type: "toolCall", id: callId, name: "propose_study_division", arguments: input }], stopReason: "toolUse", timestamp: 2 },
		{ id: `r_${callId}`, role: "toolResult", toolCallId: callId, toolName: "propose_study_division", content: [{ type: "text", text: "shown" }], details: { ok: true }, isError: false, timestamp: 3 },
		{ id: `e_${callId}`, role: "assistant", content: [{ type: "text", text: "Review it in the card." }], stopReason: "stop", timestamp: 4 },
	] as unknown as Message[]);
	return chat.id;
}
const service = (overrides: Partial<Deps> = {}) => createStudyDivisionService({
	chatStore: stores.chatStore, sourceOrganizationStore: stores.sourceOrganizationStore, readDirectory: () => sourceDirectory.read(),
	isBusy: () => false, newSessionSettings: () => ({ model: { provider: "synthetic", id: "model" } }), ...overrides,
});
const code = (expected: string) => (error: unknown) => error instanceof StudyDivisionError && error.code === expected;
const snapshot = () => ({ chats: stores.chatStore.listChats().map((chat) => chat.id).sort(), organization: stores.sourceOrganizationStore.read() });
const messagesOf = (id: string) => stores.chatStore.getChat(id)!.messages;

describe("study division rules", () => {
	it("accepts the large study and the encoded arguments weaker models send", () => {
		const input = study();
		assert.equal(input.areas.flatMap((area) => area.sessions).length, 43);
		assert.deepEqual(studyDivisionProblems(input), []);
		assert.deepEqual(parseStudyDivisionInput({ ...input, areas: JSON.stringify(input.areas) }), input);
		assert.equal(parseStudyDivisionInput({ title: "partial" }), null);
	});

	it("reports unknown, late, repeated and single-session divisions", () => {
		const session = (id: string, after?: string[]) => ({ id, title: id, teaches: id, ...(after ? { after } : {}) });
		const problems = (sessions: ReturnType<typeof session>[]) => studyDivisionProblems({ title: "x", goal: "x", areas: [{ sessions }] }).join("\n");
		assert.match(problems([session("a")]), /at least 2/);
		assert.match(problems([session("a", ["z"]), session("b")]), /not in this division/);
		assert.match(problems([session("a", ["b"]), session("b")]), /listed before/);
		assert.match(problems([session("a"), session("a")]), /Two sessions use the id/);
		assert.match(problems([session("a", ["a"]), session("b")]), /listed before/);
	});

	it("a kept session inherits what its removed prerequisite built on, and empty areas disappear", () => {
		const input = study(), request = requestFor(input);
		request.sessions = request.sessions.filter(({ id }) => id !== "s2-1" && !id.startsWith("s1-"));
		const plan = planStudy(input, request);
		assert.deepEqual(plan.sessions.find((session) => session.id === "s2-2")!.after, ["s2-0"]);
		assert.equal(plan.areas.some((area) => area.name === "Supabase"), false);
	});
});

describe("creating a divided study", () => {
	it("creates folders and sessions in study order, moves only the divided conversation, and starts nothing", () => {
		const other = stores.chatStore.createChat("Unrelated");
		const origin = conversation(), input = study();
		const result = service().create(origin, requestFor(input));
		assert.equal(result.sessions.length, 43);
		const { organization } = snapshot();
		const tree = buildSessionTree(stores.chatStore.listChats(), organization, { query: "" });
		const root = tree.find((node) => node.type === "folder" && node.folder.id === result.folderId);
		assert.ok(root?.type === "folder" && root.folder.name === "Remote viewer");
		assert.deepEqual(root.children.map((node) => node.type === "folder" ? node.folder.name : node.session.id), [...Object.keys(AREAS), origin]);
		for (const node of root.children) if (node.type === "folder")
			assert.deepEqual(node.children.map((child) => child.type === "session" && child.session.title), AREAS[node.folder.name]);
		assert.equal(organization.placements[other.id], undefined);
		for (const { id } of result.sessions) {
			const record = stores.chatStore.getChat(id)!;
			assert.equal(record.messages.length, 1);
			assert.equal(record.turns, undefined);
			assert.equal(record.settings?.model?.id, "model");
			assert.equal(needsContinuation(record.messages), false);
		}
	});

	it("keeps study order after a later session becomes the most recent", () => {
		const origin = conversation(undefined, "call_order");
		const result = service().create(origin, { ...requestFor(study(), "call_order"), title: "Order" });
		const last = result.sessions[4]!.id;
		stores.chatStore.saveMessages(last, [...messagesOf(last), { id: "u", role: "user", content: "start", timestamp: 9 } as Message]);
		const organization = stores.sourceOrganizationStore.read();
		const web = organization.folders.find((folder) => folder.parentId === result.folderId && folder.name === "Web basics")!;
		const root = buildSessionTree(stores.chatStore.listChats(), organization, { query: "" }).find((node) => node.type === "folder" && node.folder.id === result.folderId)!;
		assert.ok(root.type === "folder");
		const folder = root.children.find((node) => node.type === "folder" && node.folder.id === web.id)!;
		assert.ok(folder.type === "folder");
		assert.deepEqual(folder.children.map((node) => node.type === "session" && node.session.title), AREAS["Web basics"]);
	});

	it("gives each session its scope, its prerequisites' ids and what belongs elsewhere, outside the graph", () => {
		const origin = conversation(undefined, "call_context");
		const result = service().create(origin, { ...requestFor(study(), "call_context"), title: "Context" });
		const first = result.sessions[0]!, second = result.sessions[1]!;
		const text = JSON.stringify(toLlmMessages(messagesOf(second.id) as never));
		for (const expected of ["Build a small remote viewer", "Knows basic JavaScript", "2 of 43", "Everything about HTML structure", first.id, "Android: Media projection"]) assert.ok(text.includes(expected), expected);
		assert.equal(text.includes("Everything about Media projection"), false, "other sessions are named, not taught");
		assert.equal(coverageOf(messagesOf(second.id), [], second.id).uncoveredCount, 0);
		assert.equal(nativeInputCause(messagesOf(second.id)[0] as never, []), "neutral");
		assert.deepEqual(projectView(messagesOf(second.id)).map((message) => message.parts[0]!.type), ["data-study-part"]);
	});

	it("tells the divided conversation once, without changing what its tail owes", () => {
		const origin = conversation(undefined, "call_note");
		const before = messagesOf(origin);
		const result = service().create(origin, { ...requestFor(study(), "call_note"), title: "Note" });
		const messages = messagesOf(origin);
		assert.deepEqual(messages.slice(0, -1), before);
		assert.equal(studyDivisionsView(messages).created.call_note!.sessions.length, 43);
		assert.ok(JSON.stringify(toLlmMessages(messages as never)).includes(result.sessions[0]!.id));
		assert.equal(needsContinuation(messages), false);
	});

	it("repeating the confirmation returns the first result", () => {
		const origin = conversation(undefined, "call_twice"), request = { ...requestFor(study(), "call_twice"), title: "Twice" };
		const first = service().create(origin, request);
		const after = snapshot(), messages = messagesOf(origin).length;
		assert.deepEqual(service().create(origin, request), first);
		assert.deepEqual(snapshot(), after);
		assert.equal(messagesOf(origin).length, messages);
	});

	it("sessions keep the model chosen in the divided conversation", () => {
		const origin = conversation(undefined, "call_model"), chosen = { model: { provider: "chosen", id: "tutor" }, thinkingLevel: "high" as const };
		stores.chatStore.saveSettings(origin, chosen);
		const result = service().create(origin, { ...requestFor(study(), "call_model"), title: "Model" });
		assert.deepEqual(stores.chatStore.getChat(result.sessions[3]!.id)!.settings, chosen);
	});

	it("a failure while creating leaves nothing behind, and a retry completes", () => {
		const origin = conversation(undefined, "call_fail"), request = { ...requestFor(study(), "call_fail"), title: "Fail" };
		const before = snapshot();
		let writes = 0;
		const failing = service({ chatStore: { ...stores.chatStore, createSeededChat: (seed) => { if (++writes === 7) throw new Error("disk full"); return stores.chatStore.createSeededChat(seed); } } });
		assert.throws(() => failing.create(origin, request), (error) => code("failed")(error) && /Nothing was created/.test((error as Error).message));
		assert.deepEqual(snapshot(), before);
		const unfiled = service({ sourceOrganizationStore: { read: () => stores.sourceOrganizationStore.read(), write: () => { throw new Error("disk full"); } } });
		assert.throws(() => unfiled.create(origin, request), code("failed"));
		assert.deepEqual(snapshot(), before);
		assert.equal(service().create(origin, request).sessions.length, 43);
	});

	it("an interrupted confirmation is finished, not duplicated", () => {
		const origin = conversation(undefined, "call_resume"), request = { ...requestFor(study(), "call_resume"), title: "Resume" };
		const unnoted = service({ chatStore: { ...stores.chatStore, saveMessages: () => { throw new Error("disk full"); } } });
		assert.throws(() => unnoted.create(origin, request), code("unrecorded"));
		const after = snapshot();
		service().create(origin, request);
		assert.deepEqual(snapshot().chats, after.chats);
		assert.deepEqual(snapshot().organization, after.organization);
	});

	it("asks before using a folder with the same name, ignoring case and accents", () => {
		const existing = sourceDirectory.change({ action: "create-folder", name: "Física", parentId: null }).createdFolderId!;
		const ask = conversation(undefined, "call_same"), request = { ...requestFor(study(), "call_same"), title: "fisica" };
		const before = snapshot();
		assert.throws(() => service().create(ask, request), code("folder-exists"));
		assert.deepEqual(snapshot(), before);
		assert.equal(service().create(ask, { ...request, existing: "use" }).folderId, existing);
		const again = conversation(undefined, "call_other");
		const other = service().create(again, { ...request, toolCallId: "call_other", existing: "new" });
		assert.notEqual(other.folderId, existing);
		assert.equal(stores.sourceOrganizationStore.read().folders.find((folder) => folder.id === other.folderId)!.name, "fisica (2)");
	});

	it("keeps the study inside the folder the conversation was in", () => {
		const college = sourceDirectory.change({ action: "create-folder", name: "College", parentId: null }).createdFolderId!;
		const origin = conversation(undefined, "call_nested");
		sourceDirectory.change({ action: "move", kind: "source", id: origin, parentId: college });
		const result = service().create(origin, { ...requestFor(study(), "call_nested"), title: "Nested" });
		const organization = stores.sourceOrganizationStore.read();
		assert.equal(organization.folders.find((folder) => folder.id === result.folderId)!.parentId, college);
		assert.equal(organization.placements[origin]!.folderId, result.folderId);
	});

	it("refuses a running turn, an unknown proposal and an empty choice without writing", () => {
		const origin = conversation(undefined, "call_guard"), request = { ...requestFor(study(), "call_guard"), title: "Guard" };
		const before = snapshot();
		assert.throws(() => service({ isBusy: () => true }).create(origin, request), code("busy"));
		assert.throws(() => service().create(origin, { ...request, toolCallId: "call_x" }), code("not-found"));
		assert.throws(() => service().create(origin, { ...request, sessions: [] }), code("empty"));
		assert.throws(() => service().create(origin, { ...request, sessions: "all" }), code("invalid"));
		assert.deepEqual(snapshot(), before);
	});
});

describe("study order", () => {
	it("moving a session by hand drops its order from the folder it leaves", () => {
		const origin = conversation(undefined, "call_move");
		const result = service().create(origin, { ...requestFor(study(), "call_move"), title: "Move" });
		const id = result.sessions[0]!.id;
		assert.equal(stores.sourceOrganizationStore.read().placements[id]!.order, 1);
		sourceDirectory.change({ action: "move", kind: "source", id, parentId: null });
		assert.deepEqual(stores.sourceOrganizationStore.read().placements[id], { folderId: null });
	});
});
