import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { httpFrames, listFrames, parseSimulation, simulationQueries, splitActions, type Simulation } from "../src/core/simulation.ts";

const parsed = (source: string, meta = "") => {
	const result = parseSimulation(source, meta);
	assert.ok(result.ok, result.ok ? "" : result.error);
	return result.simulation;
};
const refused = (source: string, meta = "") => {
	const result = parseSimulation(source, meta);
	assert.equal(result.ok, false);
	return result as Extract<typeof result, { ok: false }>;
};
const as = <K extends Simulation["kind"]>(simulation: Simulation, kind: K) => {
	assert.equal(simulation.kind, kind);
	return simulation as Extract<Simulation, { kind: K }>;
};

const WEB = `url: shop.example/books
--- page
<div class="book"><h3>Emma</h3></div>
--- code python
for book in soup.select(".book"):
    title = book.select_one("h3").text
--- steps
1 select .book :: Each book is one element; all match.
2 extract h3 in .book => title :: Take the title.
`;

describe("reading a simulation", () => {
	it("reads the scene, the code and the steps", () => {
		const web = as(parsed(WEB, "web"), "web");
		assert.equal(web.url, "shop.example/books");
		assert.equal(web.code.language, "python");
		assert.deepEqual(web.code.lines, ['for book in soup.select(".book"):', '    title = book.select_one("h3").text']);
		assert.deepEqual(web.steps.map(({ from, to, caption }) => ({ from, to, caption })), [
			{ from: 1, to: 1, caption: "Each book is one element; all match." }, { from: 2, to: 2, caption: "Take the title." },
		]);
		assert.deepEqual(web.steps[1]!.actions, [{ type: "extract", selector: "h3", scope: ".book", column: "title" }]);
	});

	it("accepts the kind on the first line, line ranges, and a step with no line", () => {
		const web = as(parsed(`web\n${WEB.replace("1 select", "1-2 select").replace("2 extract", "- extract")}`), "web");
		assert.deepEqual(web.steps.map(({ from, to }) => [from, to]), [[1, 2], [0, 0]]);
	});

	it("reads a dash as no action", () => {
		const web = as(parsed(WEB.replace("1 select .book", "1 -"), "web"), "web");
		assert.deepEqual(web.steps[0], { from: 1, to: 1, actions: [], caption: "Each book is one element; all match." });
	});

	it("reads an attribute and styles whose declarations contain separators", () => {
		const web = as(parsed(`--- page\n<a href="/a">x</a>\n--- code css\na { color: red; }\n--- steps\n1 extract a@href => link ; style a { color: red; margin: 0 } :: Both.`, "web"), "web");
		assert.deepEqual(web.steps[0]!.actions, [
			{ type: "extract", selector: "a", attribute: "href", column: "link" }, { type: "style", selector: "a", declarations: "color: red; margin: 0" },
		]);
	});

	it("only splits actions outside quotes, braces and brackets", () => {
		assert.deepEqual(splitActions(`print "a ; b" ; style p { a: b; c: d } ; select [x=";"]`), [`print "a ; b"`, "style p { a: b; c: d }", `select [x=";"]`]);
	});

	it("refuses what it can't show, keeping the code readable", () => {
		const cases: [string, string, RegExp][] = [
			[WEB, "chart", /kind/], [WEB.replace("2 extract", "9 extract"), "web", /line 9/], [WEB.replace("select .book", "click .book"), "web", /click/],
			[WEB.replace(/--- steps[\s\S]*/, ""), "web", /steps/], [WEB.replace(/--- page\n.*\n/, ""), "web", /page/],
			[`${WEB}${"1 select .book :: x\n".repeat(12)}`, "web", /12 steps/], [WEB.replace("Emma", "x".repeat(17_000)), "web", /16 KB/],
		];
		for (const [source, meta, message] of cases) {
			const result = refused(source, meta);
			assert.match(result.error, message);
			assert.equal(result.code?.language, "python", String(message));
		}
		assert.equal(refused("nothing here").code, undefined);
	});
});

const LIST = `--- data
nums = [5, 2, 8]
stack seen = []
i = 0
--- code python
nums[0], nums[1] = nums[1], nums[0]
seen.append(nums.pop())
print(i)
--- steps
1 at nums i=0 j=1 :: Compare.
1 swap nums 0 1 :: Swap.
2 pop nums ; push seen 8 ; done nums 0 :: Move.
3 var i = 2 ; print hello there :: Show.
`;

