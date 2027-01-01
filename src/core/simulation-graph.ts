/**
 * `graph` simulations: curves that come from rules the tutor writes. Every
 * point is calculated here. Rules are arithmetic over x, the controls and each
 * other; nothing is executed as code.
 */
import { fail, splitOutside } from "./simulation-values.ts";

export const GRAPH_LIMITS = { points: 200, lines: 4, controls: 3, rules: 12, events: 3, eventPoints: 60, bands: 3, facts: 4, groups: 4, steps: 8 } as const;

type Point = Record<string, number>;
/** `points` is the whole run, for facts such as max(V). */
type Formula = (at: Point, points: readonly Point[]) => number;

export interface GraphAxis { label: string; from: number; to: number }
export interface GraphControl { name: string; label: string; value: number; from: number; to: number; step: number }
export interface GraphStep { to: number; lines: string[] | null; set: Point; caption: string }
interface Rule { name: string; start: Formula | null; next: Formula; uses: Set<string> }
export interface GraphSimulation {
	kind: "graph";
	x: GraphAxis & { by: number };
	/** Null fits the values at the starting controls. */
	y: GraphAxis | null;
	yLabel: string;
	rules: Rule[];
	controls: GraphControl[];
	lines: { name: string; label: string }[];
	events: { name: string; label: string }[];
	bands: { from: number; to: number; label: string }[];
	people: { label: string; value: Formula }[];
	facts: { label: string; value: Formula }[];
	crosses: { a: string; b: string; label: string }[];
	/** How far an exercise shows the curves before it is answered. */
	known: number | null;
	steps: GraphStep[];
}

// ─── formulas ────────────────────────────────────────────────────────────────

const CALLS: Record<string, { args: number; run: (...values: number[]) => number }> = {
	exp: { args: 1, run: Math.exp }, ln: { args: 1, run: Math.log }, log: { args: 1, run: Math.log }, log10: { args: 1, run: Math.log10 }, sqrt: { args: 1, run: Math.sqrt },
	abs: { args: 1, run: Math.abs }, sin: { args: 1, run: Math.sin }, cos: { args: 1, run: Math.cos }, tan: { args: 1, run: Math.tan },
	round: { args: 1, run: Math.round }, floor: { args: 1, run: Math.floor }, ceil: { args: 1, run: Math.ceil },
	min: { args: 2, run: Math.min }, max: { args: 2, run: Math.max }, if: { args: 3, run: (test, yes, no) => test ? yes : no },
};
/** Over the whole run. `argmax(V)` is the x where V is highest; `first(V > 8)`
 * the first x where it holds. */
const OVER: Record<string, (values: number[], xs: number[]) => number> = {
	max: values => Math.max(...values), min: values => Math.min(...values), mean: values => values.reduce((a, b) => a + b, 0) / values.length, sum: values => values.reduce((a, b) => a + b, 0),
	start: values => values[0]!, end: values => values.at(-1)!,
	argmax: (values, xs) => xs[values.indexOf(Math.max(...values))]!, argmin: (values, xs) => xs[values.indexOf(Math.min(...values))]!,
	first: (values, xs) => xs[values.findIndex(Boolean)] ?? NaN,
};
const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:e-?\d+)?|\.\d+)|([\p{L}_][\p{L}\p{N}_]*)|(\*\*|<=|>=|==|!=|&&|\|\||[-+*/%^<>()!,]))/uy;

