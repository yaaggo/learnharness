import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createPracticeAgent, createProberAgent, createTeacherAgent, type AgentBuildOptions } from "../src/agent/teacher-agent.ts";
import { studyDivisionTool } from "../src/agent/tools/study-division.ts";
import { STUDY_DIVISION_TOOL } from "../src/core/pending.ts";

const engine = { model: { provider: "synthetic", id: "synthetic", api: "synthetic" }, streamFn: () => createAssistantMessageEventStream() } as unknown as AgentBuildOptions["engine"];
const ctx = { chatId: "chat_x", chatStore: { getChat: () => null }, jobStore: {}, spawn: () => {}, deliver: () => {} } as never;
const DOCTRINE = "## Dividing a large study";
const offered = (agent: { state: { tools: { name: string }[]; systemPrompt: string } }) => {
	const tool = agent.state.tools.some(({ name }) => name === STUDY_DIVISION_TOOL);
	assert.equal(agent.state.systemPrompt.includes(DOCTRINE), tool, "the doctrine composes exactly with its tool");
	return tool;
};

describe("offering to divide a study", () => {
	const options: AgentBuildOptions = { engine, chatId: "chat_x", studyDivision: true, toolToggles: {} };

	it("both lesson agents can offer it; practice and plugin kinds cannot", () => {
		assert.equal(offered(createProberAgent(ctx, options)), true);
		assert.equal(offered(createTeacherAgent(ctx, options)), true);
		assert.equal(offered(createPracticeAgent(ctx, options)), false);
		assert.equal(offered(createProberAgent(ctx, { ...options, sessionKind: { id: "plugin:kind", prompts: { prober: "Kind prompt" } } })), false);
	});

	it("the learner's switch and a host without creation remove it", () => {
		assert.equal(offered(createProberAgent(ctx, { ...options, toolToggles: { [STUDY_DIVISION_TOOL]: false } })), false);
		assert.equal(offered(createProberAgent(ctx, { ...options, studyDivision: undefined })), false);
	});

	it("showing a division creates nothing and a bad one is returned to the tutor", async () => {
		const session = (id: string, after?: string[]) => ({ id, title: id, teaches: id, ...(after ? { after } : {}) });
		const shown = await studyDivisionTool.execute("call", { title: "x", goal: "x", areas: [{ sessions: [session("a"), session("b", ["a"])] }] });
		assert.deepEqual(shown.details, { ok: true });
		assert.match(JSON.stringify(shown.content), /only the learner creates/);
		const refused = await studyDivisionTool.execute("call", { title: "x", goal: "x", areas: [{ sessions: [session("a", ["b"]), session("b")] }] });
		assert.equal((refused as { isError?: boolean }).isError, true);
	});
});