describe("algorithm steps", () => {
	it("computes every state from the operations", () => {
		const { initial, steps } = listFrames(as(parsed(LIST, "algo"), "algo"));
		assert.deepEqual(initial.lists.map(({ name, kind, items }) => [name, kind, items]), [["nums", "list", ["5", "2", "8"]], ["seen", "stack", []]]);
		assert.deepEqual(initial.vars, [["i", "0"]]);
		assert.deepEqual(steps[0]!.lists[0]!.marks, { 0: "i", 1: "j" });
		assert.deepEqual(steps[1]!.lists[0]!.items, ["2", "5", "8"]);
		assert.deepEqual(steps[1]!.lists[0]!.marks, { 0: "", 1: "" });
		assert.deepEqual(steps[2]!.lists.map(({ items }) => items), [["2", "5"], ["8"]]);
		assert.deepEqual(steps[2]!.lists[0]!.done, [0]);
		assert.deepEqual(steps[3]!.vars, [["i", "2"]]);
		assert.deepEqual(steps[3]!.output, ["hello there"]);
		assert.deepEqual(initial.lists[0]!.items, ["5", "2", "8"], "the initial state is not changed by later steps");
	});

	it("reads quoted text and nested values as single items", () => {
		const sim = as(parsed(LIST.replace("[5, 2, 8]", `["a, b", (1, 2), 'c']`).replace(/1 at[\s\S]*/, "1 at nums 2 :: x"), "algo"), "algo");
		assert.deepEqual(listFrames(sim).initial.lists[0]!.items, ["a, b", "(1, 2)", "c"]);
	});

	it("computes dictionaries by key", () => {
		const source = `--- data\nages = {"Ana": 30, "Bia Lu": [1, 2]}\nempty = {}\n--- code python\nx\n--- steps\n1 at ages "Ana" :: a\n1 set ages "Ana" 31 ; set ages Caio 7 :: b\n1 pop ages "Bia Lu" ; set empty "a: b" = 1 :: c`;
		const { initial, steps } = listFrames(as(parsed(source, "algo"), "algo"));
		assert.deepEqual([initial.lists[0]!.keys, initial.lists[0]!.items, initial.lists[1]!.keys], [["Ana", "Bia Lu"], ["30", "[1, 2]"], []]);
		assert.deepEqual(steps[0]!.lists[0]!.marks, { 0: "" });
		assert.deepEqual([steps[1]!.lists[0]!.keys, steps[1]!.lists[0]!.items, steps[1]!.lists[0]!.marks], [["Ana", "Bia Lu", "Caio"], ["31", "[1, 2]", "7"], { 0: "", 2: "" }]);
		assert.deepEqual(steps[2]!.lists.map(({ keys, items }) => [keys, items]), [[["Ana", "Caio"], ["31", "7"]], [["a: b"], ["1"]]]);
		for (const [action, message] of [['at ages "Z"', /no key "Z"/], ["push ages 1", /dictionary/], ["pop ages", /key/]] as const) {
			assert.throws(() => listFrames(as(parsed(source.replace('at ages "Ana"', action), "algo"), "algo")), message);
		}
	});

	it("rejects impossible operations instead of drawing a wrong state", () => {
		for (const [action, message] of [["swap nums 0 3", /position 3/], ["pop seen", /empty/], ["push other 1", /other/], ["at nums x", /position/], ["swap nums 0", /swap/]] as const) {
			assert.throws(() => listFrames(as(parsed(LIST.replace("swap nums 0 1", action), "algo"), "algo")), message);
		}
	});
});

const HTTP = `--- routes
GET /books/7 => 200 {"id": 7}
POST /books => 201
--- code javascript
const res = await fetch("/books/7");
--- steps
1 send GET /books/7 :: Ask.
1 reply :: Answer.
1 send GET https://api.example/missing?x=1 ; reply :: Missing.
1 send POST /books?draft=1 {"title":"A"} ; reply ; var res = Response :: Create.
`;

describe("client and server steps", () => {
	it("answers from the declared routes, and 404 without one", () => {
		const { initial, steps } = httpFrames(as(parsed(HTTP, "http"), "http"));
		assert.deepEqual(initial.messages, []);
		assert.deepEqual(steps[1]!.messages, [{ from: "client", method: "GET", path: "/books/7", body: "" }, { from: "server", status: 200, body: '{"id": 7}' }]);
		assert.equal(steps[1]!.fresh, 1);
		assert.deepEqual(steps[2]!.messages.at(-1), { from: "server", status: 404, body: "" });
		assert.deepEqual(steps[3]!.messages.at(-1), { from: "server", status: 201, body: "" });
		assert.deepEqual(steps[3]!.vars, [["res", "Response"]]);
	});

	it("rejects an answer nobody asked for", () => {
		assert.throws(() => httpFrames(as(parsed(HTTP.replace("1 send GET /books/7 :: Ask.\n", ""), "http"), "http")), /request/);
	});
});

const SQL = `--- table books(title, price)
Emma, 30
"Hard, Times", 24.5
Dune,
--- code sql
SELECT title
FROM books
WHERE price < 30;
--- steps
3 mark books where price < 30 ; query SELECT * FROM books WHERE price < 30 :: Filter.
1 query :: Choose the column.
`;

describe("table steps", () => {
	it("reads typed rows and prepares the queries that really run", () => {
		const sql = as(parsed(SQL, "sql"), "sql");
		assert.deepEqual(sql.tables, [{ name: "books", columns: ["title", "price"], rows: [["Emma", 30], ["Hard, Times", 24.5], ["Dune", null]] }]);
		assert.deepEqual(simulationQueries(sql), [
			'SELECT rowid FROM "books" WHERE (price < 30)', "SELECT * FROM books WHERE price < 30", "SELECT title\nFROM books\nWHERE price < 30;",
		]);
	});

	it("refuses rows that don't fit the table and marks on unknown tables", () => {
		assert.match(refused(SQL.replace("Emma, 30", "Emma, 30, 1"), "sql").error, /books/);
		assert.match(refused(SQL.replace("mark books", "mark films"), "sql").error, /films/);
		assert.match(refused(SQL.replace("books(title, price)", "books;drop(title)"), "sql").error, /table/);
	});
});
