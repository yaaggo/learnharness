/**
 * `test` simulations: short experiments the learner does on themself. The
 * tutor picks the test and its material; the app runs it, times it and works
 * out the result. Pure: the clock and the screen are in
 * components/simulation/trial.tsx.
 */
import { fail } from "./simulation-values.ts";

export const TRIAL_LIMITS = { rounds: 40, answers: 4, items: 24, conditions: 4, words: 20, span: 10 } as const;
/** Named so a button always says which colour it is. */
export const TRIAL_COLORS = ["red", "blue", "green", "yellow", "orange", "purple", "pink", "brown"] as const;
export type TrialColor = typeof TRIAL_COLORS[number];

/** `ask` is empty where the tutor left the test's usual instruction to the app. */
interface Base { kind: "test"; ask: string }
export type StroopTrial = Base & { test: "stroop"; colors: { word: string; color: TrialColor }[]; rounds: number };
export type ChoiceTrial = Base & { test: "choice"; answers: string[]; items: { condition: string; stimulus: string; answer: number }[]; rounds: number };
export type SpanTrial = Base & { test: "span"; from: number; letters: boolean; reverse: boolean };
export type RecallTrial = Base & { test: "recall"; words: { condition: string; word: string }[]; seconds: number };
export type TrialSimulation = StroopTrial | ChoiceTrial | SpanTrial | RecallTrial;

/** Stroop's conditions are the app's own; a choice test names its own. */
export const STROOP_CONDITIONS = ["no word", "word matches", "word conflicts"] as const;

export function readTrial(head: readonly string[], section: (name: string) => string[]): TrialSimulation {
	const test = head.map(word => word.toLowerCase()).find(word => ["stroop", "choice", "span", "recall"].includes(word)) ?? headed(head, "test")?.toLowerCase();
	const ask = headed(head, "ask") ?? (test === "choice" ? fail("the test needs ask: what to do") : "");
	const number = (key: string, otherwise: number, from: number, to: number) => {
		const text = headed(head, key), value = text === undefined ? otherwise : Number(text);
		return value >= from && value <= to ? value : fail(`${key} goes from ${from} to ${to}`);
	};
	switch (test) {
		case "stroop": {
			const colors = list(headed(head, "colors") ?? "").map(part => {
				const [word = "", color = ""] = part.split("=").map(text => text.trim());
				return word && (TRIAL_COLORS as readonly string[]).includes(color.toLowerCase()) ? { word, color: color.toLowerCase() as TrialColor } : fail(`a colour looks like vermelho=red, from ${TRIAL_COLORS.join(", ")}`);
			});
			if (colors.length < 2 || colors.length > TRIAL_LIMITS.answers || new Set(colors.map(({ color }) => color)).size !== colors.length) fail("a Stroop test needs 2 to 4 different colors");
			return { kind: "test", test, ask, colors, rounds: number("rounds", 18, 6, TRIAL_LIMITS.rounds) };
		}
		case "choice": {
			const answers = list(headed(head, "answers") ?? section("answers").join(","));
			if (answers.length < 2 || answers.length > TRIAL_LIMITS.answers || new Set(answers).size !== answers.length) fail("a choice test needs 2 to 4 different answers");
			const items = section("items").map(line => {
				const [condition = "", stimulus = "", right = ""] = line.split(/\s*\|\s*/), answer = answers.indexOf(right);
				return condition && stimulus && answer >= 0 ? { condition, stimulus, answer } : fail(`an item is condition | what he sees | one of the answers: "${line.slice(0, 40)}"`);
			});
			if (items.length < 2 || items.length > TRIAL_LIMITS.items) fail(`a choice test needs 2 to ${TRIAL_LIMITS.items} items`);
			if (new Set(items.map(({ condition }) => condition)).size > TRIAL_LIMITS.conditions) fail(`more than ${TRIAL_LIMITS.conditions} conditions`);
			return { kind: "test", test, ask, answers, items, rounds: number("rounds", Math.min(16, Math.max(8, items.length * 2)), 4, TRIAL_LIMITS.rounds) };
		}
		case "span": return { kind: "test", test, ask, from: number("from", 4, 2, 7), letters: /letter/i.test(headed(head, "show") ?? ""), reverse: /back|reverse/i.test(headed(head, "order") ?? "") };
		case "recall": {
			const words = section("words").flatMap(line => {
				const [condition, words] = line.includes("|") ? line.split(/\s*\|\s*/) : ["", line];
				return list(words ?? "").map(word => ({ condition: condition!, word }));
			});
			if (words.length < 5 || words.length > TRIAL_LIMITS.words) fail(`a recall test needs 5 to ${TRIAL_LIMITS.words} words`);
			if (new Set(words.map(({ word }) => plain(word))).size !== words.length) fail("a word is repeated in the list");
			if (new Set(words.map(({ condition }) => condition)).size > TRIAL_LIMITS.conditions) fail(`more than ${TRIAL_LIMITS.conditions} conditions`);
			return { kind: "test", test, ask, words, seconds: number("seconds", 1, 0.5, 4) };
		}
		default: return fail("the test is stroop, choice, span or recall");
	}
}

