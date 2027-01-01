"use strict";
const { openQueryDatabase, executeReadOnly } = require("./sqlite.cjs");

// A fresh child runs one simulation's queries over its own made-up rows and
// exits. Same read-only surface and ceilings as the saved-session queries.
const quoted = name => `"${name}"`;

function run({ tables, queries }) {
	const names = new Set(tables.map(table => table.name.toLowerCase()));
	return queries.map(sql => {
		// The read-only guard also refuses its own setup, so each query gets
		// a new in-memory database.
		const db = openQueryDatabase();
		try {
			for (const { name, columns, rows } of tables) {
				db.exec(`CREATE TABLE ${quoted(name)} (${columns.map(quoted).join(", ")})`);
				const insert = db.prepare(`INSERT INTO ${quoted(name)} VALUES (${columns.map(() => "?").join(", ")})`);
				for (const row of rows) insert.run(...row);
			}
			const { columns, rows, truncated } = executeReadOnly(db, sql, names, {});
			return { columns, rows, more: truncated.rows || truncated.bytes };
		} finally { db.close(); }
	});
}

process.once("message", message => {
	let reply;
	try { reply = { results: run(message) }; }
	catch (error) { reply = { error: String(error.message).slice(0, 400) }; }
	if (process.connected) process.send(reply, () => process.exit(0));
});
process.on("disconnect", () => process.exit(0));