function compile(text: string, known: ReadonlySet<string>, overRun = false): { run: Formula; uses: Set<string> } {
	const tokens: string[] = [];
	const source = text.trim();
	TOKEN.lastIndex = 0;
	while (TOKEN.lastIndex < source.length) {
		const at = TOKEN.lastIndex, match = TOKEN.exec(source);
		if (!match) return fail(`can't read "${source.slice(at, at + 20)}" in "${source}"`);
		tokens.push(match[0].trim());
	}
	const uses = new Set<string>();
	let at = 0;
	const next = (...wanted: string[]) => wanted.includes(tokens[at] ?? "") ? tokens[at++]! : "";
	const expect = (token: string) => { if (!next(token)) fail(`"${source}" is missing "${token}"`); };
	const join = (left: Formula, right: Formula, work: (a: number, b: number) => number): Formula => (point, points) => work(left(point, points), right(point, points));
	const chain = (part: () => Formula, work: Record<string, (a: number, b: number) => number>) => {
		let left = part();
		for (let operator = next(...Object.keys(work)); operator; operator = next(...Object.keys(work))) left = join(left, part(), work[operator]!);
		return left;
	};
	const primary = (): Formula => {
		const token = tokens[at++];
		if (token === undefined) return fail(`"${source}" ends too early`);
		if (/^[\d.]/.test(token)) { const value = Number(token); return () => value; }
		if (token === "(") { const inner = choice(); expect(")"); return inner; }
		if (!/^[\p{L}_]/u.test(token)) return fail(`"${token}" is out of place in "${source}"`);
		if (next("(")) {
			const inputs = [choice()];
			while (next(",")) inputs.push(choice());
			expect(")");
			const over = overRun && inputs.length === 1 ? OVER[token] : undefined;
			if (over) { const [input] = inputs; return (_, points) => over(points.map(point => input!(point, points)), points.map(point => point.x!)); }
			const call = CALLS[token];
			if (!call || call.args !== inputs.length) return fail(`${token}() isn't available with ${inputs.length} value${inputs.length === 1 ? "" : "s"}`);
			return (point, points) => call.run(...inputs.map(input => input(point, points)));
		}
		if (token === "true" || token === "True") return () => 1;
		if (token === "false" || token === "False") return () => 0;
		if (!known.has(token)) return token === "pi" ? () => Math.PI : fail(`"${token}" isn't defined`);
		uses.add(token);
		return point => point[token]!;
	};
	const power = (): Formula => { const base = primary(); return next("**", "^") ? join(base, unary(), (a, b) => a ** b) : base; };
	const unary = (): Formula => { if (next("-")) { const value = unary(); return (point, points) => -value(point, points); } next("+"); return power(); };
	const product = () => chain(unary, { "*": (a, b) => a * b, "/": (a, b) => a / b, "%": (a, b) => a - b * Math.floor(a / b) });
	const sum = () => chain(product, { "+": (a, b) => a + b, "-": (a, b) => a - b });
	const compare = () => chain(sum, { "<": (a, b) => +(a < b), ">": (a, b) => +(a > b), "<=": (a, b) => +(a <= b), ">=": (a, b) => +(a >= b), "==": (a, b) => +(a === b), "!=": (a, b) => +(a !== b) });
	const not = (): Formula => { if (next("not", "!")) { const value = not(); return (point, points) => +!value(point, points); } return compare(); };
	const both = () => chain(not, { and: (a, b) => a && b, "&&": (a, b) => a && b });
	const either = () => chain(both, { or: (a, b) => a || b, "||": (a, b) => a || b });
	// `a if test else b`
	function choice(): Formula {
		const value = either();
		if (!next("if")) return value;
		const test = either();
		expect("else");
		const other = choice();
		return (point, points) => test(point, points) ? value(point, points) : other(point, points);
	}
	const run = choice();
	return at < tokens.length ? fail(`"${tokens[at]}" is out of place in "${source}"`) : { run, uses };
}

// ─── reading the fence ───────────────────────────────────────────────────────

const NUMBER = "-?\\d+(?:\\.\\d+)?";
const RANGE = new RegExp(`^(.*?)\\s*(${NUMBER})\\s*\\.\\.\\s*(${NUMBER})\\s*(?:by\\s+(\\d+(?:\\.\\d+)?))?\\s*(.*)$`);
const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;

function range(text: string, what: string): { before: string; from: number; to: number; by?: number; after: string } {
	const match = RANGE.exec(text);
	if (!match || Number(match[2]) >= Number(match[3])) return fail(`${what} needs a range such as 0..10`);
	return { before: match[1]!.trim(), from: Number(match[2]), to: Number(match[3]), ...(match[4] ? { by: Number(match[4]) } : {}), after: match[5]!.trim() };
}
const few = <Item>(items: Item[], limit: number, what: string): Item[] => items.length > limit ? fail(`more than ${limit} ${what}`) : items;
const defined = (name: string, names: ReadonlySet<string>) => names.has(name) ? name : fail(`"${name}" isn't defined`);

