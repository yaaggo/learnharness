/**
 * Code simulations: a short `sim` fence the tutor writes, read here into a
 * scene, a code sample and steps. Everything shown as a result is computed
 * from the scene, never taken from the tutor's text, except `var` and `print`
 * (the app doesn't execute the sample).
 *
 * Algorithm and client/server states are computed here. Selectors need a DOM
 * (components/simulation/web-page.ts) and queries a database
 * (src/server/simulation-sql.ts).
 */

export const SIMULATION_LANGUAGE = "sim";

export const SIMULATION_LIMITS = { bytes: 16 * 1024, steps: 12, lines: 40, elements: 200, items: 30, rows: 20, tables: 3, columns: 8 } as const;

export class SimulationError extends Error {}
const fail = (message: string): never => { throw new SimulationError(message); };

export interface SimulationCode { language: string; lines: string[] }
/** 1-based code lines; 0 when the step has none. */
export interface SimulationStep<Action> { from: number; to: number; actions: Action[]; caption: string }

type Show = { type: "var"; name: string; value: string } | { type: "print"; text: string };
export type WebAction = { type: "select"; selector: string } | { type: "extract"; selector: string; attribute?: string; scope?: string; column: string }
	| { type: "style"; selector: string; declarations: string };
/** `at` is a position from 0, or a key of a dictionary. */
export type ListAction = { type: "at"; list: string; marks: { at: string; label: string }[] } | { type: "swap"; list: string; a: string; b: string }
	| { type: "set"; list: string; at: string; value: string } | { type: "push"; list: string; value: string } | { type: "pop"; list: string; at?: string }
	| { type: "shift"; list: string } | { type: "done"; list: string; at: string[] } | Show;
export type HttpAction = { type: "send"; method: string; path: string; body: string } | { type: "reply" } | Show;
export type SqlAction = { type: "mark"; table: string; where: string } | { type: "query"; sql: string };

export type ListKind = "list" | "stack" | "queue" | "dict";
/** A dictionary keeps its keys beside its items. */
export interface SimulationList { name: string; kind: ListKind; items: string[]; keys?: string[] }
export interface SimulationRoute { method: string; path: string; status: number; body: string }
export interface SimulationTable { name: string; columns: string[]; rows: (string | number | null)[][] }

interface Base<Kind extends string, Action> { kind: Kind; code: SimulationCode; steps: SimulationStep<Action>[] }
export type WebSimulation = Base<"web", WebAction> & { url: string; html: string };
export type ListSimulation = Base<"algo", ListAction> & { lists: SimulationList[]; vars: [string, string][] };
export type HttpSimulation = Base<"http", HttpAction> & { routes: SimulationRoute[] };
export type SqlSimulation = Base<"sql", SqlAction> & { tables: SimulationTable[] };
export type Simulation = WebSimulation | ListSimulation | HttpSimulation | SqlSimulation;

export type ParsedSimulation = { ok: true; simulation: Simulation } | { ok: false; error: string; code?: SimulationCode };

// ─── text helpers ────────────────────────────────────────────────────────────

const CLOSERS: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** Split on a one-character separator outside quotes and brackets. */
function splitOutside(text: string, separator: string): string[] {
	const parts: string[] = [];
	const open: string[] = [];
	let quote = "", start = 0;
	for (let i = 0; i < text.length; i++) {
		const char = text[i]!;
		if (quote) {
			if (char === "\\") i++;
			else if (char === quote) quote = "";
		} else if (char === '"' || (char === "'" && !/\w/.test(text[i - 1] ?? ""))) {
			// A quote that never closes is an apostrophe or a stray mark.
			if (text.indexOf(char, i + 1) >= 0) quote = char;
		} else if (CLOSERS[char]) open.push(CLOSERS[char]!);
		else if (char === open.at(-1)) open.pop();
		else if (char === separator && !open.length) { parts.push(text.slice(start, i)); start = i + 1; }
	}
	return [...parts, text.slice(start)].map(part => part.trim());
}
export const splitActions = (text: string): string[] => splitOutside(text, ";").filter(Boolean);

