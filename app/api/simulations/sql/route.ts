import { runSimulation, SimulationError } from "@/src/server";

/** Runs the queries of a table simulation over the made-up rows in its own
 * text. It never reads saved data, and no model runs here. */
export async function POST(req: Request): Promise<Response> {
	const body = await req.json().catch(() => null) as { source?: unknown; meta?: unknown } | null;
	if (typeof body?.source !== "string") return Response.json({ error: "A simulation source is required." }, { status: 400 });
	try { return Response.json({ results: await runSimulation(body.source, typeof body.meta === "string" ? body.meta : "") }); }
	catch (error) {
		if (error instanceof SimulationError) return Response.json({ error: error.message }, { status: 422 });
		console.error("[simulation] query failed:", error);
		return Response.json({ error: "Could not run the query." }, { status: 500 });
	}
}