export function readGraph(head: readonly string[], section: (name: string) => string[]): GraphSimulation {
	const headed = (key: string) => head.map(line => new RegExp(`^${key}:\\s*(.+)$`, "i").exec(line)?.[1]).find(Boolean);
	const across = range(headed("x") ?? fail("the graph needs x: label 0..10"), "x");
	const whole = Number.isInteger(across.from) && Number.isInteger(across.to);
	// Something that moves from point to point, or happens at some of them, counts
	// whole turns (trials, days); a formula alone is drawn smoothly.
	const turns = section("rules").some(line => /\sthen\s/.test(line)) || section("show").some(line => /^events\b/i.test(line));
	const by = across.by ?? (whole && across.to - across.from <= GRAPH_LIMITS.points && (turns || across.to - across.from >= 50) ? 1 : (across.to - across.from) / 100);
	if ((across.to - across.from) / by > GRAPH_LIMITS.points) fail(`x can have ${GRAPH_LIMITS.points} points`);
	const up = headed("y") ?? "";
	const y = new RegExp(`${NUMBER}\\s*\\.\\.`).test(up) ? range(up, "y") : null;

	const controls = few(section("controls"), GRAPH_LIMITS.controls, "controls").map((line): GraphControl => {
		const match = new RegExp(`^(\\S+)\\s*=\\s*(${NUMBER})\\s*\\(\\s*(${NUMBER})\\s*\\.\\.\\s*(${NUMBER})\\s*\\)\\s*(.*)$`).exec(line);
		if (!match || !NAME.test(match[1]!)) return fail(`a control looks like a = 0.3 (0..1) label: "${line.slice(0, 40)}"`);
		const [value, from, to] = [Number(match[2]), Number(match[3]), Number(match[4])];
		if (from >= to || value < from || value > to) fail(`${match[1]} must start inside its range`);
		const rough = (to - from) / 100, scale = 10 ** Math.floor(Math.log10(rough));
		const step = [1, 2, 5, 10].map(nice => nice * scale).find(nice => nice >= rough * 0.99)!;
		return { name: match[1]!, label: match[5] || match[1]!, value, from, to, step: Number(step.toPrecision(3)) };
	});

	// Names first: a rule may use one written after it only through `then`.
	const written = few(section("rules"), GRAPH_LIMITS.rules, "rules").map(line => {
		const match = /^([^=]+?)\s*=(?!=)\s*(.+)$/.exec(line);
		return match && NAME.test(match[1]!) ? { name: match[1]!, parts: match[2]!.split(/\s+then\s+/) } : fail(`a rule looks like V = 0 then V + 1: "${line.slice(0, 40)}"`);
	});
	if (!written.length) fail("the rules are missing");
	const given = new Set(["x", ...controls.map(({ name }) => name)]);
	const carried = new Set(written.filter(({ parts }) => parts.length > 1).map(({ name }) => name));
	const names = new Set([...given, ...written.map(({ name }) => name)]);
	if (names.size !== 1 + controls.length + written.length) fail("two names are the same");
	const before = new Set([...given, ...carried]);
	const rules = written.map(({ name, parts }): Rule => {
		if (parts.length > 2) return fail(`${name} has more than one "then"`);
		if (parts.length === 2) return { name, start: compile(parts[0]!, given).run, next: compile(parts[1]!, names).run, uses: new Set() };
		const { run, uses } = compile(parts[0]!, before);
		before.add(name);
		return { name, start: null, next: run, uses };
	});

	const shown = { lines: [] as GraphSimulation["lines"], events: [] as GraphSimulation["events"], bands: [] as GraphSimulation["bands"], people: [] as GraphSimulation["people"], facts: [] as GraphSimulation["facts"], crosses: [] as GraphSimulation["crosses"] };
	let known: number | null = null;
	const named = (text: string, overRun: boolean) => splitOutside(text, ",").filter(Boolean).map(part => {
		const cut = part.search(/=(?!=)/);
		return cut < 1 ? fail(`"${part}" needs a label, = and a value`) : { label: part.slice(0, cut).trim(), value: compile(part.slice(cut + 1), names, overRun).run };
	});
	for (const line of section("show")) {
		const verb = /^\S+/.exec(line)![0].toLowerCase(), rest = line.slice(verb.length).trim();
		const [first = "", ...more] = rest.split(/\s+/);
		if (verb === "line") shown.lines.push({ name: defined(first, names), label: more.join(" ") || first });
		else if (verb === "events") shown.events.push(...rest.split(/\s*,\s*/).map(part => { const [name = "", ...label] = part.split(/\s+/); return { name: defined(name, names), label: label.join(" ") || name }; }));
		else if (verb === "band") { const band = range(rest, "a band"); shown.bands.push({ from: band.from, to: band.to, label: band.after }); }
		else if (verb === "known") known = range(rest, "known").to;
		else if (verb === "people") shown.people.push(...named(rest, false));
		else if (verb === "fact") shown.facts.push(...named(rest, true));
		else if (verb === "cross") { const match = /^(\S+?)\s*,\s*(\S+)\s*(.*)$/.exec(rest); if (!match) return fail("cross needs two lines"); shown.crosses.push({ a: defined(match[1]!, names), b: defined(match[2]!, names), label: match[3]! }); }
		else fail(`unknown "${verb}" in show`);
	}
	// A curve nobody listed is still what the tutor meant to draw.
	if (!shown.lines.length) shown.lines = [{ name: written.at(-1)!.name, label: written.at(-1)!.name }];
	few(shown.lines, GRAPH_LIMITS.lines, "lines"); few(shown.events, GRAPH_LIMITS.events, "events"); few(shown.bands, GRAPH_LIMITS.bands, "bands");
	few(shown.people, GRAPH_LIMITS.groups, "groups of people"); few(shown.facts, GRAPH_LIMITS.facts, "facts");
	if (shown.events.length && (across.to - across.from) / by > GRAPH_LIMITS.eventPoints) fail(`events need ${GRAPH_LIMITS.eventPoints} points or fewer`);

	const steps = few(section("steps"), GRAPH_LIMITS.steps, "steps").map((line): GraphStep => {
		const match = new RegExp(`^(?:${NUMBER}\\s*\\.\\.\\s*)?(${NUMBER})(?=\\s|$)\\s*(.*)$`).exec(line);
		if (!match) return fail(`a graph step starts with how far x goes, such as 0..12: "${line.slice(0, 40)}"`);
		const cut = match[2]!.search(/(?:^|\s)::(?:\s|$)/), set: Point = {}, lines: string[] = [];
		for (const part of (cut < 0 ? match[2]! : match[2]!.slice(0, cut)).split(/[\s,;]+/).filter(Boolean)) {
			const change = new RegExp(`^(\\S+?)=(${NUMBER})$`).exec(part);
			if (!change) { lines.push(shown.lines.some(({ name }) => name === part) ? part : fail(`"${part}" isn't one of the lines`)); continue; }
			if (!controls.some(({ name }) => name === change[1])) fail(`"${change[1]}" isn't a control`);
			set[change[1]!] = Number(change[2]);
		}
		const to = Number(match[1]);
		if (to < across.from || to > across.to) fail(`x doesn't reach ${to}`);
		return { to, lines: lines.length ? lines : null, set, caption: cut < 0 ? "" : match[2]!.slice(cut).replace(/^\s*::\s*/, "").trim() };
	});
	const graph: GraphSimulation = {
		kind: "graph", x: { label: across.before || across.after || "x", from: across.from, to: across.to, by }, y: y && { label: y.before || y.after, from: y.from, to: y.to }, yLabel: y ? y.before || y.after : up, rules, controls, ...shown, known,
		steps: steps.length ? steps : [{ to: across.to, lines: null, set: {}, caption: "" }],
	};
	// Try it where the learner starts, so a broken rule never draws a picture.
	const run = runGraph(graph, startingControls(graph));
	for (const { name } of graph.lines) if (!run.points.some(point => Number.isFinite(point[name]))) fail(`${name} has no value to draw`);
	for (const { label, value } of [...graph.facts]) if (Number.isNaN(value(run.points[0]!, run.points))) fail(`${label} can't be worked out`);
	return graph;
}

