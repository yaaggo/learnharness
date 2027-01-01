"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
	axisTicks, byPosition, longestSpan, plain, recallOrder, spanSequence, timesByCondition, trialConditions, trialRounds, TRIAL_LIMITS,
	type ChoiceTrial, type LearnerWork, type RecallTrial, type SpanTrial, type StroopTrial, type TrialColor, type TrialResult, type TrialRound, type TrialSimulation,
} from "@/src/core";
import type { SaveWork } from "./learner-work";
import type { useSimulationLock } from "./lock";
import { INKS, Label, useWidth } from "./parts";

/**
 * A short experiment the learner does on themself (src/core/simulation-trial.ts).
 * It says beforehand what it is and who sees the result, can be left at any
 * moment, and only a finished one is kept.
 */

/** Bright enough on dark, deep enough on light, and always named on the button. */
const COLORS: Record<TrialColor, string> = {
	red: "light-dark(#c62828, #ef5b5b)", blue: "light-dark(#1d5fd1, #5b9bff)", green: "light-dark(#1f8a3b, #43c667)", yellow: "light-dark(#a87900, #eac23c)",
	orange: "light-dark(#c85a00, #ff9a3d)", purple: "light-dark(#7a35b8, #b98aff)", pink: "light-dark(#c2317f, #ff7fbf)", brown: "light-dark(#7a4a22, #b98355)",
};
const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
	const stop = () => { clearTimeout(timer); reject(new Stopped()); };
	const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
	if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
});
class Stopped extends Error {}

export function Trial({ trial, locked, work, save }: { trial: TrialSimulation; locked: Exclude<ReturnType<typeof useSimulationLock>, null>; work: LearnerWork | null; save: SaveWork }) {
	const [running, setRunning] = useState(0);
	const [result, setResult] = useState<TrialResult | null>(null);
	const [lost, setLost] = useState(false);
	const shown = result ?? work?.trial ?? null;
	const finish = useCallback((done: TrialResult) => {
		setRunning(0); setResult(done); setLost(false);
		if (save.kept) void save({ trial: done }).then(saved => setLost(!saved));
	}, [save]);
	const start = () => setRunning(count => count + 1), leave = useCallback(() => setRunning(0), []);
	return <div data-testid="learner-trial" className="@container overflow-hidden rounded-xl border bg-card text-sm font-normal text-card-foreground">
		<div className={cn("grid min-h-72 bg-background p-4", (running || !shown) && "place-items-center text-center")}>
			{running ? trial.test === "span" ? <Span key={running} trial={trial} finish={finish} /> : trial.test === "recall" ? <Recall key={running} trial={trial} finish={finish} /> : <Choice key={running} trial={trial} finish={finish} leave={leave} />
				: shown ? <Result trial={trial} result={shown} again={start} /> : <div className="grid max-w-[46ch] justify-items-center gap-3">
					<p className="m-0 text-lg/snug">{trial.ask || <Label>{usual(trial)}</Label>}</p>
					<p className="m-0 text-muted-foreground"><Label>{size(trial)}</Label></p>
					{locked !== "option" && <Button type="button" className="mt-1" onClick={start}>Start</Button>}
				</div>}
		</div>
		<div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 border-t px-4 py-2 text-muted-foreground">
			<Label>{lost ? "The result couldn't be saved, so the tutor won't see it." : save.kept ? "Your result goes to the tutor with your next message." : "Your result stays on this screen."}</Label>
			{running > 0 && <Button type="button" size="xs" variant="ghost" onClick={leave}>Stop</Button>}
		</div>
	</div>;
}

const usual = (trial: TrialSimulation) => trial.test === "stroop" ? "Say the color of the ink, not the word." : trial.test === "recall" ? "Look at the words. Then write the ones you remember."
	: trial.test !== "span" ? "" : trial.reverse ? "Look at the sequence. Then type it backwards." : "Look at the sequence. Then type it in the same order.";
const size = (trial: TrialSimulation) => trial.test === "span" ? "It gets longer until you miss twice. About a minute." : trial.test === "recall" ? `${trial.words.length} words, one at a time.` : `${trial.rounds} rounds. Be quick, but get them right.`;

/** Runs a script of timed moments that stops cleanly when the test is left. */
function useScript(play: (signal: AbortSignal) => Promise<void>) {
	const script = useRef(play);
	useEffect(() => {
		const controller = new AbortController();
		script.current(controller.signal).catch(error => { if (!(error instanceof Stopped)) throw error; });
		return () => controller.abort();
	}, []);
}
function useCountdown(): [ReactNode, (signal: AbortSignal) => Promise<void>] {
	const [left, setLeft] = useState<number | null>(3);
	return [left === null ? null : <Big muted>{left}</Big>, async signal => { for (const count of [3, 2, 1]) { setLeft(count); await wait(600, signal); } setLeft(null); }];
}
const Big = ({ children, muted, color }: { children: ReactNode; muted?: boolean; color?: string }) => <div className={cn("text-5xl font-bold break-words", muted && "text-muted-foreground")} style={color ? { color } : undefined}>{children}</div>;

