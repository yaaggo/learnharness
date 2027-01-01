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

const kept = new Map<string, string>();
const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
let root: Root | undefined;
const saved = new Map<string, unknown>();
async function mount(node: ReactNode) {
	const { window, document } = parseHTML("<!doctype html><html><head></head><body><div id=root></div></body></html>");
	const globals: Record<string, unknown> = { window, document, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
		sessionStorage: storage, DOMParser: class { parseFromString(html: string) { return parseHTML(`<!doctype html><html><head></head><body>${html}</body></html>`).document; } },
		HTMLElement: window.HTMLElement, HTMLIFrameElement: class {}, Node: window.Node, getComputedStyle: () => ({ fontFamily: "sans" }) };
	for (const [name, value] of Object.entries(globals)) {
		if (!saved.has(name)) saved.set(name, Reflect.get(globalThis, name));
		Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	}
	root = createRoot(document.querySelector("#root")!);
	await act(async () => { root!.render(node); });
	const container = document.querySelector("#root")! as unknown as HTMLElement;
	const button = (label: string) => [...container.querySelectorAll("button")].find(candidate => candidate.textContent === label);
	return { container, button, async key(name: string) { await act(async () => { button("Next")!.dispatchEvent(Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key: name })); }); }, async press(label: string) { await act(async () => { button(label)!.dispatchEvent(new window.Event("click", { bubbles: true })); }); } };
}
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	kept.clear();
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

	it("steps with the arrows, jumps to a clicked line, and returns to the step it was left at", async () => {
		const source = "```sim algo\n--- data\nn = 1\n--- code python\na\nb\nc\n--- steps\n1 var n = n + 1\n2 var n = n + 1\n1 var n = n + 1\n```";
		const first = await mount(<MessageResponse>{source}</MessageResponse>);
		const counter = (container: HTMLElement) => /(\d)\/3/.exec(container.textContent!)![1];
		await first.key("ArrowRight"); await first.key("ArrowRight"); await first.key("ArrowLeft");
		assert.equal(counter(first.container), "1");
		const line = (text: string) => [...first.container.querySelectorAll("pre code > span")].find(node => node.textContent === text)!;
		const click = (node: Element) => act(async () => { node.dispatchEvent(new window.Event("click", { bubbles: true })); });
		await click(line("a")); assert.equal(counter(first.container), "3", "the next time the line runs");
		await click(line("a")); assert.equal(counter(first.container), "1", "then from the start");
		await click(line("c")); assert.equal(counter(first.container), "1", "no step runs this line");
		await click(line("b"));
		await act(async () => root!.unmount());
		assert.equal(counter((await mount(<MessageResponse>{source}</MessageResponse>)).container), "2");
	});

	it("marks what the code would fail to find, and draws trees and calls", async () => {
		const web = await mount(<MessageResponse>{"```sim web\n--- page\n<i class=\"a\"></i>\n--- code py\n.a .b\n--- steps\n1 extract .b in .a => b\n```"}</MessageResponse>);
		await web.press("Next");
		assert.match(web.container.querySelector("td .text-error")!.textContent!, /not found/);
		await act(async () => root!.unmount());
		const { container, press } = await mount(<MessageResponse>{"```sim algo\n--- data\ntree t = 2(1, 3)\n--- code py\nx\n--- steps\n1 call f(2) ; at t 2\n1 call f(1)\n1 return 7\n```"}</MessageResponse>);
		assert.equal(container.querySelectorAll("svg circle").length, 3);
		await press("Next"); await press("Next"); await press("Next");
		assert.match(container.textContent!, /f\(1\)→ 7/);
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

	it("gives the learner what the exercise depends on: the page's HTML and the server's routes", async () => {
		const locked = (source: string) => mount(<SimulationLockContext.Provider value="question"><MessageResponse>{source}</MessageResponse></SimulationLockContext.Provider>);
		const web = await locked('```sim web\n--- page\n<p class="price">9</p>\n--- code py\nx\n--- steps\n1 select .price :: SECRET\n```');
		assert.match(web.container.textContent!, /<p class="price">9<\/p>/);
		await web.press("Page");
		assert.ok(web.container.querySelector('[data-testid="simulation-page"]'));
		await act(async () => root!.unmount());
		const http = await locked("```sim http\n--- routes\nGET /a => 200 ok\n--- code js\nx\n--- steps\n1 send GET /b ; reply :: SECRET\n```");
		assert.match(http.container.textContent!, /GET \/a → 200 ok/);
		assert.doesNotMatch(http.container.textContent!, /404|\/b|SECRET/);
		await act(async () => root!.unmount());
		const option = await mount(<SimulationLockContext.Provider value="option"><MessageResponse>{'```sim web\n--- page\n<p>9</p>\n--- code py\nx\n--- steps\n1 select p\n```'}</MessageResponse></SimulationLockContext.Provider>);
		assert.equal(option.container.querySelectorAll("button").length, 0, "an option is already a button");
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
	const told = (agent: { state: { systemPrompt: string } }) => agent.state.systemPrompt.includes("## Simulations");

	it("every teaching agent knows simulations until the learner turns them off", () => {
		for (const create of [createProberAgent, createTeacherAgent, createPracticeAgent]) {
			assert.equal(told(create(ctx, { engine, chatId: "chat_x" })), true);
			assert.equal(told(create(ctx, { engine, chatId: "chat_x", toolToggles: { simulations: false } })), false);
		}
		const offered = (agent: { state: { systemPrompt: string } }) => agent.state.systemPrompt.includes("## Experiments he does");
		assert.deepEqual([createProberAgent, createTeacherAgent, createPracticeAgent].map(create => offered(create(ctx, { engine, chatId: "chat_x" }))), [true, true, false], "practice is for problems");
		const off = createTeacherAgent(ctx, { engine, chatId: "chat_x", toolToggles: { experiments: false } });
		assert.deepEqual([offered(off), told(off)], [false, true]);
		const kind = { id: "plugin:kind", prompts: { teacher: "Kind prompt" } } as const;
		assert.equal(told(createTeacherAgent(ctx, { engine, sessionKind: kind, toolToggles: {} })), true);
		assert.equal(told(createTeacherAgent(ctx, { engine, sessionKind: kind, toolToggles: { simulations: false } })), false);
	});
});
