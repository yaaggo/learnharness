import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { cssDeclarations, drawPage, pageSource, webFrames } from "../components/simulation/web-page.ts";
import { parseSimulation, type WebSimulation } from "../src/core/index.ts";

const HTML = `<h1>Books</h1><div class="book"><h3>Emma</h3><a href="/emma">see</a></div><div class="book"><h3>Dune</h3></div>`;
const page = (html = HTML) => parseHTML(`<!doctype html><html><head></head><body>${html}</body></html>`).document as unknown as Document;
const read = (steps: string, code = 'soup.select(".book h3")\nfind("a")["href"]') => {
	const result = parseSimulation(`--- page\n${HTML}\n--- code python\n${code}\n--- steps\n${steps}`, "web");
	assert.ok(result.ok);
	return result.simulation as WebSimulation;
};

describe("web simulations", () => {
	it("runs the selectors and keeps each group's first match, empty when missing", () => {
		const { initial, steps } = webFrames(page(), read("1 select .book :: a\n1 extract h3 in .book => title :: b\n2 extract a@href in .book => link :: c\n1 select .nope :: d"));
		assert.deepEqual([initial.hits, initial.found, initial.columns], [[], null, []]);
		assert.equal(steps[0]!.found, 2);
		assert.deepEqual(steps[1]!.columns, [{ name: "title", values: ["Emma", "Dune"] }]);
		assert.deepEqual(steps[2]!.columns, [{ name: "title", values: ["Emma", "Dune"] }, { name: "link", values: ["/emma", null] }]);
		assert.equal(steps[2]!.found, 1);
		assert.equal(steps[3]!.found, 0, "finding nothing is a result, not an error");
		assert.equal(steps[3]!.columns.length, 2, "collected data stays");
	});

	it("prints from what it collected, like the code", () => {
		const { steps } = webFrames(page(), read('1 extract h3 => titles :: a\n2 var n = len(titles) ; print "{titles[1]}: {n}" :: b'));
		assert.deepEqual([steps[1]!.vars, steps[1]!.output, steps[1]!.found, steps[0]!.output], [[["n", "2"]], ["Dune: 2"], null, []]);
	});

	it("says when a selector isn't the one in the code", () => {
		const { steps } = webFrames(page(), read('1 select .book > h3 :: a\n1 select .price :: b\n- select .price :: c'));
		assert.deepEqual(steps.map(({ unseen }) => unseen), [null, ".price", null]);
		assert.equal(webFrames(page(), read("1 extract h3 in .book => t :: a", 'soup.select("h3")')).steps[0]!.unseen, null, "a group only pairs rows");
		assert.equal(webFrames(page(), read("1 select .book :: a", 'soup.find_all("div", class_="book")')).steps[0]!.unseen, null);
	});

	it("draws a copy that can't run, load or navigate", () => {
		const { document } = parseHTML("<html><body><div id=host></div></body></html>");
		const host = document.querySelector("#host")! as unknown as ShadowRoot;
		const hostile = page(`<p class="x" onclick="steal()" style="background:url(https://evil.example/a)">ok</p><img src="https://evil.example/b" alt="cover"><a href="javascript:steal()">go</a><script>steal()</script><iframe src="https://evil.example"></iframe><svg onload="steal()"></svg><form action="https://evil.example"><button formaction="https://evil.example">Send</button></form>`);
		drawPage(host, hostile, { hits: [3], styles: [] });
		const html = (host as unknown as Element).innerHTML;
		assert.doesNotMatch(html, /evil|steal|<script|<iframe|<svg|onclick|href|src=/);
		assert.match(html, /<img alt="cover"/);
		assert.match(html, /<button tabindex="-1">Send/);
		assert.match(html, /<p[^>]*data-sim-hit[^>]*>ok/);
	});

	it("shows the HTML the selectors run on, and which lines each element owns", () => {
		const lines = pageSource(page(`<h1>Books</h1><div class="book" hidden><h3>Emma</h3>new <img src="a.png"></div>`));
		assert.deepEqual(lines.map(({ depth, text }) => `${"  ".repeat(depth)}${text}`), [
			"<h1>Books</h1>", '<div class="book" hidden>', "  <h3>Emma</h3>", "  new", '  <img src="a.png">', "</div>",
		]);
		const book = lines[1]!.elements[0]!;
		assert.deepEqual(lines.filter(({ elements }) => elements.includes(book)).length, 5);
	});

	it("draws siblings that share a class as cards", () => {
		const { document } = parseHTML("<html><body><div id=host></div></body></html>");
		const host = document.querySelector("#host")! as unknown as ShadowRoot;
		drawPage(host, page('<div class="item"><b>A</b></div><div class="item sold"><b>B</b></div><div class="note"><b>C</b></div>'), { hits: [], styles: [] });
		assert.deepEqual([...(host as unknown as Element).querySelectorAll("[data-sim-item]")].map(node => node.textContent), ["A", "B"]);
	});

	it("accepts plain declarations only", () => {
		assert.equal(cssDeclarations(" color: red; /* note */ gap: 4px "), "color: red;   gap: 4px");
		for (const bad of ["background: url(x)", "b: u\\72l(x)", "color: red } * { color: blue", "background: image-set('x' 1x)", "@import 'x'", "</style>"]) {
			assert.throws(() => cssDeclarations(bad), /allowed/, bad);
		}
		assert.throws(() => webFrames(page(), read("1 style :host { position: fixed } :: x")), /styled|valid/);
	});
});