const headed = (head: readonly string[], key: string) => head.map(line => new RegExp(`^${key}:\\s*(.+)$`, "i").exec(line)?.[1]?.trim()).find(Boolean);
const list = (text: string) => text.split(",").map(part => part.trim()).filter(Boolean);

// ─── what is shown ───────────────────────────────────────────────────────────

export type Random = () => number;
function shuffled<Item>(items: readonly Item[], random: Random): Item[] {
	const all = [...items];
	for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [all[i], all[j]] = [all[j]!, all[i]!]; }
	return all;
}

export interface TrialRound { condition: string; stimulus: string; color?: TrialColor; answer: number }

/** Equal shares of each condition in a random order, avoiding the same thing
 * twice in a row, which is faster for reasons the test isn't about. */
export function trialRounds(trial: StroopTrial | ChoiceTrial, random: Random = Math.random): TrialRound[] {
	const rounds: TrialRound[] = [];
	if (trial.test === "stroop") {
		const { colors } = trial, turn = Math.floor(random() * colors.length);
		for (let i = 0; i < trial.rounds; i++) {
			const condition = STROOP_CONDITIONS[i % 3]!, answer = (Math.floor(i / 3) + turn) % colors.length;
			const other = (answer + 1 + Math.floor(random() * (colors.length - 1))) % colors.length;
			rounds.push({ condition, answer, color: colors[answer]!.color, stimulus: condition === "no word" ? "XXXX" : colors[condition === "word matches" ? answer : other]!.word.toUpperCase() });
		}
	} else {
		const groups = [...new Set(trial.items.map(({ condition }) => condition))].map(condition => shuffled(trial.items.filter(item => item.condition === condition), random));
		for (let i = 0; i < trial.rounds; i++) { const group = groups[i % groups.length]!; rounds.push({ ...group[Math.floor(i / groups.length) % group.length]! }); }
	}
	let best = shuffled(rounds, random);
	const repeats = (order: TrialRound[]) => order.filter((round, i) => i > 0 && round.stimulus === order[i - 1]!.stimulus && round.color === order[i - 1]!.color).length;
	for (let i = 0; i < 40 && repeats(best) > 0; i++) { const order = shuffled(rounds, random); if (repeats(order) < repeats(best)) best = order; }
	return best;
}

export function spanSequence(length: number, letters: boolean, random: Random = Math.random): string[] {
	// No vowels, so letters don't make words; no neighbours repeated.
	const from = letters ? [..."BCDFGHJKLMNPRSTV"] : [..."123456789"], sequence: string[] = [];
	while (sequence.length < length) { const next = from[Math.floor(random() * from.length)]!; if (next !== sequence.at(-1)) sequence.push(next); }
	return sequence;
}
export const recallOrder = (trial: RecallTrial, random: Random = Math.random): number[] => shuffled(trial.words.map((_, index) => index), random);

/** Case, accents and spaces don't count against memory. */
export const plain = (word: string) => word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

// ─── the result ──────────────────────────────────────────────────────────────

export type TrialResult =
	| { test: "stroop" | "choice"; answers: { condition: string; ms: number; ok: boolean }[] }
	| { test: "span"; tries: { length: number; ok: boolean }[] }
	/** Words as positions in the tutor's list, in the order they were shown. */
	| { test: "recall"; order: number[]; recalled: boolean[]; extra: number };

export const trialConditions = (trial: TrialSimulation): string[] => trial.test === "stroop" ? [...STROOP_CONDITIONS]
	: trial.test === "choice" ? [...new Set(trial.items.map(({ condition }) => condition))] : trial.test === "recall" ? [...new Set(trial.words.map(({ condition }) => condition))] : [];

export function median(values: readonly number[]): number | null {
	const sorted = [...values].sort((a, b) => a - b), half = sorted.length >> 1;
	return !sorted.length ? null : sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
}

