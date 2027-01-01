import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { MessageResponse } from "../components/ai-elements/message.tsx";
import { DismissedQuestionCard } from "../components/dismissed-question-card.tsx";
import { HostMarkdown } from "../components/host-markdown.tsx";
import { ProblemCard } from "../components/practice-cards.tsx";
import { ProblemReleasedContext, SIMULATION_LOCK_ATTRIBUTE, SimulationLockContext } from "../components/simulation/lock.tsx";
import { createProberAgent, createPracticeAgent, createTeacherAgent, type AgentBuildOptions } from "../src/agent/teacher-agent.ts";

const ALGO = "```sim algo\n--- data\nnums = [5, 2]\n--- code python\nswap(nums)\n--- steps\n1 swap nums 0 1 ; print SECRET :: The `swap` explained.\n```";
const LOCKED = /The run unlocks (?:after your answer|when the problem ends)\./;

let root: Root | undefined;
const saved = new Map<string, unknown>();
async function mount(node: ReactNode) {
	const { window, document } = parseHTML("<!doctype html><html><head></head><body><div id=root></div></body></html>");
	const globals: Record<string, unknown> = { window, document, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
		HTMLElement: window.HTMLElement, HTMLIFrameElement: class {}, Node: window.Node, getComputedStyle: () => ({ fontFamily: "sans" }) };
	for (const [name, value] of Object.entries(globals)) {
		if (!saved.has(name)) saved.set(name, Reflect.get(globalThis, name));
		Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	}
	root = createRoot(document.querySelector("#root")!);
	await act(async () => { root!.render(node); });
	const container = document.querySelector("#root")! as unknown as HTMLElement;
	const button = (label: string) => [...container.querySelectorAll("button")].find(candidate => candidate.textContent === label);
	return { container, button, async press(label: string) { await act(async () => { button(label)!.dispatchEvent(new window.Event("click", { bubbles: true })); }); } };
}
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	for (const [name, value] of saved) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	saved.clear();
});
const cells = (container: HTMLElement) => [...container.querySelectorAll("[role=listitem] > div:first-child")].map(node => node.textContent);

describe("a simulation in the lesson", () => {
	it("starts at the scene, steps forward and back, and stops at the ends", async () => {
		const view = await mount(<MessageResponse>{ALGO}</MessageResponse>);
		assert.deepEqual(cells(view.container), ["5", "2"]);
		assert.match(view.container.textContent!, /Before the code runs/);
		await view.press("Back");
		await view.press("Next");
		assert.deepEqual(cells(view.container), ["2", "5"]);
		assert.match(view.container.textContent!, /The swap explained\./);
		assert.equal(view.container.querySelector('[aria-current="step"]')?.textContent, "swap(nums)");
		await view.press("Next");
		assert.deepEqual(cells(view.container), ["2", "5"]);
		await view.press("Back");
		assert.deepEqual(cells(view.container), ["5", "2"]);
	});

	it("shows readable code, never a partial picture, when a step is impossible", async () => {
		const { container, button } = await mount(<MessageResponse>{ALGO.replace("swap nums 0 1", "swap nums 0 7")}</MessageResponse>);
		assert.match(container.textContent!, /swap\(nums\)[\s\S]*could not be shown/);
		assert.equal(cells(container).length, 0);
		assert.equal(button("Next"), undefined);
		assert.match(container.querySelector("[data-simulation-error]")!.getAttribute("data-simulation-error")!, /position 7/);
	});

	it("waits for the whole fence while the tutor is writing", async () => {
		const done = `${ALGO.replace("explained", "shown")}\n\nMore.\n\n`;
		for (const length of [12, 20, 60, ALGO.length - 4]) {
			const { container } = await mount(<MessageResponse streaming>{done + ALGO.slice(0, length)}</MessageResponse>);
			const [first, second] = container.querySelectorAll('[data-testid="code-simulation"]');
			assert.ok(first!.querySelector("[role=listitem]"), "a finished one stays usable");
			if (length > 12) assert.ok(second!.querySelector('[aria-busy="true"]'), String(length));
			assert.doesNotMatch(container.textContent!, /could not be shown/);
			await act(async () => root!.unmount());
		}
	});
});

describe("a simulation in an exercise", () => {
	const assertLocked = (container: HTMLElement) => {
		assert.match(container.textContent!, LOCKED);
		assert.deepEqual(cells(container), ["5", "2"]);
		assert.doesNotMatch(container.innerHTML, /SECRET|explained/, "nothing in the page gives the run away");
	};

	it("shows only the scene while the host locks it", async () => {
		const { container, button } = await mount(<SimulationLockContext.Provider value="question"><MessageResponse>{ALGO}</MessageResponse></SimulationLockContext.Provider>);
		assertLocked(container);
		assert.equal(button("Next"), undefined);
	});

	it("locks plugin question text from the element the host marked", async () => {
		const marked = await mount(<div {...{ [SIMULATION_LOCK_ATTRIBUTE]: "" }}><HostMarkdown text={ALGO} /></div>);
		assertLocked(marked.container);
		await act(async () => root!.unmount());
		const open = await mount(<HostMarkdown text={ALGO} />);
		assert.ok(open.button("Next"));
	});

	it("stays locked in a dismissed question and in an open problem, and opens with the conclusion", async () => {
		const dismissed = await mount(<DismissedQuestionCard label="Check" question={ALGO} />);
		assertLocked(dismissed.container);
		await act(async () => root!.unmount());
		const card = <ProblemCard part={{ type: "tool-problem", state: "output-available", toolCallId: "call", input: { statement: ALGO } }} />;
		const posed = await mount(card);
		assertLocked(posed.container);
		await act(async () => root!.unmount());
		const concluded = await mount(<ProblemReleasedContext.Provider value={id => id === "call"}>{card}</ProblemReleasedContext.Provider>);
		assert.ok(concluded.button("Next"));
	});
});

describe("telling the tutor", () => {
	const engine = { model: { provider: "synthetic", id: "synthetic", api: "synthetic" }, streamFn: () => { throw new Error("no model"); } } as unknown as AgentBuildOptions["engine"];
	const ctx = { chatId: "chat_x", chatStore: { getChat: () => null }, jobStore: {}, spawn: () => {}, deliver: () => {} } as never;
	const told = (agent: { state: { systemPrompt: string } }) => agent.state.systemPrompt.includes("## Code simulations");

	it("every teaching agent knows simulations until the learner turns them off", () => {
		for (const create of [createProberAgent, createTeacherAgent, createPracticeAgent]) {
			assert.equal(told(create(ctx, { engine, chatId: "chat_x" })), true);
			assert.equal(told(create(ctx, { engine, chatId: "chat_x", toolToggles: { simulations: false } })), false);
		}
		const kind = { id: "plugin:kind", prompts: { teacher: "Kind prompt" } } as const;
		assert.equal(told(createTeacherAgent(ctx, { engine, sessionKind: kind, toolToggles: {} })), true);
		assert.equal(told(createTeacherAgent(ctx, { engine, sessionKind: kind, toolToggles: { simulations: false } })), false);
	});
});