const unquote = (text: string) => /^(["'`]).*\1$/s.test(text) && text.length > 1 ? text.slice(1, -1) : text;

function listItems(text: string): string[] {
	const inner = text.trim().slice(1, -1).trim();
	return inner ? splitOutside(inner, ",").map(unquote) : [];
}

/** Null for braces that aren't key: value pairs, such as a set. */
function listEntries(text: string): [string, string][] | null {
	const inner = text.trim().slice(1, -1).trim();
	const entries = inner ? splitOutside(inner, ",").filter(Boolean).map(entry => splitOutside(entry, ":")) : [];
	return entries.every(entry => entry.length === 2) ? entries.map(([key, item]) => [unquote(key!), unquote(item!)]) : null;
}

// ─── sections ────────────────────────────────────────────────────────────────

interface Section { name: string; rest: string; lines: string[] }
const SECTION = /^---\s*(page|data|routes|table|code|steps)\b\s*(.*?)\s*$/;
const KINDS = ["web", "algo", "http", "sql"] as const;
type Kind = typeof KINDS[number];
const isKind = (value: string): value is Kind => (KINDS as readonly string[]).includes(value);

function sections(source: string): { head: string[]; sections: Section[] } {
	const head: string[] = [];
	const found: Section[] = [];
	for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
		const match = SECTION.exec(line);
		if (match) found.push({ name: match[1]!, rest: match[2]!, lines: [] });
		else (found.at(-1)?.lines ?? head).push(line);
	}
	return { head, sections: found };
}

function trimBlank(lines: string[]): string[] {
	let start = 0, end = lines.length;
	while (start < end && !lines[start]!.trim()) start++;
	while (end > start && !lines[end - 1]!.trim()) end--;
	return lines.slice(start, end);
}
const filled = (lines: string[]) => lines.map(line => line.trim()).filter(Boolean);

// ─── actions ─────────────────────────────────────────────────────────────────

const NAME = /^[\p{L}_][\p{L}\p{N}_.]*$/u;

function showAction(verb: string, rest: string): Show | undefined {
	if (verb === "print") return { type: "print", text: unquote(rest) };
	if (verb !== "var") return undefined;
	const at = rest.indexOf("=");
	const name = rest.slice(0, at).trim();
	if (at < 1 || !name) fail("var needs a name and a value");
	return { type: "var", name, value: rest.slice(at + 1).trim() };
}

function webAction(verb: string, rest: string): WebAction {
	if (verb === "select" && rest) return { type: "select", selector: rest };
	if (verb === "style") {
		const match = /^(.+?)\s*\{([\s\S]*)\}$/.exec(rest);
		return match ? { type: "style", selector: match[1]!, declarations: match[2]!.trim() } : fail("style needs a selector and { declarations }");
	}
	if (verb === "extract") {
		const match = /^(.+?)\s*=>\s*(.+)$/.exec(rest);
		if (!match) return fail("extract needs => and a column name");
		const [target, scope] = match[1]!.split(/\s+in\s+/);
		const attribute = /^(.*?)@([\w:-]+)$/.exec(target!);
		return { type: "extract", selector: (attribute ? attribute[1]! : target!).trim(), ...(attribute ? { attribute: attribute[2]! } : {}), ...(scope ? { scope: scope.trim() } : {}), column: match[2]!.trim() };
	}
	return fail(`unknown action "${verb}"`);
}

function listAction(verb: string, rest: string): ListAction {
	const show = showAction(verb, rest);
	if (show) return show;
	const [list = "", ...args] = splitOutside(rest.replace(/\s+/g, " "), " ").filter(Boolean);
	if (!["at", "swap", "set", "push", "pop", "shift", "done"].includes(verb)) return fail(`unknown action "${verb}"`);
	if (!list) return fail(`${verb} needs a list name`);
	if (verb === "shift") return { type: verb, list };
	if (verb === "pop") return { type: verb, list, ...(args[0] ? { at: unquote(args[0]) } : {}) };
	if (!args.length) return fail(`${verb} needs a position or a value`);
	if (verb === "push") return { type: verb, list, value: unquote(rest.slice(list.length).trim()) };
	if (verb === "set") return { type: verb, list, at: unquote(args[0]!), value: unquote(rest.slice(list.length).trim().slice(args[0]!.length).replace(/^\s*=?\s*/, "")) };
	if (verb === "swap") return args.length === 2 ? { type: verb, list, a: args[0]!, b: args[1]! } : fail("swap needs two positions");
	if (verb === "done") return { type: verb, list, at: args.map(unquote) };
	return { type: "at", list, marks: args.map(arg => {
		const split = /^["'].*["']$/.test(arg) ? -1 : arg.lastIndexOf("=");
		return { at: unquote(arg.slice(split + 1)), label: split > 0 ? arg.slice(0, split) : "" };
	}) };
}

const requestPath = (path: string) => path.replace(/^https?:\/\/[^/?#]*/i, "") || "/";

function httpAction(verb: string, rest: string): HttpAction {
	const show = showAction(verb, rest);
	if (show) return show;
	if (verb === "reply") return { type: "reply" };
	if (verb !== "send") return fail(`unknown action "${verb}"`);
	const match = /^([A-Za-z]+)\s+(\S+)\s*([\s\S]*)$/.exec(rest);
	return match ? { type: "send", method: match[1]!.toUpperCase(), path: requestPath(match[2]!), body: match[3]! } : fail("send needs a method and a path");
}

function sqlAction(verb: string, rest: string, code: SimulationCode, tables: SimulationTable[]): SqlAction {
	if (verb === "query") return { type: "query", sql: rest || code.lines.join("\n") };
	if (verb !== "mark") return fail(`unknown action "${verb}"`);
	const match = /^(\S+)\s+where\s+([\s\S]+)$/i.exec(rest);
	if (!match) return fail("mark needs a table and where");
	const table = tables.find(({ name }) => name.toLowerCase() === match[1]!.toLowerCase());
	return table ? { type: "mark", table: table.name, where: match[2]! } : fail(`there is no table "${match[1]}"`);
}

function readSteps<Action>(lines: string[], codeLines: number, read: (verb: string, rest: string) => Action): SimulationStep<Action>[] {
	const steps = filled(lines).map(line => {
		const match = /^(?:(\d+)(?:\s*-\s*(\d+))?|-)(?=\s|$)\s*(.*)$/.exec(line);
		if (!match) return fail(`a step must start with a code line number: "${line.slice(0, 40)}"`);
		const from = Number(match[1] ?? 0), to = Number(match[2] ?? from);
		if (match[1] && (from < 1 || to < from || to > codeLines)) fail(`the code has no line ${from < 1 ? from : to}`);
		const body = match[3]!, at = body.search(/(?:^|\s)::(?:\s|$)/);
		const actions = splitActions(at < 0 ? body : body.slice(0, at)).filter(action => action !== "-").map(action => {
			const verb = /^\S+/.exec(action)![0];
			return read(verb.toLowerCase(), action.slice(verb.length).trim());
		});
		return { from, to, actions, caption: at < 0 ? "" : body.slice(at).replace(/^\s*::\s*/, "").trim() };
	});
	if (!steps.length) fail("the steps are missing");
	if (steps.length > SIMULATION_LIMITS.steps) fail(`more than ${SIMULATION_LIMITS.steps} steps`);
	return steps;
}

// ─── scenes ──────────────────────────────────────────────────────────────────

function readData(lines: string[]): Pick<ListSimulation, "lists" | "vars"> {
	const lists: ListSimulation["lists"] = [], vars: ListSimulation["vars"] = [];
	for (const line of filled(lines)) {
		const match = /^(?:(list|stack|queue|dict)\s+)?([^=]+?)\s*=\s*(.+)$/.exec(line);
		if (!match || !NAME.test(match[2]!)) return fail(`can't read the data line "${line.slice(0, 40)}"`);
		const [, kind, name, value] = match;
		if (/^\[.*\]$/.test(value!)) {
			const items = listItems(value!);
			if (items.length > SIMULATION_LIMITS.items) fail(`more than ${SIMULATION_LIMITS.items} items`);
			lists.push({ name: name!, kind: (kind ?? "list") as ListKind, items });
			continue;
		}
		const entries = /^\{.*\}$/.test(value!) ? listEntries(value!) : null;
		if (entries) {
			if (entries.length > SIMULATION_LIMITS.items) fail(`more than ${SIMULATION_LIMITS.items} items`);
			lists.push({ name: name!, kind: "dict", keys: entries.map(([key]) => key), items: entries.map(([, item]) => item) });
		} else vars.push([name!, value!]);
	}
	if (!lists.length && !vars.length) fail("the data is missing");
	return { lists, vars };
}

function readRoutes(lines: string[]): SimulationRoute[] {
	const routes = filled(lines).map(line => {
		const match = /^([A-Za-z]+)\s+(\S+)\s*=>\s*(\d{3})\s*(.*)$/.exec(line);
		return match ? { method: match[1]!.toUpperCase(), path: requestPath(match[2]!), status: Number(match[3]), body: match[4]! } : fail(`can't read the route "${line.slice(0, 40)}"`);
	});
	return routes.length ? routes : fail("the routes are missing");
}

function cell(text: string): string | number | null {
	if (!text || /^null$/i.test(text)) return null;
	return /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text) ? Number(text) : unquote(text);
}

function readTable({ rest, lines }: Section): SimulationTable {
	const match = /^([A-Za-z_]\w*)\s*\(([^()]*)\)$/.exec(rest);
	const columns = match?.[2]!.split(",").map(name => name.trim()) ?? [];
	if (!match || !columns.length || columns.length > SIMULATION_LIMITS.columns || columns.some(name => !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name))) return fail(`can't read the table "${rest}"`);
	const rows = filled(lines).map(line => splitOutside(line, ",").map(cell));
	if (rows.length > SIMULATION_LIMITS.rows) fail(`more than ${SIMULATION_LIMITS.rows} rows in ${match[1]}`);
	if (rows.some(row => row.length !== columns.length)) fail(`a row of ${match[1]} doesn't match its columns`);
	return { name: match[1]!, columns, rows };
}

// ─── the whole fence ─────────────────────────────────────────────────────────

export function parseSimulation(source: string, meta = ""): ParsedSimulation {
	const parts = sections(source);
	const section = (name: string) => parts.sections.find(candidate => candidate.name === name);
	const codeSection = section("code");
	const code: SimulationCode | undefined = codeSection && { language: codeSection.rest.split(/\s/)[0] ?? "", lines: trimBlank(codeSection.lines) };
	try {
		if (new TextEncoder().encode(source).byteLength > SIMULATION_LIMITS.bytes) fail("the simulation is over 16 KB");
		const head = filled(parts.head).map(line => line.replace(/^(?:kind|type):\s*/i, ""));
		const kind = [meta.trim().split(/\s/)[0]!, ...head].map(word => word.toLowerCase()).find(Boolean) ?? "";
		if (!isKind(kind)) return fail(`unknown kind "${kind.slice(0, 20)}"`);
		if (!code?.lines.length) return fail("the code is missing");
		if (code.lines.length > SIMULATION_LIMITS.lines) fail(`more than ${SIMULATION_LIMITS.lines} lines of code`);
		const scene = (name: string) => section(name)?.lines ?? fail(`the ${name} section is missing`);
		const steps = <Action>(read: (verb: string, rest: string) => Action) => readSteps(scene("steps"), code.lines.length, read);
		switch (kind) {
			case "web": {
				const html = scene("page").join("\n").trim() || fail("the page is missing");
				const url = head.map(line => /^url:\s*(.+)$/i.exec(line)?.[1]).find(Boolean) ?? "";
				return { ok: true, simulation: { kind, code, url, html, steps: steps(webAction) } };
			}
			case "algo": return { ok: true, simulation: { kind, code, ...readData(scene("data")), steps: steps(listAction) } };
			case "http": return { ok: true, simulation: { kind, code, routes: readRoutes(scene("routes")), steps: steps(httpAction) } };
			case "sql": {
				const tables = parts.sections.filter(({ name }) => name === "table").map(readTable);
				if (!tables.length || tables.length > SIMULATION_LIMITS.tables) fail(tables.length ? `more than ${SIMULATION_LIMITS.tables} tables` : "the table is missing");
				if (new Set(tables.map(({ name }) => name.toLowerCase())).size !== tables.length) fail("two tables have the same name");
				return { ok: true, simulation: { kind, code, tables, steps: steps((verb, rest) => sqlAction(verb, rest, code, tables)) } };
			}
		}
	} catch (error) {
		if (!(error instanceof SimulationError)) throw error;
		return { ok: false, error: error.message, ...(code?.lines.length ? { code } : {}) };
	}
}

/** The text of a simulation still being written at the end of a message. */
export function unfinishedSimulation(text: string): string | null {
	const opener = [...text.matchAll(/^[ \t]*(`{3,}|~{3,})sim\b[^\n]*(?:\n|$)/gm)].at(-1);
	if (!opener) return null;
	const body = text.slice(opener.index + opener[0].length);
	return new RegExp(`^[ \\t]*${opener[1]}[ \\t]*$`, "m").test(body) ? null : body;
}

// ─── computed states ─────────────────────────────────────────────────────────

interface Shown { vars: [string, string][]; output: string[] }
/** `initial` is the scene before any code runs; `steps[i]` is after step i. */
export interface Frames<Frame> { initial: Frame; steps: Frame[] }

function show(state: Shown, action: Show): void {
	if (action.type === "print") { state.output.push(action.text); return; }
	const known = state.vars.find(([name]) => name === action.name);
	if (known) known[1] = action.value;
	else state.vars.push([action.name, action.value]);
}

function play<Frame, Action>(initial: Frame, steps: SimulationStep<Action>[], begin: (frame: Frame) => void, apply: (frame: Frame, action: Action) => void): Frames<Frame> {
	let current = initial;
	return { initial, steps: steps.map(step => {
		current = structuredClone(current);
		begin(current);
		for (const action of step.actions) apply(current, action);
		return current;
	}) };
}

export interface ListState extends SimulationList { marks: Record<number, string>; done: number[] }
export type ListFrame = Shown & { lists: ListState[] };

export function listFrames(simulation: ListSimulation): Frames<ListFrame> {
	const initial: ListFrame = { lists: simulation.lists.map(list => ({ ...list, marks: {}, done: [] })), vars: simulation.vars, output: [] };
	return play(initial, simulation.steps, frame => { for (const list of frame.lists) list.marks = {}; }, (frame, action) => {
		if (action.type === "var" || action.type === "print") { show(frame, action); return; }
		const list = frame.lists.find(({ name }) => name === action.list) ?? fail(`there is no list "${action.list}"`);
		const inside = (at: string): number => {
			if (list.keys) return list.keys.includes(at) ? list.keys.indexOf(at) : fail(`${list.name} has no key "${at}"`);
			if (!/^\d+$/.test(at)) return fail(`"${at}" is not a position`);
			return Number(at) < list.items.length ? Number(at) : fail(`${list.name} has no position ${at}`);
		};
		const mark = (...positions: number[]) => { for (const at of positions) list.marks[at] ??= ""; };
		const add = (value: string) => {
			if (list.items.length >= SIMULATION_LIMITS.items) fail(`more than ${SIMULATION_LIMITS.items} items`);
			list.items.push(value);
			mark(list.items.length - 1);
		};
		const remove = (at: number) => {
			list.items.splice(at, 1);
			list.keys?.splice(at, 1);
			list.done = list.done.filter(done => done !== at).map(done => done > at ? done - 1 : done);
			list.marks = {};
		};
		if (list.keys && ["swap", "push", "shift"].includes(action.type)) fail(`${list.name} is a dictionary`);
		switch (action.type) {
			// Two pointers can meet on the same item.
			case "at": for (const { at, label } of action.marks) { const position = inside(at); list.marks[position] = [list.marks[position], label].filter(Boolean).join(" "); } break;
			case "swap": {
				const a = inside(action.a), b = inside(action.b);
				[list.items[a], list.items[b]] = [list.items[b]!, list.items[a]!];
				mark(a, b);
				break;
			}
			case "set":
				if (list.keys && !list.keys.includes(action.at)) { add(action.value); list.keys.push(action.at); break; }
				list.items[inside(action.at)] = action.value; mark(inside(action.at)); break;
			case "push": add(action.value); break;
			case "pop": case "shift": {
				if (!list.items.length) fail(`${list.name} is empty`);
				const at = action.type === "pop" ? action.at : undefined;
				if (list.keys && at === undefined) fail("pop needs a key");
				remove(at !== undefined ? inside(at) : action.type === "pop" ? list.items.length - 1 : 0);
				break;
			}
			case "done": list.done = [...new Set([...list.done, ...action.at.map(inside)])]; break;
		}
	});
}

export type HttpMessage = { from: "client"; method: string; path: string; body: string } | { from: "server"; status: number; body: string };
/** `fresh` is how many of the last messages this step added. */
export type HttpFrame = Shown & { messages: HttpMessage[]; fresh: number };

export function httpFrames(simulation: HttpSimulation): Frames<HttpFrame> {
	const initial: HttpFrame = { messages: [], fresh: 0, vars: [], output: [] };
	return play(initial, simulation.steps, frame => { frame.fresh = 0; }, (frame, action) => {
		if (action.type === "var" || action.type === "print") { show(frame, action); return; }
		if (action.type === "send") frame.messages.push({ from: "client", method: action.method, path: action.path, body: action.body });
		else {
			const sent = frame.messages.filter(message => message.from === "client");
			const request = sent[frame.messages.length - sent.length] ?? fail("reply has no request to answer");
			const find = (path: string) => simulation.routes.find(route => route.method === request.method && route.path === path);
			const route = find(request.path) ?? find(request.path.replace(/[?#].*$/, ""));
			frame.messages.push({ from: "server", status: route?.status ?? 404, body: route?.body ?? "" });
		}
		frame.fresh++;
	});
}

/** Cells come from SQLite already bounded; anything unusual is an object. */
export interface SimulationQueryResult { columns: string[]; rows: unknown[][]; more: boolean }

/** Every statement the steps need, in order. A mark asks which rows match. */
export function simulationQueries(simulation: SqlSimulation): string[] {
	return simulation.steps.flatMap(step => step.actions.map(action =>
		action.type === "query" ? action.sql : `SELECT rowid FROM "${action.table}" WHERE (${action.where})`));
}
