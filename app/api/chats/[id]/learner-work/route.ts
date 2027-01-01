import { getChat, saveLearnerWork, SimulationError } from "@/src/server";

/** What the learner did in this session's simulations. No model runs here: the
 * tutor reads it with the learner's next message. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
	const chat = getChat((await params).id);
	return chat ? Response.json({ work: chat.learnerWork ?? {} }) : Response.json({ error: "Not found" }, { status: 404 });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await params;
	const body = await req.json().catch(() => null) as { source?: unknown; meta?: unknown; trial?: unknown; drawing?: unknown } | null;
	if (typeof body?.source !== "string" || typeof body.meta !== "string") return Response.json({ error: "A simulation and what was done in it are required." }, { status: 400 });
	try {
		const work = saveLearnerWork(id, { source: body.source, meta: body.meta, trial: body.trial, drawing: body.drawing });
		return work ? Response.json({ work }) : Response.json({ error: "Not found" }, { status: 404 });
	} catch (error) {
		if (error instanceof SimulationError) return Response.json({ error: error.message }, { status: 422 });
		console.error(`[chat ${id}] saving learner work failed:`, error);
		return Response.json({ error: "Could not save the result." }, { status: 500 });
	}
}