function Choice({ trial, finish, leave }: { trial: StroopTrial | ChoiceTrial; finish: (result: TrialResult) => void; leave: () => void }) {
	const [rounds] = useState(() => trialRounds(trial));
	const [now, setNow] = useState<{ round: TrialRound; index: number } | null>(null);
	const [count, countdown] = useCountdown();
	const reply = useRef<((answer: number) => void) | null>(null), shownAt = useRef(0);
	useScript(async signal => {
		await countdown(signal);
		const answers: { condition: string; ms: number; ok: boolean }[] = [];
		for (const [index, round] of rounds.entries()) {
			setNow(null);
			// Uneven gaps, so the moment can't be anticipated.
			await wait(350 + Math.random() * 250, signal);
			setNow({ round, index });
			const answer = await new Promise<number>((resolve, reject) => {
				signal.addEventListener("abort", () => reject(new Stopped()), { once: true });
				reply.current = resolve;
			});
			reply.current = null;
			answers.push({ condition: round.condition, ms: performance.now() - shownAt.current, ok: answer === round.answer });
		}
		finish({ test: trial.test, answers });
	});
	// The clock starts when the word is painted, not when React is asked for it.
	useEffect(() => {
		if (!now) return;
		shownAt.current = performance.now();
		const frame = requestAnimationFrame(() => { shownAt.current = performance.now(); });
		return () => cancelAnimationFrame(frame);
	}, [now]);
	const names = trial.test === "stroop" ? trial.colors.map(({ word }) => word) : trial.answers;
	// While it runs, the number keys answer it and nothing else on the page.
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.altKey || event.ctrlKey || event.metaKey) return;
			const answer = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1;
			if (event.key !== "Escape" && (answer < 0 || answer >= names.length)) return;
			event.preventDefault(); event.stopImmediatePropagation();
			if (event.key === "Escape") leave(); else if (!event.repeat) reply.current?.(answer);
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [names.length, leave]);
	return count ? <>{count}</> : <div className="grid w-full justify-items-center gap-8">
		<div className="grid min-h-16 place-items-center">{now ? <Big color={now.round.color && COLORS[now.round.color]}>{now.round.stimulus}</Big> : <Big muted>+</Big>}</div>
		<div className="flex flex-wrap justify-center gap-2">{names.map((name, index) => <Button key={name} type="button" variant="outline" className="h-11 min-w-28 text-base"
			onPointerDown={event => { event.preventDefault(); reply.current?.(index); }} onClick={event => { if (event.detail === 0) reply.current?.(index); }}>
			<span className="font-mono text-xs text-muted-foreground" aria-hidden="true">{index + 1}</span>{name}</Button>)}</div>
		<div className="flex h-1 w-full max-w-64 overflow-hidden rounded-full bg-accent" role="progressbar" aria-valuemin={0} aria-valuemax={rounds.length} aria-valuenow={now?.index ?? 0}><span className="bg-muted-foreground" style={{ width: `${(now?.index ?? 0) / rounds.length * 100}%` }} /></div>
	</div>;
}

const FIELD = "w-full max-w-sm rounded-md border bg-card px-3 py-2 text-base outline-none focus-visible:border-ring";

function Span({ trial, finish }: { trial: SpanTrial; finish: (result: TrialResult) => void }) {
	const [count, countdown] = useCountdown();
	const [symbol, setSymbol] = useState<string | null>(null);
	const [asking, setAsking] = useState<{ length: number } | null>(null);
	const [verdict, setVerdict] = useState<boolean | null>(null);
	const reply = useRef<((text: string) => void) | null>(null);
	useScript(async signal => {
		await countdown(signal);
		const tries: { length: number; ok: boolean }[] = [];
		for (let length = trial.from, missed = 0; length <= TRIAL_LIMITS.span && missed < 2;) {
			const sequence = spanSequence(length, trial.letters);
			for (const next of sequence) { setSymbol(next); await wait(750, signal); setSymbol(null); await wait(200, signal); }
			setAsking({ length });
			const text = await new Promise<string>((resolve, reject) => { signal.addEventListener("abort", () => reject(new Stopped()), { once: true }); reply.current = resolve; });
			setAsking(null);
			const wanted = (trial.reverse ? [...sequence].reverse() : sequence).join(""), ok = text.toUpperCase().replace(/[^A-Z0-9]/g, "") === wanted;
			tries.push({ length, ok });
			setVerdict(ok); await wait(700, signal); setVerdict(null);
			if (ok) { length++; missed = 0; } else missed++;
		}
		finish({ test: "span", tries });
	});
	if (count) return <>{count}</>;
	if (verdict !== null) return <p className={cn("m-0 text-lg", verdict ? "text-success" : "text-muted-foreground")}><Label>{verdict ? "Right" : "Not this time"}</Label></p>;
	return asking ? <Answer key={asking.length} label={trial.reverse ? "Now backwards" : "Now in the same order"} done="Check" send={text => reply.current?.(text)} /> : <Big>{symbol ?? " "}</Big>;
}

