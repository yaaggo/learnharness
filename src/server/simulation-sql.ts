import { fork } from "node:child_process";
import path from "node:path";
import { parseSimulation, SimulationError, simulationQueries, type SimulationQueryResult } from "../core/simulation.ts";
import { workerEnv } from "./session-query/runtime.ts";

const DEADLINE_MS = 5_000;
type Reply = { results: SimulationQueryResult[] } | { error: string };

// A lesson can hold several table simulations. They run one at a time, and
// never take the slot of the tutor's own session queries. Next can load this
// module more than once, so the queue lives on the process.
const shared = globalThis as typeof globalThis & { __lhSimulationQueue?: Promise<unknown> };

/** Run a `sql` simulation's queries over its own rows, in a disposable process. */
export function runSimulation(source: string, meta: string): Promise<SimulationQueryResult[]> {
	const parsed = parseSimulation(source, meta);
	if (!parsed.ok) return Promise.reject(new SimulationError(parsed.error));
	const { simulation } = parsed;
	if (simulation.kind !== "sql") return Promise.reject(new SimulationError("only table simulations run queries"));
	const queries = simulationQueries(simulation);
	if (!queries.length) return Promise.resolve([]);
	const result = (shared.__lhSimulationQueue ?? Promise.resolve()).then(() => execute({ tables: simulation.tables, queries }));
	shared.__lhSimulationQueue = result.catch(() => {});
	return result;
}

function execute(message: object): Promise<SimulationQueryResult[]> {
	return new Promise((resolve, reject) => {
		const workerPath = path.join(/* turbopackIgnore: true */ process.cwd(), "src/server/session-query/simulation-worker.cjs");
		const child = fork(/* turbopackIgnore: true */ workerPath, [], { env: workerEnv(), execArgv: ["--max-old-space-size=96"], stdio: ["ignore", "ignore", "ignore", "ipc"] });
		let reply: Reply | undefined;
		const timer = setTimeout(() => { reply ??= { error: "The query took too long" }; child.kill("SIGKILL"); }, DEADLINE_MS);
		child.once("message", value => { reply ??= value as Reply; child.kill("SIGKILL"); });
		child.once("error", () => { reply ??= { error: "The query could not start" }; });
		// Settle once the process is gone, so the next one never overlaps it.
		child.once("close", () => {
			clearTimeout(timer);
			if (reply && "results" in reply) resolve(reply.results);
			else reject(new SimulationError(reply?.error ?? "The query process stopped"));
		});
		child.send(message, error => { if (error) child.kill("SIGKILL"); });
	});
}
