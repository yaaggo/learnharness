import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { POST } from "../app/api/simulations/sql/route.ts";
import { runSimulation } from "../src/server/simulation-sql.ts";

const source = (steps: string, code = "SELECT title FROM books WHERE price < 30 ORDER BY price;") => `--- table books(title, price)
Emma, 30
Dune, 24
Ulysses, 18.5
--- table sales(title, units)
Dune, 2
Dune, 3
--- code sql
${code}
--- steps
${steps}`;

describe("table simulations", () => {
	it("returns what SQLite answers, including the full code for an empty query", async () => {
		const results = await runSimulation(source("1 mark books where price < 30 ; query :: x\n1 query SELECT b.title, sum(units) AS total FROM books b JOIN sales s ON s.title = b.title GROUP BY b.title :: y"), "sql");
		assert.deepEqual(results, [
			{ columns: ["rowid"], rows: [[2], [3]], more: false },
			{ columns: ["title"], rows: [["Ulysses"], ["Dune"]], more: false },
			{ columns: ["title", "total"], rows: [["Dune", 5]], more: false },
		]);
	});

	it("refuses writes, other statements and anything outside its own tables", async () => {
		for (const sql of ["DELETE FROM books", "SELECT 1; SELECT 2", "SELECT name FROM sqlite_schema", "SELECT load_extension('x')", "SELECT nope FROM books"]) {
			await assert.rejects(runSimulation(source(`1 query ${sql.includes(";") ? "" : sql} :: x`, sql), "sql"), sql);
		}
		await assert.rejects(runSimulation(source("1 mark books where 1) UNION SELECT name FROM sqlite_schema WHERE (1 :: x"), "sql"));
	});

	it("stops a query that never ends, then serves the next one", async () => {
		const endless = runSimulation(source("1 query :: x", "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT count(*) FROM n"), "sql");
		const next = runSimulation(source("1 query :: x"), "sql");
		await assert.rejects(endless, /too long/);
		assert.equal((await next)[0]!.rows.length, 2);
	});

	it("the route only accepts a readable table simulation", async () => {
		const post = (body: unknown) => POST(new Request("http://localhost/api/simulations/sql", { method: "POST", body: JSON.stringify(body) }));
		assert.equal((await post({})).status, 400);
		assert.equal((await post({ source: "SELECT 1", meta: "sql" })).status, 422);
		const ok = await post({ source: source("1 query :: x"), meta: "sql" });
		assert.equal(ok.status, 200);
		assert.deepEqual((await ok.json()).results[0].columns, ["title"]);
	});
});
