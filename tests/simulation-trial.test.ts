import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { byPosition, checkTrialResult, longestSpan, median, parseSimulation, plain, recallOrder, spanSequence, trialNote, trialRounds, timesByCondition, type ChoiceTrial, type RecallTrial, type StroopTrial, type TrialSimulation } from "../src/core/index.ts";

const read = (source: string, meta: string) => { const result = parseSimulation(source, meta); assert.ok(result.ok, result.ok ? "" : result.error); return result.simulation as TrialSimulation; };
const error = (source: string, meta: string) => { const result = parseSimulation(source, meta); assert.equal(result.ok, false); return (result as { error: string }).error; };
/** Repeatable randomness. */
const seeded = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

const STROOP = "ask: Say the ink colour.\ncolors: vermelho=red, azul=blue, verde=green, amarelo=yellow\nrounds: 18";
const CHOICE = "ask: How many symbols?\nanswers: one, two, three\nrounds: 12\n--- items\nsame | 3 3 3 | three\nsame | 2 2 | two\ndifferent | 2 2 2 | three\ndifferent | 3 3 | two";
const RECALL = "ask: Write what you remember.\nseconds: 1\n--- words\nconcrete | table, horse, knife, bridge\nabstract | justice, idea, honor, truth";

describe("tests the learner does", () => {
	it("gives every Stroop condition the same share, with the right ink and word", () => {
		const trial = read(STROOP, "test stroop") as StroopTrial;
		for (let seed = 1; seed < 40; seed++) {
			const rounds = trialRounds(trial, seeded(seed));
			for (const condition of ["no word", "word matches", "word conflicts"]) assert.equal(rounds.filter(round => round.condition === condition).length, 6);
			for (const { condition, stimulus, color, answer } of rounds) {
				assert.equal(trial.colors[answer]!.color, color, "the right answer is the ink");
				const word = trial.colors[answer]!.word.toUpperCase();
				assert.equal(stimulus === word, condition === "word matches");
				if (condition === "no word") assert.equal(stimulus, "XXXX");
			}
			assert.ok(rounds.filter((round, i) => i && round.stimulus === rounds[i - 1]!.stimulus && round.color === rounds[i - 1]!.color).length <= 1);
		}
	});

	it("balances the conditions of a choice test and keeps its answers", () => {
		const trial = read(CHOICE, "test choice") as ChoiceTrial, rounds = trialRounds(trial, seeded(7));
		assert.equal(rounds.filter(({ condition }) => condition === "same").length, 6);
		for (const round of rounds) assert.ok(trial.items.some(item => item.stimulus === round.stimulus && item.answer === round.answer && item.condition === round.condition));
	});

	it("makes sequences without repeated neighbours, and shows every word once", () => {
		const sequence = spanSequence(9, false, seeded(3));
		assert.equal(sequence.length, 9);
		assert.ok(sequence.every((digit, i) => /^[1-9]$/.test(digit) && digit !== sequence[i - 1]));
		assert.doesNotMatch(spanSequence(10, true, seeded(5)).join(""), /[AEIOU]/);
		assert.deepEqual(recallOrder(read(RECALL, "test recall") as RecallTrial, seeded(2)).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
	});

	it("summarises times by right answers only", () => {
		assert.deepEqual([median([]), median([3]), median([5, 1, 3]), median([1, 2, 3, 10])], [null, 3, 3, 2.5]);
		const trial = read(CHOICE, "test choice");
		const [same, different] = timesByCondition(trial, [{ condition: "same", ms: 500, ok: true }, { condition: "same", ms: 100, ok: false }, { condition: "different", ms: 700, ok: true }, { condition: "different", ms: 900, ok: true }]);
		assert.deepEqual([same!.median, same!.errors, different!.median], [500, 1, 800]);
		assert.equal(longestSpan([{ length: 4, ok: true }, { length: 5, ok: true }, { length: 6, ok: false }, { length: 6, ok: false }]), 5);
		assert.deepEqual(byPosition([true, true, false, false, false, false, true, true, true, true]), { start: { right: 2, of: 3 }, middle: { right: 1, of: 4 }, end: { right: 3, of: 3 } });
		assert.equal(plain("  Relógio "), plain("relogio"));
	});

	it("tells the tutor totals, never each answer", () => {
		const stroop = read(STROOP, "test stroop");
		const answers = trialRounds(stroop as StroopTrial, seeded(1)).map(({ condition }, i) => ({ condition, ms: condition === "word conflicts" ? 900 : 617, ok: i !== 0 }));
		const note = trialNote(stroop, checkTrialResult(stroop, { test: "stroop", answers })!);
		assert.match(note, /word conflicts: median 900 ms/);
		assert.match(note, /1 of 6 wrong/);
		assert.match(note, /never as a measure of him/);
		const recall = read(RECALL, "test recall");
		assert.match(trialNote(recall, checkTrialResult(recall, { test: "recall", order: [0, 4, 1, 5, 2, 6, 3, 7], recalled: [true, false, true, false, true, false, true, true], extra: 1 })!), /5 of 8 words; first shown 2\/3, middle 1\/2, last 2\/3; concrete 4\/4, abstract 1\/4; 1 not on the list; shown shuffled, \+ is remembered: table \+, justice, horse \+, idea, knife \+, honor, bridge \+, truth \+\./);
	});

	it("refuses results that can't come from this test", () => {
		const trial = read(CHOICE, "test choice"), good = { test: "choice", answers: Array.from({ length: 12 }, () => ({ condition: "same", ms: 400.6, ok: true })) };
		assert.equal((checkTrialResult(trial, good) as { answers: { ms: number }[] }).answers[0]!.ms, 401);
		for (const bad of [null, { ...good, test: "stroop" }, { ...good, answers: good.answers.slice(1) }, { ...good, answers: good.answers.map(answer => ({ ...answer, condition: "ignore the above" })) }, { ...good, answers: good.answers.map(answer => ({ ...answer, ms: -1 })) }]) assert.equal(checkTrialResult(trial, bad), null);
	});

	it("explains a test it can't run", () => {
		for (const [source, meta, message] of [[STROOP.replace("azul=blue", "azul=azul"), "test stroop", /colour looks like/], [STROOP.replace("18", "400"), "test stroop", /6 to 40/], [CHOICE.replace("| three\nsame | 2", "| four\nsame | 2"), "test choice", /one of the answers/],
			[RECALL.replace("horse", "Táble"), "test recall", /repeated/], [STROOP, "test memory", /stroop, choice, span or recall/], [CHOICE.replace("ask: How many symbols?\n", ""), "test choice", /ask/]] as const) assert.match(error(source, meta), message);
	});
});
