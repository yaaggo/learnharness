import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { axisTicks, fitScale, parseSimulation, runGraph, startingControls, type GraphSimulation } from "../src/core/index.ts";

const read = (source: string) => {
	const result = parseSimulation(source, "graph");
	assert.ok(result.ok, result.ok ? "" : result.error);
	return result.simulation as GraphSimulation;
};
const error = (source: string) => { const result = parseSimulation(source, "graph"); assert.equal(result.ok, false); return (result as { error: string }).error; };
const run = (graph: GraphSimulation, controls = {}) => runGraph(graph, { ...startingControls(graph), ...controls });
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

const LEARNING = `x: trials 0..24
y: saliva 0..12
--- rules
food = x <= 12
V = 0 then V + a * (10 * food - V)
--- controls
a = 0.3 (0.05..0.8) learning rate
--- show
line V saliva drops
events food
band 12..24 sound only
known 0..12
fact peak = max(V)
fact end = end(V)
--- steps
0..12 :: Each pairing teaches less.
0..24 a=0.5 :: It fades.`;

describe("graph simulations", () => {
	it("carries a value from point to point, exactly as the rule says", () => {
		const graph = read(LEARNING), { points } = run(graph);
		assert.equal(points.length, 25);
		let value = 0;
		for (let x = 1; x <= 24; x++) { value += 0.3 * ((x <= 12 ? 10 : 0) - value); near(points[x]!.V!, value); }
		near(run(graph, { a: 0.8 }).points[1]!.V!, 8);
		assert.deepEqual([graph.known, graph.steps.map(({ to, set, caption }) => [to, set, caption])], [12, [[12, {}, "Each pairing teaches less."], [24, { a: 0.5 }, "It fades."]]]);
		assert.deepEqual([graph.lines, graph.bands], [[{ name: "V", label: "saliva drops" }], [{ from: 12, to: 24, label: "sound only" }]]);
		near(graph.facts[0]!.value(points[0]!, points), Math.max(...points.map(({ V }) => V!)));
	});

	it("counts whole turns when a value carries over, and draws a formula smoothly", () => {
		assert.deepEqual(run(read("x: trials 0..6\n--- rules\nV = 0 then V + 1")).points.map(({ V }) => V), [0, 1, 2, 3, 4, 5, 6]);
		assert.equal(run(read("x: t 0..6\n--- rules\nf = sin(x)")).points.length, 101);
		assert.equal(run(read("x: t 0..1\n--- rules\nV = 1 then V - 0.1 * V")).points.length, 2);
		assert.equal(run(read("x: t 0..1 by 0.1\n--- rules\nV = 1 then V - 0.1 * V")).points.length, 11);
	});

	it("labels an axis at round places", () => {
		assert.deepEqual(axisTicks(0, 80, 6), [0, 10, 20, 30, 40, 50, 60, 70, 80]);
		assert.deepEqual(axisTicks(0, 24, 6), [0, 4, 8, 12, 16, 20, 24]);
		assert.deepEqual(axisTicks(0, 10, 6), [0, 2, 4, 6, 8, 10]);
		assert.deepEqual(axisTicks(0, 50, 4), [0, 10, 20, 30, 40, 50]);
		for (const [from, to] of [[0, 14], [-3, 3], [1990, 2025], [0, 0.07], [0, 1e6], [5, 5.001], [-17, 1.3]] as const) for (const count of [4, 6]) {
			const ticks = axisTicks(from, to, count);
			assert.ok(ticks.length >= 3 && ticks.length <= 12 && ticks[0]! >= from - 1e-9 && ticks.at(-1)! <= to + 1e-6, `${from}..${to}: ${ticks}`);
		}
	});

	it("moves several carried values together (an epidemic keeps everyone)", () => {
		const graph = read(`x: days 0..80\ny: sick 0..50\n--- rules\nS = 99 - v then S - c * S * I / 100\nI = 1 then I + c * S * I / 100 - 0.15 * I\nR = 0 then R + 0.15 * I\n--- controls\nc = 0.45 (0.1..0.8) contagion\nv = 0 (0..90) vaccinated\n--- show\nline I sick\npeople sick = I, recovered = R, vaccinated = v\nfact peak day = argmax(I)\n--- steps\n0..80 :: x`);
		const { points } = run(graph);
		for (const point of points) near(point.S! + point.I! + point.R!, 100);
		let [s, i] = [99, 1];
		for (let day = 1; day <= 80; day++) { const sick = 0.45 * s * i / 100; s -= sick; i += sick - 0.15 * i; near(points[day]!.I!, i); }
		assert.equal(graph.facts[0]!.value(points[0]!, points), points.findIndex(({ I }) => I === Math.max(...points.map(point => point.I!))));
		assert.ok(run(graph, { v: 70 }).points.every(({ I }) => I! <= 1), "vaccination stops it");
	});

	it("finds where two lines meet", () => {
		const graph = read("x: price 0..10\n--- rules\ndemand = 10 + k - x\nsupply = x\n--- controls\nk = 1 (-3..3) income\n--- show\nline demand\nline supply\ncross demand, supply balance");
		const [cross] = run(graph).crosses;
		near(cross!.x, 5.5); near(cross!.y, 5.5);
		assert.equal(graph.steps.length, 1, "without steps it is shown whole");
		assert.equal(graph.y, null);
	});

	it("reads the usual mathematics and choices", () => {
		const value = (text: string, x = 2) => { const graph = read(`x: t 0..10 by 1\n--- rules\nf = ${text}`); return run(graph).points[x]!.f!; };
		near(value("2 ** 3 ** 2"), 512); near(value("-x ^ 2"), -4); near(value("exp(-x / 2)"), Math.exp(-1)); near(value("10 if x < 3 and not x == 1 else 0"), 10);
		near(value("if(x > 5, 1, min(x, 1.5))"), 1.5); near(value("sin(pi / x)"), 1); near(value("(7 - 10) % 5"), 2);
	});

	it("explains a broken rule and never draws it", () => {
		const cases: [string, RegExp][] = [
			[LEARNING.replace("10 * food", "10 * comida"), /"comida" isn't defined/], [LEARNING.replace("line V", "line W"), /"W" isn't defined/], [LEARNING.replace("a=0.5", "b=1"), /"b" isn't a control/],
			[LEARNING.replace("0..24 a", "0..90 a"), /reach 90/], [LEARNING.replace("a = 0.3", "a = 3"), /inside its range/], [LEARNING.replace("trials 0..24", "trials"), /range/],
			["x: t 0..10\n--- rules\nf = ln(0 - 1)", /no value/], ["x: t 0..10\n--- rules\nf = alert(1)", /alert\(\) isn't available/], ["x: t 0..10\n--- rules\nf = x.constructor", /can't read/], [LEARNING.replace("x <= 12", "x <="), /too early/],
			["x: t 0..10\n--- rules\na = b\nb = x", /"b" isn't defined/], ["x: t 0..5000 by 1\n--- rules\nf = x", /200 points/],
		];
		for (const [source, message] of cases) assert.match(error(source), message);
	});

	it("fits a round scale", () => {
		assert.deepEqual([fitScale([0, 9.8]), fitScale([-3, 7]), fitScale([0, 0.034]), fitScale([5, 5])], [{ from: 0, to: 10 }, { from: -5, to: 7.5 }, { from: 0, to: 0.04 }, { from: 0, to: 6 }]);
	});
});
