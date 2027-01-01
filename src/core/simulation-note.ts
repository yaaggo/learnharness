import type { ToolResultMessage } from "@earendil-works/pi-ai";
import { newMessageId, type LhMarkerMessage, type LhMessage } from "./native-messages.ts";
import { simulationProblems } from "./simulation.ts";

/**
 * Tells the tutor when a simulation it just wrote couldn't be shown, so the
 * lesson doesn't go on pointing at it. The note rides the learner's next
 * input: no extra model call, and never shown to the learner.
 */
export function simulationNote(messages: readonly LhMessage[]): string | null {
	const problems: string[] = [];
	// Only what the tutor wrote since the learner last spoke.
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i]!;
		if (message.role === "user" || (message.role === "custom" && message.customType === "practice-thinking")
			|| (message.role === "toolResult" && (message.details as { answeredAt?: unknown } | null)?.answeredAt)) break;
		if (message.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted") continue;
		for (const block of message.content) {
			if (block.type === "text") problems.push(...simulationProblems(block.text));
			else if (block.type === "toolCall") for (const value of Object.values(block.arguments ?? {})) if (typeof value === "string") problems.push(...simulationProblems(value));
		}
	}
	return problems.length ? `[Note from the app, not from the learner] A \`sim\` fence you wrote could not be shown, so he saw only its code: ${[...new Set(problems)].slice(0, 3).join("; ")}. Don't refer to what it would have shown. Write a corrected one only if the idea still needs it.` : null;
}

/** Its own hidden message, before ordinary learner text. */
export const newSimulationNote = (content: string): LhMarkerMessage => ({
	id: newMessageId(), role: "custom", customType: "simulation-note", content, display: true, details: null, timestamp: Date.now(),
});

/** A question's result must directly follow its call, so there the note joins
 * the text the tutor reads. The learner's card is drawn from `details`. */
export function withSimulationNote(result: LhMessage & ToolResultMessage, messages: readonly LhMessage[]): LhMessage & ToolResultMessage {
	const note = simulationNote(messages);
	return note ? { ...result, content: [...result.content, { type: "text" as const, text: note }] } : result;
}

/** Practice work is a marker whose content only the tutor reads. */
export function withPracticeSimulationNote(marker: LhMarkerMessage, messages: readonly LhMessage[]): LhMarkerMessage {
	const note = simulationNote(messages);
	return note ? { ...marker, content: `${marker.content}\n\n${note}` } : marker;
}