/** Times only count right answers, the usual practice: a slip is often fast. */
export const timesByCondition = (trial: TrialSimulation, answers: readonly { condition: string; ms: number; ok: boolean }[]) => trialConditions(trial).map(condition => {
	const mine = answers.filter(answer => answer.condition === condition), right = mine.filter(({ ok }) => ok).map(({ ms }) => ms);
	return { condition, rounds: mine.length, errors: mine.length - right.length, times: right, median: median(right) };
});
export const longestSpan = (tries: readonly { length: number; ok: boolean }[]) => Math.max(0, ...tries.filter(({ ok }) => ok).map(({ length }) => length));
/** First three, middle, last three, as shown. */
export function byPosition(recalled: readonly boolean[]) {
	const ends = recalled.length >= 8 ? 3 : 2, share = (part: readonly boolean[]) => ({ right: part.filter(Boolean).length, of: part.length });
	return { start: share(recalled.slice(0, ends)), middle: share(recalled.slice(ends, -ends)), end: share(recalled.slice(-ends)) };
}

/** A result as saved by the browser, or null when it can't be one. */
export function checkTrialResult(trial: TrialSimulation, value: unknown): TrialResult | null {
	const result = value as Partial<Record<string, unknown>> | null;
	if (typeof result !== "object" || result === null || result.test !== trial.test) return null;
	const rows = (key: string, limit: number) => Array.isArray(result[key]) && result[key].length > 0 && result[key].length <= limit ? result[key] as unknown[] : null;
	const row = (entry: unknown) => typeof entry === "object" && entry !== null ? entry as Record<string, unknown> : {};
	if (trial.test === "stroop" || trial.test === "choice") {
		const conditions = trialConditions(trial), answers = rows("answers", TRIAL_LIMITS.rounds)?.map(row);
		if (answers?.length !== trial.rounds || answers.some(({ condition, ms, ok }) => !conditions.includes(condition as string) || typeof ms !== "number" || !(ms >= 0 && ms < 600_000) || typeof ok !== "boolean")) return null;
		return { test: trial.test, answers: answers.map(({ condition, ms, ok }) => ({ condition: condition as string, ms: Math.round(ms as number), ok: ok as boolean })) };
	}
	if (trial.test === "span") {
		const tries = rows("tries", 30)?.map(row);
		if (!tries || tries.some(({ length, ok }) => !Number.isInteger(length) || (length as number) < 1 || (length as number) > TRIAL_LIMITS.span || typeof ok !== "boolean")) return null;
		return { test: "span", tries: tries.map(({ length, ok }) => ({ length: length as number, ok: ok as boolean })) };
	}
	const order = rows("order", TRIAL_LIMITS.words), recalled = rows("recalled", TRIAL_LIMITS.words), extra = result.extra;
	if (!order || recalled?.length !== order.length || order.length !== trial.words.length || new Set(order).size !== order.length || order.some(at => !Number.isInteger(at) || !trial.words[at as number])
		|| recalled.some(ok => typeof ok !== "boolean") || !Number.isInteger(extra) || (extra as number) < 0 || (extra as number) > 200) return null;
	return { test: "recall", order: order as number[], recalled: recalled as boolean[], extra: extra as number };
}

/** What the tutor reads: totals, never each answer. */
export function trialNote(trial: TrialSimulation, result: TrialResult): string {
	const body = result.test === "span" ? `longest sequence repeated right: ${longestSpan(result.tries)} ${trial.test === "span" && trial.letters ? "letters" : "digits"}${trial.test === "span" && trial.reverse ? ", backwards" : ""}, in ${result.tries.length} tries`
		: result.test === "recall" ? recallText(trial as RecallTrial, result)
			: timesByCondition(trial, result.answers).map(({ condition, rounds, errors, median }) => `${condition}: median ${median === null ? "none" : `${Math.round(median)} ms`}, ${errors} of ${rounds} wrong`).join("; ");
	return `he did the \`${trial.test}\` test${trial.ask && ` ("${trial.ask.slice(0, 120)}")`}: ${body}. It is one short try at home: read it with him as an example of the effect, or of its absence, never as a measure of him.`;
}
function recallText(trial: RecallTrial, { order, recalled, extra }: Extract<TrialResult, { test: "recall" }>): string {
	const { start, middle, end } = byPosition(recalled), conditions = trialConditions(trial);
	return [`${recalled.filter(Boolean).length} of ${recalled.length} words`, `first shown ${start.right}/${start.of}, middle ${middle.right}/${middle.of}, last ${end.right}/${end.of}`,
		...(conditions.length > 1 ? [conditions.map(condition => { const mine = order.flatMap((at, i) => trial.words[at]!.condition === condition ? [recalled[i]!] : []); return `${condition} ${mine.filter(Boolean).length}/${mine.length}`; }).join(", ")] : []),
		...(extra ? [`${extra} not on the list`] : []), `shown shuffled, + is remembered: ${order.map((at, i) => `${trial.words[at]!.word}${recalled[i] ? " +" : ""}`).join(", ")}`].join("; ");
}
