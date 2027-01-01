import { namesOf, show, SIMULATION_LIMITS, SimulationError, type Frames, type Shown, type WebSimulation } from "@/src/core";

/**
 * The made-up page of a `web` simulation. The tutor's HTML is parsed into an
 * inert document, where the real selectors run. What the learner sees is a
 * copy rebuilt from vetted elements and attributes: nothing in it can run,
 * load, navigate or take focus.
 */

/** null where the element or attribute doesn't exist: the code would stop there. */
export interface WebColumn { name: string; values: (string | null)[] }
export interface WebFrame extends Shown {
	/** Matched elements, as positions in the page's document order. */
	hits: number[];
	/** How many elements this step matched; null when it selects nothing. */
	found: number | null;
	styles: { selector: string; declarations: string }[];
	columns: WebColumn[];
	/** A selector of this step whose names don't appear in the code shown. */
	unseen: string | null;
}

const elementsOf = (page: Document) => [...page.querySelectorAll("*")];

function query(root: ParentNode, selector: string): Element[] {
	try { return [...root.querySelectorAll(selector)]; }
	catch { throw new SimulationError(`"${selector}" is not a valid selector`); }
}

/** `.book > h3` counts as shown when the code mentions both book and h3. */
function isShown(selector: string, code: string): boolean {
	return (selector.replace(/"[^"]*"|'[^']*'/g, "").match(/[\p{L}_][\p{L}\p{N}_-]*/gu) ?? []).every(name => code.includes(name));
}

const textOf = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim();

export function webFrames(page: Document, simulation: WebSimulation): Frames<WebFrame> {
	const order = new Map(elementsOf(page).map((element, index) => [element, index]));
	if (order.size > SIMULATION_LIMITS.elements) throw new SimulationError(`the page has more than ${SIMULATION_LIMITS.elements} elements`);
	const code = simulation.code.lines.join("\n");
	const initial: WebFrame = { hits: [], found: null, styles: [], columns: [], unseen: null, vars: [], output: [] };
	let last = initial;
	const steps = simulation.steps.map(step => {
		const matched = new Set<Element>();
		const frame: WebFrame = { ...last, hits: [], found: null, unseen: null, vars: structuredClone(last.vars), output: [...last.output] };
		for (const action of step.actions) {
			if (action.type === "var" || action.type === "print") {
				// An extracted column reads as the list the code builds.
				const lists = frame.columns.map(({ name, values }) => ({ name, kind: "list" as const, items: values.map(value => value ?? "") }));
				show(frame, action, namesOf(simulation.code, frame.vars, lists));
				continue;
			}
			if (action.type === "style") {
				query(page, action.selector);
				frame.styles = [...frame.styles, { selector: safeSelector(action.selector), declarations: cssDeclarations(action.declarations) }];
				continue;
			}
			// A step without a line doesn't claim one, and a group only pairs rows.
			if (step.from > 0 && !isShown(action.selector, code)) frame.unseen ??= action.selector;
			if (action.type === "select") {
				for (const element of query(page, action.selector)) matched.add(element);
				continue;
			}
			// One value per scope, like select_one inside a loop.
			const targets = action.scope
				? query(page, action.scope).map(scope => query(scope, action.selector)[0] ?? null)
				: query(page, action.selector);
			for (const element of targets) if (element) matched.add(element);
			const values = targets.map(element => !element ? null : action.attribute ? element.getAttribute(action.attribute) : textOf(element));
			const column = { name: action.column, values };
			frame.columns = frame.columns.some(({ name }) => name === column.name)
				? frame.columns.map(existing => existing.name === column.name ? column : existing) : [...frame.columns, column];
		}
		if (step.actions.some(({ type }) => type === "select" || type === "extract")) {
			frame.found = matched.size;
			frame.hits = [...matched].map(element => order.get(element)!);
		}
		return last = frame;
	});
	return { initial, steps };
}

/** One line of the page's HTML, and the elements it belongs to. */
export interface SourceLine { depth: number; text: string; elements: number[] }

/** The HTML the selectors run on, one element per line. Elements that hold
 * only text stay on one line. */
export function pageSource(page: Document): SourceLine[] {
	const order = new Map(elementsOf(page).map((element, index) => [element, index]));
	const lines: SourceLine[] = [];
	const write = (node: Node, depth: number, owners: number[]) => {
		if (node.nodeType === 3) {
			const text = (node.nodeValue ?? "").replace(/\s+/g, " ").trim();
			if (text) lines.push({ depth, text, elements: owners });
			return;
		}
		if (node.nodeType !== 1) return;
		const element = node as Element, tag = element.tagName.toLowerCase();
		const open = `<${tag}${[...element.attributes].map(({ name, value }) => value ? ` ${name}="${value}"` : ` ${name}`).join("")}>`;
		const elements = [...owners, order.get(element)!];
		const close = VOID.has(tag) ? "" : `</${tag}>`;
		if (!element.children.length) { lines.push({ depth, text: `${open}${textOf(element)}${close}`, elements }); return; }
		lines.push({ depth, text: open, elements });
		for (const child of [...element.childNodes]) write(child, depth + 1, elements);
		lines.push({ depth, text: close, elements });
	};
	for (const child of [...page.head?.childNodes ?? [], ...page.body.childNodes]) write(child, 0, []);
	return lines;
}
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

// ─── what reaches the screen ─────────────────────────────────────────────────

function safeSelector(selector: string): string {
	// `:host` would style the app's own box around the page.
	if (/[{}@\\]|:host|\/\*/i.test(selector)) throw new SimulationError(`"${selector}" can't be styled`);
	return selector;
}

/** Plain declarations only: no nested rules, and nothing that loads a file. */
export function cssDeclarations(text: string): string {
	const css = text.replace(/\/\*[\s\S]*?\*\//g, " ");
	if (/[{}@\\<]|\/\*|(?:url|src|image|image-set|cross-fade|element|paint)\s*\(/i.test(css)) throw new SimulationError("these styles aren't allowed in a simulation");
	return css.trim();
}

/** Never drawn. Selectors still find them: a script tag can be the lesson. */
const HIDDEN = new Set(["script", "style", "link", "meta", "base", "title", "template", "noscript", "iframe", "frame", "frameset", "object", "embed",
	"svg", "math", "video", "audio", "source", "track", "canvas", "portal"]);
const ATTRIBUTES = /^(?:class|id|alt|title|role|type|value|placeholder|colspan|rowspan|checked|selected|disabled|lang|dir|open|aria-[\w-]+|data-[\w-]+)$/;
const FOCUSABLE = new Set(["input", "button", "select", "textarea", "summary"]);

const BASE = `
:host { display: block; }
@layer base {
	* { box-sizing: border-box; }
	body { margin: 0; padding: 16px; font: 15px/1.45 var(--font-prose, sans-serif); color: var(--foreground); overflow-wrap: anywhere; }
	h1, h2, h3, h4, p, ul, ol, table, figure { margin: 0 0 8px; }
	h1 { font-size: 20px; line-height: 1.3; } h2 { font-size: 17px; line-height: 1.35; } h3, h4 { font-size: 15px; line-height: 1.4; }
	a { color: inherit; text-decoration: underline; text-underline-offset: 3px; }
	nav { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-bottom: 12px; }
	ul, ol { padding-left: 20px; } nav ul { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 0; margin: 0; list-style: none; }
	table { border-collapse: collapse; width: 100%; font-size: 14px; } th, td { text-align: left; padding: 4px 8px 4px 0; border-bottom: 1px solid var(--border); }
	button, input, select, textarea { font: inherit; color: inherit; background: var(--card); border: 1px solid var(--border); border-radius: 6px; padding: 4px 10px; max-width: 100%; }
	img { display: inline-block; min-width: 48px; min-height: 32px; padding: 6px; border: 1px dashed var(--border); border-radius: 6px; color: var(--muted-foreground); font-size: 12.5px; }
	[data-sim-item] { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; margin: 0 0 8px; padding: 10px 12px; list-style: none; border: 1px solid var(--border); border-radius: 8px; background: var(--card); }
	[data-sim-item] > * { margin: 0; }
}
[data-sim-hit] { outline: 2px solid var(--lh-warning) !important; outline-offset: 2px !important; border-radius: 4px; }
[data-sim-hug] { width: fit-content; max-width: 100%; }
[data-sim-item][data-sim-hit] { outline-offset: -1px !important; border-radius: 8px; }
`;

/** Siblings that share a class read as a list of cards. */
function isItem(element: Element): boolean {
	return !!element.className && element.children.length > 0 && /^(?:div|article|section|li)$/i.test(element.tagName)
		&& [element.previousElementSibling, element.nextElementSibling].some(near => near?.tagName === element.tagName && [...element.classList].some(name => near.classList.contains(name)));
}

export function drawPage(target: ShadowRoot, page: Document, frame: Pick<WebFrame, "hits" | "styles">): void {
	const owner = target.ownerDocument;
	const order = new Map(elementsOf(page).map((element, index) => [element, index]));
	const hits = new Set(frame.hits);
	const plain = !frame.styles.length && !page.querySelector("[style]");
	const copy = (source: Element): Element | null => {
		const tag = source.tagName.toLowerCase();
		if (HIDDEN.has(tag) || !/^[a-z][a-z0-9-]*$/.test(tag)) return null;
		const element = owner.createElement(tag);
		for (const { name, value } of [...source.attributes]) {
			if (ATTRIBUTES.test(name)) element.setAttribute(name, value);
			else if (name === "style") {
				try { element.setAttribute("style", cssDeclarations(value)); } catch { /* keep the element, drop its styles */ }
			}
		}
		if (FOCUSABLE.has(tag)) element.setAttribute("tabindex", "-1");
		if (isItem(source)) element.setAttribute("data-sim-item", "");
		if (hits.has(order.get(source)!)) {
			element.setAttribute("data-sim-hit", "");
			// Outline the words, not the empty rest of their row. Never on a page
			// that sets its own styles: there the box is what matters.
			if (plain && /^(?:h[1-6]|p)$/.test(tag)) element.setAttribute("data-sim-hug", "");
		}
		for (const child of [...source.childNodes]) {
			if (child.nodeType === 3) element.append(owner.createTextNode(child.nodeValue ?? ""));
			else if (child.nodeType === 1) { const node = copy(child as Element); if (node) element.append(node); }
		}
		return element;
	};
	const style = owner.createElement("style");
	style.textContent = BASE + frame.styles.map(({ selector, declarations }) => `${selector} { ${declarations} }`).join("\n");
	target.replaceChildren(style, copy(page.body)!);
}

export const parsePage = (html: string): Document => new DOMParser().parseFromString(html, "text/html");
