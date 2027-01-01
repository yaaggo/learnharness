import { checkDrawing, drawingNote, type LearnerWork } from "../core/learner-work.ts";
import { parseSimulation, simulationKey, SimulationError } from "../core/simulation.ts";
import { checkTrialResult, trialNote } from "../core/simulation-trial.ts";
import type { LhMessage } from "../core/native-messages.ts";
import { stores } from "./stores.ts";

const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const within = (value: unknown, source: string): boolean => typeof value === "string" ? flat(value).includes(source) : !!value && typeof value === "object" && Object.values(value).some(part => within(part, source));
/** The tutor really wrote this simulation in this session. */
const wrote = (messages: readonly LhMessage[], source: string) => messages.some(message => message.role === "assistant" && message.content.some(block =>
	block.type === "text" ? flat(block.text).includes(source) : block.type === "toolCall" && within(block.arguments, source)));

/** Save a test's result or a drawn prediction. What the tutor will read is
 * written here from checked numbers, never taken from the request. */
export function saveLearnerWork(chatId: string, input: { source: string; meta: string; trial?: unknown; drawing?: unknown }): LearnerWork | null {
	const chat = stores.chatStore.getChat(chatId);
	if (!chat) return null;
	const parsed = parseSimulation(input.source, input.meta);
	if (!parsed.ok || !wrote(chat.messages, flat(input.source))) throw new SimulationError("This simulation isn't in the session");
	const { simulation } = parsed, at = new Date().toISOString();
	let work: LearnerWork | null = null;
	if (simulation.kind === "test") {
		const trial = checkTrialResult(simulation, input.trial);
		if (trial) work = { at, trial, note: trialNote(simulation, trial) };
	} else if (simulation.kind === "graph") {
		const drawing = checkDrawing(simulation, input.drawing);
		if (drawing) work = { at, drawing, note: drawingNote(simulation, drawing) };
	}
	if (!work) throw new SimulationError("This isn't a result of that simulation");
	stores.chatStore.saveLearnerWork(chatId, simulationKey(input.source), work);
	return work;
}
