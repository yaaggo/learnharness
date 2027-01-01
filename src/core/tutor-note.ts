import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type { LearnerWork } from "./learner-work.ts";
import { newMessageId, type LhMarkerMessage, type LhMessage } from "./native-messages.ts";
import { simulationProblems } from "./simulation.ts";

/**
 * What the app tells the tutor about its simulations: one that couldn't be
 * shown, so the lesson doesn't go on pointing at it, and what the learner did
 * in one (a test's result, a drawn prediction). It rides the learner's next
 * input: no extra model call, and not shown as if the learner had written it.
 */
interface NotedRecord { messages: readonly LhMessage[]; learnerWork?: Readonly<Record<string, LearnerWork>> }

/** Learner input that carries notes. Plugin answers go by another path, so
 * what they leave unsaid waits for the next one. */
const carries = (message: LhMessage): boolean => message.role === "user" || (message.role === "custom" && message.customType === "practice-thinking")
	|| (message.role === "toolResult" && !!(message.details as { answeredAt?: unknown } | null)?.answeredAt && (message.details as { kind?: unknown }).kind !== "plugin-question");

export function tutorNote({ messages, learnerWork }: NotedRecord): string | null {
	let last = messages.length - 1;
	while (last >= 0 && !carries(messages[last]!)) last--;
	const problems: string[] = [];
	for (const message of messages.slice(last + 1)) {
		if (message.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted") continue;
		for (const block of message.content) {
			if (block.type === "text") problems.push(...simulationProblems(block.text));
			else if (block.type === "toolCall") for (const value of Object.values(block.arguments ?? {})) if (typeof value === "string") problems.push(...simulationProblems(value));
		}
	}
	const since = messages[last]?.timestamp ?? 0;
	const work = Object.values(learnerWork ?? {}).filter(({ at }) => Date.parse(at) > since).map(({ note }) => note);
	const notes = [
		...(problems.length ? [`A \`sim\` fence you wrote could not be shown, so he saw at most its code: ${[...new Set(problems)].slice(0, 3).join("; ")}. Don't refer to what it would have shown. Write a corrected one only if the idea still needs it.`] : []),
		...work.slice(-4).map(note => note[0]!.toUpperCase() + note.slice(1)),
	];
	return notes.length ? `[Note from the app, not from the learner] ${notes.join("\n\n")}` : null;
}

/** Its own hidden message, before ordinary learner text. */
export const newTutorNote = (content: string): LhMarkerMessage => ({
	id: newMessageId(), role: "custom", customType: "simulation-note", content, display: true, details: null, timestamp: Date.now(),
});

/** A question's result must directly follow its call, so there the note joins
 * the text the tutor reads. The learner's card is drawn from `details`. */
export function withTutorNote(result: LhMessage & ToolResultMessage, record: NotedRecord): LhMessage & ToolResultMessage {
	const note = tutorNote(record);
	return note ? { ...result, content: [...result.content, { type: "text" as const, text: note }] } : result;
}

/** Practice work is a marker whose content only the tutor reads. */
export function withPracticeTutorNote(marker: LhMarkerMessage, record: NotedRecord): LhMarkerMessage {
	const note = tutorNote(record);
	return note ? { ...marker, content: `${marker.content}\n\n${note}` } : marker;
}
