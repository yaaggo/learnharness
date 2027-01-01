import { FolderDeletionPendingError, studyDivision, StudyDivisionError } from "@/src/server";

/** The learner confirmed a proposed division: create its folders and sessions.
 * No model runs here. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await params;
	const body: unknown = await req.json().catch(() => null);
	try { return Response.json(studyDivision.create(id, body)); }
	catch (error) {
		if (error instanceof StudyDivisionError || error instanceof FolderDeletionPendingError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
		console.error(`[chat ${id}] study division failed:`, error);
		return Response.json({ error: "Could not create the sessions. Nothing was created; try again.", code: "failed" }, { status: 500 });
	}
}
