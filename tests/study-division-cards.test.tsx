import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StudyDivisionCard } from "../components/artifacts/study-division-card.tsx";
import { ChatActionsContext, conversationStarted } from "../components/chat.tsx";
import { ServerEventsProvider } from "../components/server-events.tsx";
import { StudyPartCard, type StudyPartData } from "../components/study-part-card.tsx";
import type { StudyDivisionsView } from "../src/core/index.ts";

const input = { title: "Remote viewer", goal: "Build it", areas: [
	{ name: "Web", sessions: [{ id: "a", title: "Pages", teaches: "HTML" }, { id: "b", title: "Styles", teaches: "CSS", after: ["a"] }] },
	{ name: "Network", sessions: [{ id: "c", title: "Peers", teaches: "WebRTC", after: ["a"] }] },
] };
const render = (node: ReactNode, studies?: StudyDivisionsView) => renderToStaticMarkup(
	<ServerEventsProvider>
		<ChatActionsContext.Provider value={{ chatId: "origin", syncFromServer: async () => {}, sendText: () => {}, openSetup: () => {}, focusComposer: () => {}, studies }}>{node}</ChatActionsContext.Provider>
	</ServerEventsProvider>,
);
const card = (state = "output-available", value: unknown = input) => <StudyDivisionCard part={{ type: "tool-propose_study_division", state, toolCallId: "call", input: value }} />;
const open = { latest: "call", created: {} };

describe("study division card", () => {
	it("shows the whole division and offers creation with its size", () => {
		const html = render(card(), open);
		for (const text of ["Remote viewer", "Web", "Pages", "Styles", "Network", "Peers", "Create 3 sessions", "Ask for changes"]) assert.ok(html.includes(text), text);
		assert.equal(html.match(/After/g)?.length, 1, "only a dependency the order doesn't already show");
	});

	it("shows nothing for a rejected or partial call, and one line once replaced", () => {
		assert.equal(render(card("output-error"), open), "");
		assert.equal(render(card("output-available", { title: "x" }), open), "");
		assert.match(render(card(), { latest: "newer", created: {} }), /Replaced by a newer division/);
	});

	it("becomes the study's map after creation, even if a newer division replaced it", () => {
		const sessions = [{ id: "chat_a", title: "Pages", area: "Web", after: [] }, { id: "chat_c", title: "Peers", area: "Network", after: ["chat_a"] }];
		const html = render(card(), { latest: "newer", created: { call: { role: "created", toolCallId: "call", study: "Remote viewer", sessions } } });
		assert.match(html, /href="\/chat\/chat_a"/);
		assert.match(html, /href="\/chat\/chat_c"/);
		assert.doesNotMatch(html, /Create 3|checkbox/);
	});
});

describe("study session opening", () => {
	const data: StudyPartData = { role: "part", study: "Remote viewer", goal: "Build it", area: "Web", title: "Styles", teaches: "CSS rules", position: 2, total: 3,
		originId: "origin", after: [{ id: "chat_a", title: "Pages" }], next: { id: "chat_c", title: "Peers" } };

	it("offers to start, then folds to one line", () => {
		const fresh = render(<StudyPartCard data={data} started={false} />);
		for (const text of ["Part 2 of 3", "CSS rules", "Start session", "/chat/chat_a", "/chat/chat_c", "/chat/origin"]) assert.ok(fresh.includes(text), text);
		const started = render(<StudyPartCard data={data} started />);
		assert.match(started, /aria-expanded="false"/);
		assert.doesNotMatch(started, /Start session|CSS rules/);
	});

	it("context cards alone do not start a conversation", () => {
		const context = { role: "user", parts: [{ type: "data-study-part" }] };
		assert.equal(conversationStarted([context]), false);
		assert.equal(conversationStarted([context, { role: "user", parts: [{ type: "text" }] }]), true);
		assert.equal(conversationStarted([context, { role: "assistant", parts: [] }]), true);
	});
});