function Answer({ label, done, send, long }: { label: string; done: string; send: (text: string) => void; long?: boolean }) {
	const [text, setText] = useState("");
	const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
	useEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
	const Field = long ? "textarea" : "input";
	return <form className="grid w-full justify-items-center gap-4" onSubmit={event => { event.preventDefault(); event.stopPropagation(); send(text); }}>
		<label className="grid w-full justify-items-center gap-3 text-lg"><Label>{label}</Label>
			<Field ref={field} value={text} onChange={event => setText(event.target.value)} rows={long ? 5 : undefined} autoComplete="off" autoCorrect="off" spellCheck={false}
				className={cn(FIELD, !long && "text-center font-mono text-2xl tracking-widest")}
				// The lesson's own keys (send, next question) must not see these.
				onKeyDown={event => event.stopPropagation()} /></label>
		<Button type="submit">{done}</Button>
	</form>;
}

function Recall({ trial, finish }: { trial: RecallTrial; finish: (result: TrialResult) => void }) {
	const [order] = useState(() => recallOrder(trial));
	const [count, countdown] = useCountdown();
	const [word, setWord] = useState<string | null>(null);
	const [asking, setAsking] = useState(false);
	useScript(async signal => {
		await countdown(signal);
		for (const at of order) { setWord(trial.words[at]!.word); await wait(trial.seconds * 1000 * 0.85, signal); setWord(null); await wait(trial.seconds * 1000 * 0.15, signal); }
		setAsking(true);
	});
	const check = (text: string) => {
		const lines = text.split(/[\n,;]+/).map(plain).filter(Boolean), pieces = lines.flatMap(line => line.split(" ")), names = trial.words.map(({ word }) => plain(word));
		const said = new Set([...lines, ...pieces]), parts = new Set(names.flatMap(name => name.split(" ")));
		finish({ test: "recall", order, recalled: order.map(at => said.has(names[at]!)), extra: Math.min(200, new Set(pieces.filter(piece => piece.length > 2 && !parts.has(piece))).size) });
	};
	if (count) return <>{count}</>;
	return asking ? <Answer long label="What do you remember?" done="See the result" send={check} /> : <Big>{word ?? " "}</Big>;
}

// ─── results ─────────────────────────────────────────────────────────────────

function Result({ trial, result, again }: { trial: TrialSimulation; result: TrialResult; again: () => void }) {
	return <div className="grid w-full content-start gap-4">
		{result.test === "span" ? <SpanResult result={result} /> : result.test === "recall" ? <RecallResult trial={trial as RecallTrial} result={result} /> : <Times trial={trial} result={result} />}
		<div><Button type="button" size="sm" variant="outline" onClick={again}>Do it again</Button></div>
	</div>;
}
const Headline = ({ children }: { children: ReactNode }) => <p className="m-0 text-lg/snug">{children}</p>;
const Small = ({ children }: { children: ReactNode }) => <p className="m-0 max-w-prose text-muted-foreground">{children}</p>;

