/**
 * Values in a code simulation: text helpers, and the small arithmetic the app
 * works out itself so that the tutor doesn't have to (`var mid = (lo + hi) // 2`).
 * It only reads names the scene holds. Nothing here runs the code sample.
 */

export class SimulationError extends Error {}
export const fail = (message: string): never => { throw new SimulationError(message); };

const CLOSERS: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** Split on a one-character separator outside quotes and brackets. */
export function splitOutside(text: string, separator: string): string[] {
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

export const unquote = (text: string) => /^(["'`]).*\1$/s.test(text) && text.length > 1 ? text.slice(1, -1) : text;
export const isQuoted = (text: string) => unquote(text) !== text;

/** A number keeps whether the language would print it as a float. */
type Value = { number: number; float: boolean } | string | boolean | { items: string[]; keys?: string[] };
export interface Names {
	python: boolean;
	/** The raw text of a variable, or the items of a list or dictionary. */
	read(name: string): string | { items: string[]; keys?: string[] } | undefined;
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const TOKEN = /\s*(?:((?:0|[1-9]\d*)(?:\.\d+)?(?![\w.]))|("[^"]*"|'[^']*')|([\p{L}_][\p{L}\p{N}_]*(?:\.length)?)|(\*\*|\/\/|<=|>=|===|!==|==|!=|[-+*/%<>()[\]]))/uy;

function tokens(text: string): string[] | null {
	const found: string[] = [];
	TOKEN.lastIndex = 0;
	while (TOKEN.lastIndex < text.trimEnd().length) {
		const match = TOKEN.exec(text);
		if (!match) return null;
		found.push(match[0].trim());
	}
	return found.length ? found : null;
}

/** What a stored text means as a value; undefined when it is only a label. */
function valueOf(text: string): Value | undefined {
	if (NUMBER.test(text)) return { number: Number(text), float: text.includes(".") };
	if (isQuoted(text)) return unquote(text);
	return /^(?:True|true)$/.test(text) ? true : /^(?:False|false)$/.test(text) ? false : undefined;
}

class Unknown extends Error {}

/** Null when the text isn't arithmetic over known names, so it stays as
 * written. Arithmetic that can't be done (a missing position, a division by
 * zero) is an error: the code would stop there too. */
function evaluate(text: string, names: Names): Value | null {
	const all = tokens(text);
	if (!all) return null;
	let at = 0, known = 0, operators = 0;
	const next = (...wanted: string[]) => wanted.includes(all[at] ?? "") ? all[at++]! : "";
	const number = (value: Value) => typeof value === "object" && "number" in value ? value : fail(`"${text}" mixes values that can't be calculated`);
	const made = (result: number, float: boolean): Value => Number.isFinite(result) && Math.abs(result) <= Number.MAX_SAFE_INTEGER ? { number: result, float } : fail(`"${text}" has no usable result`);
	const primary = (): Value => {
		const token = all[at++];
		if (token === undefined) throw new Unknown();
		if (token === "(") { const inner = comparison(); if (!next(")")) throw new Unknown(); return inner; }
		const literal = valueOf(token);
		if (literal !== undefined) return literal;
		if (token === "len" && next("(")) { const inner = primary(); if (!next(")") || typeof inner !== "object" || !("items" in inner)) throw new Unknown(); known++; operators++; return { number: inner.items.length, float: false }; }
		const length = token.endsWith(".length");
		const stored = names.read(length ? token.slice(0, -7) : token);
		if (stored === undefined) throw new Unknown();
		known++;
		if (typeof stored === "string") { const value = valueOf(stored); if (value === undefined || length) throw new Unknown(); return value; }
		if (length) { operators++; return { number: stored.items.length, float: false }; }
		if (!next("[")) return stored;
		const index = comparison();
		if (!next("]")) throw new Unknown();
		operators++;
		return item(stored, index);
	};
	const item = (list: { items: string[]; keys?: string[] }, index: Value): Value => {
		const key = typeof index === "object" && "number" in index ? index.number : index;
		const position = list.keys ? list.keys.indexOf(String(key)) : typeof key === "number" ? key < 0 && names.python ? list.items.length + key : key : -1;
		const found = list.items[position];
		if (found === undefined) return fail(`there is nothing at ${String(key)} in "${text}"`);
		return valueOf(found) ?? found;
	};
	const unary = (): Value => {
		if (next("-")) { operators++; const value = number(power()); return made(-value.number, value.float); }
		return power();
	};
	const power = (): Value => {
		const base = primary();
		if (!next("**")) return base;
		operators++;
		const a = number(base), b = number(unary());
		return made(a.number ** b.number, a.float || b.float || b.number < 0);
	};
	const product = (): Value => {
		let left = unary();
		for (let operator = next("*", "/", "//", "%"); operator; operator = next("*", "/", "//", "%")) {
			operators++;
			const a = number(left), b = number(unary()), float = a.float || b.float;
			if (operator !== "*" && b.number === 0) return fail(`"${text}" divides by zero`);
			if (operator === "//" && !names.python) throw new Unknown();
			left = operator === "*" ? made(a.number * b.number, float) : operator === "/" ? made(a.number / b.number, names.python)
				: operator === "//" ? made(Math.floor(a.number / b.number), float)
					: made(names.python ? a.number - b.number * Math.floor(a.number / b.number) : a.number % b.number, float);
		}
		return left;
	};
	const sum = (): Value => {
		let left = product();
		for (let operator = next("+", "-"); operator; operator = next("+", "-")) {
			operators++;
			const right = product();
			if (operator === "+" && typeof left === "string" && typeof right === "string") { left += right; continue; }
			const a = number(left), b = number(right);
			left = made(operator === "+" ? a.number + b.number : a.number - b.number, a.float || b.float);
		}
		return left;
	};
	const comparison = (): Value => {
		const left = sum(), operator = next("<", ">", "<=", ">=", "==", "===", "!=", "!==");
		if (!operator) return left;
		operators++;
		const right = sum();
		const plain = (value: Value) => typeof value === "object" && "number" in value ? value.number : value;
		const a = plain(left), b = plain(right);
		if (operator.startsWith("==") || operator.startsWith("!=")) return (a === b) === operator.startsWith("==");
		if (typeof a !== typeof b || (typeof a !== "number" && typeof a !== "string")) return fail(`"${text}" compares different kinds of value`);
		return operator === "<" ? a < b : operator === ">" ? a > b : operator === "<=" ? a <= b : a >= b;
	};
	try {
		const value = comparison();
		if (at < all.length) return null;
		// "3" or a date such as 2027-10-12 is text; "3 * 2" is arithmetic.
		return known || (operators && /\s[-+*/%<>=]/.test(text)) ? value : null;
	} catch (error) {
		if (error instanceof Unknown) return null;
		throw error;
	}
}

function display(value: Value, python: boolean, quoted: boolean): string {
	if (typeof value === "string") return quoted ? `"${value}"` : value;
	if (typeof value === "boolean") return python ? (value ? "True" : "False") : String(value);
	if ("number" in value) return python && value.float && Number.isInteger(value.number) ? `${value.number}.0` : String(value.number);
	const items = value.items.map(item => NUMBER.test(item) ? item : `"${item}"`);
	return value.keys ? `{${value.keys.map((key, index) => `"${key}": ${items[index]}`).join(", ")}}` : `[${items.join(", ")}]`;
}

/** A variable's new text: worked out when it is arithmetic, else as written. */
export function variableText(text: string, names: Names): string {
	const value = evaluate(text, names);
	return value === null ? text : display(value, names.python, true);
}

/** An item, key or returned value: quotes only mark it as text. */
export function itemText(text: string, names: Names): string {
	if (isQuoted(text)) return unquote(text);
	const value = evaluate(text, names);
	return value === null ? text : display(value, names.python, false);
}

/** `print` text, where {name} or {a + b} is worked out. */
export function printedText(text: string, names: Names): string {
	return unquote(text).replace(/\{([^{}]+)\}/g, (whole, inner: string) => {
		const value = evaluate(inner, names);
		return value === null ? whole : display(value, names.python, false);
	});
}
