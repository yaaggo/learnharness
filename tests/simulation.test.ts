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
		assert.deepEqual([steps[0]!.route, steps[1]!.fresh, steps[1]!.route, steps[2]!.route], [null, 1, 0, null]);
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

const play = (data: string, steps: string, language = "python") => listFrames(as(parsed(`--- data\n${data}\n--- code ${language}\na\nb\nc\n--- steps\n${steps}`, "algo"), "algo")).steps;

describe("values the app works out", () => {
	it("calculates variables, pointers and printed text from the scene", () => {
		const steps = play("nums = [3, 8, 12, 17]\nages = {\"Ana\": 30}\nlo = 0\nhi = 3\nname = \"Ana\"",
			'1 var mid = (lo + hi) // 2 ; at nums mid lo=lo\n1 var x = nums[mid] * 2 ; var lo += 1 ; var last = nums[-1]\n1 set ages name ages[name] + 1 ; push nums len(nums) ; print "{name} tem {ages[name]}"\n1 var big = x > 10 ; var half = x / 2');
		assert.deepEqual(steps[0]!.vars.at(-1), ["mid", "1"]);
		assert.deepEqual(steps[0]!.lists[0]!.marks, { 0: "lo", 1: "mid" });
		assert.deepEqual(steps[1]!.vars, [["lo", "1"], ["hi", "3"], ["name", '"Ana"'], ["mid", "1"], ["x", "16"], ["last", "17"]]);
		assert.deepEqual([steps[2]!.lists[1]!.items, steps[2]!.lists[0]!.items.at(-1), steps[2]!.output], [["31"], "4", ["Ana tem 31"]]);
		assert.deepEqual(steps[3]!.vars.slice(-2), [["big", "True"], ["half", "8.0"]]);
	});

	it("follows the language of the code", () => {
		const js = play("n = 5", "1 var half = n / 2 ; var even = n % 2 === 0 ; var back = (0 - n) % 3", "javascript");
		assert.deepEqual(js[0]!.vars.slice(1), [["half", "2.5"], ["even", "false"], ["back", "-2"]]);
		assert.deepEqual(play("n = 5", "1 var back = (0 - n) % 3")[0]!.vars[1], ["back", "1"]);
	});

	it("leaves text that isn't arithmetic over known names as written", () => {
		const text = ["2027-10-12", "Response 200", '{ id: 7, t: "Emma" }', '"a - b"', "total + 1", "fatorial(3)", "-5", "3"];
		const steps = play("n = 1", text.map(value => `1 var v = ${value}`).join("\n"));
		assert.deepEqual(steps.map(({ vars }) => vars[1]![1]), text);
		assert.deepEqual(play("s = []", '1 push s a() ; push s "n" ; print {x} n')[0]!.lists[0]!.items, ["a()", "n"]);
	});

	it("stops where the code would stop", () => {
		for (const [action, message] of [["var x = nums[9]", /nothing at 9/], ["var x = n / 0", /zero/], ["at nums n", /position 5/], ['var x = n + "a"', /calculated/]] as const) {
			assert.throws(() => play("nums = [1]\nn = 5", `1 ${action}`), message);
		}
	});
});

describe("trees and calls", () => {
	it("reads a tree, its empty places, and follows nodes by value", () => {
		const steps = play("tree t = 8(3(1, 6), 10(, 14))\nseen = []\nnode = 3", "1 at t 8\n2 at t node ; done t 8\n2 push seen 1 ; done t 1 3");
		const [tree] = steps[0]!.lists;
		assert.deepEqual([tree!.items, tree!.children], [["8", "3", "1", "6", "10", "14"], [[1, 4], [2, 3], [], [], [null, 5], []]]);
		assert.deepEqual([steps[1]!.lists[0]!.marks, steps[1]!.lists[0]!.done], [{ 1: "node" }, [0]]);
		assert.deepEqual(steps[2]!.lists[0]!.done, [0, 2, 1]);
	});

	it("rejects what a tree can't do", () => {
		for (const [data, action, message] of [["tree t = 1(2, 2)", "at t 2", /more than one/], ["tree t = 1", "at t 9", /no node "9"/], ["tree t = 1", "push t 2", /tree/]] as const) {
			assert.throws(() => play(data, `1 ${action}`), message);
		}
		assert.match(refused("--- data\ntree t = 1(2(3(4(5(6)))))\n--- code py\na\n--- steps\n1 at t 1", "algo").error, /levels/);
	});

	it("stacks calls and shows each return for one step, without a data section", () => {
		const source = "--- code python\na\nb\n--- steps\n1 call f(3)\n1 call f(2)\n2 return 1\n2 return 3 * 2\n2 - :: end";
		const { steps } = listFrames(as(parsed(source, "algo"), "algo"));
		assert.deepEqual(steps.map(({ calls }) => calls), [[{ text: "f(3)" }], [{ text: "f(3)" }, { text: "f(2)" }], [{ text: "f(3)" }, { text: "f(2)", returned: "1" }], [{ text: "f(3)", returned: "6" }], []]);
		assert.match(refused("--- code python\na\n--- steps\n1 var x = 1", "algo").error, /data/);
		assert.throws(() => listFrames(as(parsed(source.replace("1 call f(3)\n1 call f(2)\n", "1 call f(1)\n2 return 1\n"), "algo"), "algo")), /no call/);
	});
});