function Times({ trial, result }: { trial: TrialSimulation; result: Extract<TrialResult, { test: "stroop" | "choice" }> }) {
	const [box, width] = useWidth(600);
	const rows = timesByCondition(trial, result.answers), medians = rows.flatMap(({ median }) => median === null ? [] : [median]);
	const errors = rows.reduce((sum, row) => sum + row.errors, 0), stroop = trial.test === "stroop";
	const gap = stroop ? (rows[2]!.median ?? NaN) - (rows[1]!.median ?? NaN) : Math.max(...medians) - Math.min(...medians);
	const all = rows.flatMap(({ times }) => times).sort((a, b) => a - b);
	// One distraction of ten seconds shouldn't squash everything else.
	const low = Math.floor(Math.min(...all) * 0.9 / 100) * 100, high = Math.ceil(Math.min(all.at(-1)!, (all[Math.floor(all.length / 2)] ?? 0) * 3) * 1.05 / 100) * 100;
	const side = Math.min(150, width * 0.3), X = (ms: number) => side + (Math.min(ms, high) - low) / (high - low || 1) * (width - side - 76), line = 46;
	return <>
		<Headline>{!all.length ? <Label>No right answers this time, so there are no times to compare.</Label> : !(gap > 25) ? <Label>{stroop ? "This time the conflicting word barely slowed you down." : "No clear difference between the conditions this time."}</Label>
			: <><Label>{stroop ? "The conflicting word slowed each answer by" : "Largest difference between conditions:"}</Label> <b>{Math.round(gap)} ms</b></>}</Headline>
		{all.length > 0 && <div ref={box}><svg viewBox={`0 0 ${width} ${rows.length * line + 26}`} className="block h-auto w-full" role="img" aria-label={rows.map(({ condition, median }) => `${condition}: ${median === null ? "–" : `${Math.round(median)} ms`}`).join(", ")}>
			{axisTicks(low, high, 3).map(ms => <g key={ms}><line x1={X(ms)} x2={X(ms)} y1="2" y2={rows.length * line + 4} className="stroke-border" opacity="0.5" /><text x={X(ms)} y={rows.length * line + 20} textAnchor="middle" fontSize="11" className="fill-muted-foreground font-mono">{Math.round(ms)}</text></g>)}
			{rows.map(({ condition, times, median }, row) => { const y = row * line + line / 2; return <g key={condition}>
				{times.map((ms, index) => <circle key={index} cx={X(ms)} cy={y + (index % 3 - 1) * 7} r="4.5" style={{ fill: INKS[(row + 1) % INKS.length] }} opacity="0.6" />)}
				{median !== null && <><line x1={X(median)} x2={X(median)} y1={y - 16} y2={y + 16} className="stroke-foreground" strokeWidth="3" strokeLinecap="round" /><text x={width} y={y + 4} textAnchor="end" fontSize="12.5" className="fill-foreground font-mono">{Math.round(median)} ms</text></>}
			</g>; })}
			{rows.map(({ condition }, row) => <foreignObject key={condition} x="0" y={row * line} width={side - 8} height={line}><div className="flex h-full items-center text-left text-[13px]/tight">{stroop ? <Label>{condition}</Label> : condition}</div></foreignObject>)}
		</svg></div>}
		<Small><Label>Each dot is a right answer and the line is the middle one.</Label> <Label>{errors === 1 ? "1 mistake." : `${errors} mistakes.`}</Label> <Label>With so few rounds chance weighs a lot: do it again to see if it repeats.</Label></Small>
	</>;
}

function SpanResult({ result }: { result: Extract<TrialResult, { test: "span" }> }) {
	return <>
		<Headline><Label>Longest sequence you got right:</Label> <b>{longestSpan(result.tries)}</b></Headline>
		<div className="flex flex-wrap gap-1.5">{result.tries.map(({ length, ok }, index) => <div key={index} className={cn("grid size-11 place-items-center rounded-md border font-mono text-base", ok ? "border-success text-success" : "text-muted-foreground line-through")} title={ok ? "Right" : "Not this time"}>{length}</div>)}</div>
		<Small><Label>Each box is one try, with its length. Sleep, noise and attention change it from one time to the next.</Label></Small>
	</>;
}

function RecallResult({ trial, result: { order, recalled, extra } }: { trial: RecallTrial; result: Extract<TrialResult, { test: "recall" }> }) {
	const { start, middle, end } = byPosition(recalled), conditions = trialConditions(trial);
	return <>
		<Headline><Label>You remembered</Label> <b>{recalled.filter(Boolean).length}/{recalled.length}</b></Headline>
		<ol className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(4.6rem,1fr))] gap-1.5 p-0!">{order.map((at, index) => <li key={at} className={cn("m-0 grid min-h-14 content-center rounded-md border px-1 py-1.5 text-center text-[13px]/tight", recalled[index] ? "border-success!" : "text-muted-foreground")}>
			<span className="font-mono text-[11px] text-muted-foreground">{index + 1}</span><span className="break-words">{trial.words[at]!.word}</span><span className={cn("text-[11px]", recalled[index] ? "text-success" : "invisible")} aria-hidden={!recalled[index]}><Label>remembered</Label></span></li>)}</ol>
		<div className="flex flex-wrap gap-x-6 gap-y-1">{([["first words", start], ["middle", middle], ["last words", end]] as const).map(([label, { right, of }]) => <span key={label} className="text-muted-foreground"><Label>{label}</Label> <b className="ml-1 font-mono text-foreground">{right}/{of}</b></span>)}
			{conditions.length > 1 && conditions.map(condition => { const mine = order.flatMap((at, index) => trial.words[at]!.condition === condition ? [recalled[index]!] : []); return <span key={condition} className="text-muted-foreground">{condition} <b className="ml-1 font-mono text-foreground">{mine.filter(Boolean).length}/{mine.length}</b></span>; })}
			{extra > 0 && <span className="text-muted-foreground"><Label>not on the list</Label> <b className="ml-1 font-mono text-foreground">{extra}</b></span>}</div>
		<Small><Label>In the order they were shown. One list says little: another one may come out different.</Label></Small>
	</>;
}