// ─── running it ──────────────────────────────────────────────────────────────

export const startingControls = (graph: GraphSimulation): Point => Object.fromEntries(graph.controls.map(({ name, value }) => [name, value]));

export interface GraphRun { points: Point[]; crosses: { x: number; y: number; label: string }[] }

/** Carried values move together: each `then` reads where the others stood at
 * the previous point, and x as it is now. */
export function runGraph(graph: GraphSimulation, controls: Point): GraphRun {
	const points: Point[] = [];
	const count = Math.round((graph.x.to - graph.x.from) / graph.x.by);
	let last: Point | null = null;
	for (let i = 0; i <= count; i++) {
		const at: Point = { ...controls, x: Number((graph.x.from + i * graph.x.by).toFixed(9)) };
		if (last) for (const rule of graph.rules) if (rule.start) at[rule.name] = last[rule.name]!;
		if (last) {
			for (const rule of graph.rules) if (!rule.start) at[rule.name] = rule.next(at, points);
			const moved = graph.rules.filter(rule => rule.start).map(rule => [rule.name, rule.next(at, points)] as const);
			for (const [name, value] of moved) at[name] = value;
		} else for (const rule of graph.rules) if (rule.start) at[rule.name] = rule.start(at, points);
		for (const rule of graph.rules) if (!rule.start) at[rule.name] = rule.next(at, points);
		points.push(last = at);
	}
	const crosses = graph.crosses.flatMap(({ a, b, label }) => points.flatMap((point, i) => {
		const gap = point[a]! - point[b]!, before = i ? points[i - 1]! : null, was = before ? before[a]! - before[b]! : NaN;
		if (gap === 0) return [{ x: point.x!, y: point[a]!, label }];
		if (!before || !(was * gap < 0)) return [];
		const part = was / (was - gap);
		return [{ x: before.x! + part * (point.x! - before.x!), y: before[a]! + part * (point[a]! - before[a]!), label }];
	}));
	return { points, crosses };
}

