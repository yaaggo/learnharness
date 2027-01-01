import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inputAppends, projectView, toLlmMessages, type LhMessage } from "../src/core/index.ts";

const sim = (action: string) => `\`\`\`sim algo\n--- data\nnums = [1, 2]\n--- code python\nx\n--- steps\n1 ${action} :: x\n\`\`\``;
let n = 0;
const user = (text: string) => ({ id: `u${++n}`, role: "user", content: text, timestamp: n }) as LhMessage;
const tutor = (content: unknown[], stopReason = "stop") => ({ id: `a${++n}`, role: "assistant", content, stopReason, timestamp: n, api: "x", provider: "x", model: "x" }) as unknown as LhMessage;
const text = (value: string) => ({ type: "text", text: value });
const quiz = (question: string) => ({ type: "toolCall", id: "q1", name: "quiz", arguments: { question, options: [{ label: "A", value: "a" }, { label: "B", value: "b" }], correctAnswer: "a", explanation: "e" } });
const record = (messages: LhMessage[], kind?: string) => ({ messages, kind }) as never;
const say = (messages: LhMessage[]) => inputAppends(record(messages), { type: "text", text: "ok" });

describe("telling the tutor a simulation failed", () => {
	it("rides before ordinary text, reaches the model, and never shows in the lesson", () => {
		const history = [user("hi"), tutor([text(`Look:\n\n${sim("swap nums 0 7")}\n`)])];
		const added = say(history);
		assert.deepEqual(added.map(({ role }) => role), ["custom", "user"]);
		const wire = JSON.stringify(toLlmMessages([...history, ...added] as never));
		assert.match(wire, /could not be shown[^"]*no position 7/);
		assert.doesNotMatch(JSON.stringify(projectView([...history, ...added])), /could not be shown/);
		assert.deepEqual(say([...history, ...added, tutor([text("fine")])]).map(({ role }) => role), ["user"], "said once");
	});

	it("says nothing when simulations work, or before the tutor wrote one", () => {
		assert.equal(say([user("hi"), tutor([text(sim("swap nums 0 1"))])]).length, 1);
		assert.equal(say([user(sim("swap nums 0 7")), tutor([text("no")])]).length, 1);
		assert.equal(say([user("hi"), tutor([text(sim("swap nums 0 7"))], "aborted")]).length, 1);
	});

	it("says once what the learner did in a simulation, newest input first", () => {
		const history = [user("hi"), tutor([text("Try the test.")])], at = (time: number) => new Date(time).toISOString();
		const withWork = (messages: LhMessage[], time: number) => inputAppends({ messages, learnerWork: { k: { at: at(time), note: "he did the `stroop` test: fine." } } } as never, { type: "text", text: "ok" });
		const now = history.at(-1)!.timestamp + 1000, added = withWork(history, now);
		assert.match(JSON.stringify(added[0]), /Note from the app[^"]*He did the `stroop` test/);
		assert.doesNotMatch(JSON.stringify(projectView([...history, ...added])), /stroop/);
		assert.deepEqual(withWork([...history, ...added], now).map(({ role }) => role), ["user"], "not again with the next message");
	});

	it("joins an answer's own result, leaving the learner's record alone", () => {
		const answer = { kind: "quiz", tool: "quiz", questionText: "Q", options: [], dontKnow: false, answers: [], correct: true, answeredAt: "2027-01-01T00:00:00Z" };
		const history = [user("hi"), tutor([quiz(`Q\n\n${sim("pop other")}`)], "toolUse")];
		const added = inputAppends(record(history), { type: "answer", toolCallId: "q1", answer: answer as never });
		assert.equal(added.length, 1);
		const [result] = added as unknown as [{ role: string; content: { text: string }[]; details: unknown }];
		assert.equal(result.role, "toolResult");
		assert.match(result.content.at(-1)!.text, /no list "other"/);
		assert.deepEqual(result.details, answer);
		assert.equal(say([...history, ...added]).length, 1, "not repeated after the answer");
	});
});
