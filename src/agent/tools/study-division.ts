import type { AgentTool } from "@earendil-works/pi-agent-core";
import { STUDY_DIVISION_TOOL } from "../../core/pending.ts";
import { studyDivisionInputSchema, studyDivisionProblems } from "../../core/study-division.ts";
import { invalidInputResult, serverExecute } from "../tool-execute.ts";
import { withArgumentHeal } from "./heal.ts";

const SHOWN_TEXT = "The learner now sees the division as a card they can edit. Nothing exists yet: only the learner creates the sessions, from that card. " +
	"Tell them in one short sentence to review it there, then end your turn. Don't repeat the division and don't start teaching.";

const show = serverExecute(STUDY_DIVISION_TOOL, studyDivisionInputSchema, () => ({ text: SHOWN_TEXT, details: { ok: true } }));

/** Presents a division; it never creates anything (server/study-division.ts). */
export const studyDivisionTool: AgentTool<any> = withArgumentHeal({
	name: STUDY_DIVISION_TOOL,
	label: STUDY_DIVISION_TOOL,
	description: "Show the learner how a large study could be divided into folders and sessions. They edit it and decide whether to create it; this call creates nothing. " +
		"Each created session opens already knowing its own scope, the goal, and what the other sessions cover. " +
		"Every topic the learner listed belongs to exactly one session. To change a division, call again with all of it: the new card replaces the old one.",
	parameters: studyDivisionInputSchema,
	execute: async (toolCallId, input, signal, onUpdate) => {
		const problems = studyDivisionProblems(input);
		return problems.length > 0 ? invalidInputResult(STUDY_DIVISION_TOOL, problems) : show(toolCallId, input, signal, onUpdate);
	},
});