/** A round scale that holds these values. */
export function fitScale(values: readonly number[]): { from: number; to: number } {
	const real = values.filter(Number.isFinite), low = Math.min(0, ...real), high = Math.max(0, ...real);
	const rough = ((high - low) || 1) / 4, size = 10 ** Math.floor(Math.log10(rough));
	const step = [1, 2, 2.5, 5, 10].map(nice => nice * size).find(nice => nice >= rough * 0.999)!;
	return { from: Number((Math.floor(low / step) * step).toPrecision(6)), to: Number((Math.ceil(high / step) * step || step).toPrecision(6)) };
}

/** Round places to label an axis, about `count` apart, ending on its end when a round step can. */
export function axisTicks(from: number, to: number, count: number): number[] {
	const rough = (to - from) / count, size = 10 ** Math.floor(Math.log10(rough));
	const misses = (step: number) => Math.abs((to - from) / step - Math.round((to - from) / step)) > 1e-6;
	const cost = (step: number) => Math.abs(Math.log(step / rough)) + (misses(step) ? 0.6 : 0);
	const step = [1, 2, 2.5, 3, 4, 5, 6, 10, 20].map(nice => nice * size).reduce((best, next) => cost(next) < cost(best) ? next : best);
	// Counted from a round number when the axis starts on one, else from its start.
	const first = misses(step) ? Math.ceil(from / step - 1e-9) * step : from;
	return Array.from({ length: Math.floor((to - first) / step + 1e-6) + 1 }, (_, index) => Number((first + index * step).toPrecision(8)));
}
