import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { MessageResponse } from "../components/ai-elements/message.tsx";
import { LessonSessionContext, SimulationLockContext } from "../components/simulation/lock.tsx";

const GRAPH = "```sim graph\nx: sounds 0..8\ny: drops 0..10\n--- rules\nfood = x <= 4\nV = 0 then V + 0.5 * (8 * food - V)\n--- show\nline V\nevents food\nknown 0..4\nfact top = max(V)\n--- steps\n0..4 :: It rises.\n0..8 :: SECRET fall.\n```";
const CHOICE = "```sim test choice\nask: How many?\nanswers: one, two\nrounds: 4\n--- items\nsame | 2 2 | two\ndifferent | 1 1 | two\n```";

let root: Root | undefined, sent: { url: string; body?: Record<string, unknown> }[] = [], stored: Record<string, unknown> = {};
const saved = new Map<string, unknown>();
async function mount(node: ReactNode) {
	const { window, document } = parseHTML("<!doctype html><html><head></head><body><div id=root></div></body></html>");
	const globals: Record<string, unknown> = { window, document, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
		HTMLElement: window.HTMLElement, HTMLIFrameElement: class {}, Node: window.Node, getComputedStyle: () => ({ fontFamily: "sans" }),
		fetch: async (url: string, init?: RequestInit) => { const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined; sent.push({ url, body }); return Response.json({ work: body ? { at: "2027-01-01T00:00:00Z", note: "n", ...("trial" in body ? { trial: body.trial } : { drawing: body.drawing }) } : stored }); } };
	for (const [name, value] of Object.entries(globals)) {
		if (!saved.has(name)) saved.set(name, Reflect.get(globalThis, name));
		Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	}
	root = createRoot(document.querySelector("#root")!);
	await act(async () => { root!.render(node); });
	const container = document.querySelector("#root")! as unknown as HTMLElement;
	const button = (label: string) => [...container.querySelectorAll("button")].find(candidate => candidate.textContent!.endsWith(label));
	const fire = (target: EventTarget, type: string, fields: object = {}) => act(async () => { target.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), fields)); });
	return { container, button, fire, window, press: (label: string) => fire(button(label)!, "click", { detail: 0 }) };
}
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined; sent = []; stored = {};
	for (const [name, value] of saved) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	saved.clear();
});
const ends = (container: HTMLElement, line: string) => container.querySelector(`[data-line="${line}"]`)!.getAttribute("d")!.split("L").length;
const pause = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });

describe("a graph in a lesson", () => {
	it("draws as far as its step goes, and shows facts only once the curve is whole", async () => {
		const { container, press } = await mount(<MessageResponse>{GRAPH}</MessageResponse>);
		assert.equal(ends(container, "V"), 5);
		assert.doesNotMatch(container.textContent!, /top/);
		await press("Next");
		assert.equal(ends(container, "V"), 9);
		assert.match(container.textContent!, /SECRET fall\.[\s\S]*2\/2/);
		assert.match(container.textContent!, /top 7[.,]5/);
	});

	it("keeps the rest of the curve out of an open question, and saves what he draws", async () => {
		const view = await mount(<LessonSessionContext.Provider value="draws"><SimulationLockContext.Provider value="question"><MessageResponse>{GRAPH}</MessageResponse></SimulationLockContext.Provider></LessonSessionContext.Provider>);
		assert.equal(ends(view.container, "V"), 5, "only the known part");
		assert.doesNotMatch(view.container.innerHTML, /SECRET|top|type="range"/);
		const plot = view.container.querySelector('[data-testid="graph-plot"]')! as unknown as SVGSVGElement;
		for (const key of ["ArrowRight", "ArrowRight", "ArrowUp"]) await view.fire(plot, "keydown", { key });
		const drawn = view.container.querySelector('[data-testid="graph-drawing"]');
		assert.ok(drawn, "the keyboard can draw too");
		await view.fire(plot, "focusout");
		const post = sent.find(({ body }) => body);
		assert.equal(post?.url, "/api/chats/draws/learner-work");
		const drawing = post!.body!.drawing as [number, number][];
		assert.deepEqual([drawing[0]![0], drawing.at(-1)![0]], [4, 6]);
	});

	it("compares his drawing with the curve at the end", async () => {
		const { simulationKey } = await import("../src/core/index.ts");
		const source = GRAPH.split("\n").slice(1, -1).join("\n") + "\n";
		stored = { [simulationKey(source)]: { at: "2027-01-01T00:00:00Z", note: "n", drawing: [[4, 7.5], [5, 7.5], [6, 7.5], [7, 7.5], [8, 7.5]] } };
		const { container, press } = await mount(<LessonSessionContext.Provider value="compares"><MessageResponse>{GRAPH}</MessageResponse></LessonSessionContext.Provider>);
		await pause(5);
		assert.equal(container.querySelector('[data-testid="graph-drawing"]'), null);
		await press("Next");
		assert.ok(container.querySelector('[data-testid="graph-drawing"]'));
		assert.match(container.textContent!, /average gap to your drawing/);
	});
});

describe("a test he does on himself", () => {
	it("says who sees the result, runs by keyboard, and saves only a finished one", async () => {
		const view = await mount(<LessonSessionContext.Provider value="tests"><MessageResponse>{CHOICE}</MessageResponse></LessonSessionContext.Provider>);
		assert.match(view.container.textContent!, /How many\?[\s\S]*4 rounds[\s\S]*goes to the tutor/);
		await view.press("Start");
		await view.press("Stop");
		assert.ok(view.button("Start"), "leaving returns to the beginning");
		await view.press("Start");
		for (let tries = 0, done = 0; done < 4 && tries < 120; tries++) {
			await pause(50);
			if (!/[12] [12]/.test(view.container.querySelector(".text-5xl")?.textContent ?? "")) continue;
			await act(async () => { view.window.dispatchEvent(Object.assign(new view.window.Event("keydown", { cancelable: true }), { key: done ? "2" : "1" })); });
			done++;
		}
		await pause(20);
		const posts = sent.filter(({ body }) => body);
		assert.equal(posts.length, 1, "the one he left was not sent");
		const { answers } = posts[0]!.body!.trial as { answers: { ok: boolean; ms: number }[] };
		assert.deepEqual(answers.map(({ ok }) => ok), [false, true, true, true]);
		assert.ok(answers.every(({ ms }) => ms >= 0 && ms < 2000));
		assert.match(view.container.textContent!, /Each dot is a right answer[\s\S]*1 mistake\.[\s\S]*Do it again/);
	});

	it("brings the usual instruction when the tutor wrote none", async () => {
		const { container } = await mount(<MessageResponse>{"```sim test stroop\ncolors: vermelho=red, azul=blue\n```\n\n```sim test span\nfrom: 4\n```"}</MessageResponse>);
		assert.match(container.textContent!, /Say the color of the ink, not the word\.[\s\S]*type it in the same order/);
	});

	it("stays on the screen where there is no session", async () => {
		const { container } = await mount(<MessageResponse>{CHOICE}</MessageResponse>);
		assert.match(container.textContent!, /stays on this screen/);
		assert.equal(sent.length, 0);
	});
});
