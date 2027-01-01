"use client";

import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CodeBlock } from "streamdown";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
	httpFrames, listFrames, parseSimulation, SimulationError, usesCalls,
	type Frames, type HttpFrame, type HttpSimulation, type ListFrame, type ListSimulation, type ListState, type Shown, type Simulation, type SimulationCode, type SimulationQueryResult, type SqlSimulation, type WebSimulation,
} from "@/src/core";
import { useSimulationLock, WritingSimulationContext } from "./lock";
import { Tree } from "./tree";
import { drawPage, pageSource, parsePage, webFrames, type WebFrame } from "./web-page";

/**
 * A `sim` fence (src/core/simulation.ts): the code, the scene it acts on and
 * what it produces, one step at a time. All states are computed up front; if
 * any step is impossible the learner gets the plain code, never a partial or
 * wrong picture.
 */

interface SqlFrame { marks: Record<string, number[]>; result: SimulationQueryResult | null }
type Play =
	| { kind: "web"; simulation: WebSimulation; page: Document | null; frames: Frames<WebFrame> }
	| { kind: "algo"; simulation: ListSimulation; frames: Frames<ListFrame> }
	| { kind: "http"; simulation: HttpSimulation; frames: Frames<HttpFrame> }
	| { kind: "sql"; simulation: SqlSimulation; frames: Frames<SqlFrame> };

const EMPTY_WEB: WebFrame = { hits: [], found: null, styles: [], columns: [], unseen: null, vars: [], output: [] };

function sqlFrames(simulation: SqlSimulation, results: SimulationQueryResult[] | null): Frames<SqlFrame> {
	const initial: SqlFrame = { marks: {}, result: null };
	if (!results) return { initial, steps: [] };
	let next = 0, result: SqlFrame["result"] = null;
	return { initial, steps: simulation.steps.map(step => {
		const marks: SqlFrame["marks"] = {};
		for (const action of step.actions) {
			const answer = results[next++]!;
			if (action.type === "mark") marks[action.table] = answer.rows.map(([rowid]) => Number(rowid) - 1);
			else result = answer;
		}
		return { marks, result };
	}) };
}

const answers = new Map<string, Promise<SimulationQueryResult[]>>();
function askDatabase(source: string, meta: string): Promise<SimulationQueryResult[]> {
	const key = `${meta}\n${source}`;
	let answer = answers.get(key);
	if (!answer) {
		answer = fetch("/api/simulations/sql", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, meta }) })
			.then(async response => {
				const body = await response.json() as { results?: SimulationQueryResult[]; error?: string };
				if (!response.ok || !body.results) throw new SimulationError(body.error ?? "The query could not run");
				return body.results;
			});
		answers.set(key, answer);
		answer.catch(() => answers.delete(key));
	}
	return answer;
}

type Loaded<Value> = { value: Value } | { error: string } | null;

export function CodeSimulation({ source, meta, incomplete: unfinished, corner, markdown }: {
	source: string; meta: string; incomplete: boolean;
	/** The copy control. Hidden while locked: the source holds the answer. */
	corner?: ReactNode;
	markdown?: string;
}) {
	const root = useRef<HTMLDivElement>(null);
	const locked = useSimulationLock(root);
	const writing = useContext(WritingSimulationContext);
	const incomplete = unfinished || (writing !== null && writing.trim() === source.trim());
	const parsed = useMemo(() => incomplete ? null : parseSimulation(source, meta), [source, meta, incomplete]);
	const simulation = parsed?.ok ? parsed.simulation : null;

	const [page, setPage] = useState<{ for: Simulation; page: Document } | null>(null);
	useLayoutEffect(() => { if (simulation?.kind === "web") setPage({ for: simulation, page: parsePage(simulation.html) }); }, [simulation]);

	const [results, setResults] = useState<Loaded<SimulationQueryResult[]>>(null);
	const runsQueries = simulation?.kind === "sql" && locked === false;
	useEffect(() => {
		if (!runsQueries || !root.current) return;
		let current = true;
		const ask = () => { askDatabase(source, meta).then(value => { if (current) setResults({ value }); }, error => { if (current) setResults({ error: String(error?.message ?? error) }); }); };
		// A long lesson runs only the queries the learner gets to.
		const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); ask(); } }, { rootMargin: "400px 0px" });
		observer.observe(root.current);
		return () => { current = false; observer.disconnect(); };
	}, [runsQueries, source, meta]);

	const play = useMemo((): { play: Play } | { error: string } | null => {
		if (!parsed) return null;
		if (!parsed.ok) return { error: parsed.error };
		const { simulation } = parsed;
		try {
			switch (simulation.kind) {
				case "algo": return { play: { kind: "algo", simulation, frames: listFrames(simulation) } };
				case "http": return { play: { kind: "http", simulation, frames: httpFrames(simulation) } };
				case "sql": return results && "error" in results ? results : { play: { kind: "sql", simulation, frames: sqlFrames(simulation, results?.value ?? null) } };
				case "web": {
					const ready = page?.for === simulation ? page.page : null;
					return { play: { kind: "web", simulation, page: ready, frames: ready ? webFrames(ready, simulation) : { initial: EMPTY_WEB, steps: [] } } };
				}
			}
		} catch (error) {
			if (error instanceof SimulationError) return { error: error.message };
			throw error;
		}
	}, [parsed, page, results]);

	return <div ref={root} className="my-4 min-w-0" data-testid="code-simulation" data-selection-markdown={locked === false ? markdown : undefined}>
		{!play ? <div className="flex justify-center p-4" aria-busy="true">
			<span className="inline-block size-4 animate-spin rounded-full border border-current border-b-2 text-muted-foreground" />
		</div>
			: "error" in play ? <Unavailable reason={play.error} code={parsed?.ok ? parsed.simulation.code : parsed?.code} />
				: <Player key={source} id={source} play={play.play} simulation={simulation!} locked={locked} corner={corner} />}
	</div>;
}

/** Interface text inside lesson content; interface translations look for it. */
function Label({ children, className }: { children: ReactNode; className?: string }) {
	return <span data-lh-interface="" className={className}>{children}</span>;
}

function Unavailable({ reason, code }: { reason: string; code?: SimulationCode }) {
	return <div data-simulation-error={reason}>
		{code && <CodeBlock code={code.lines.join("\n")} language={code.language} />}
		<p className="mt-1 text-sm text-muted-foreground"><Label>This simulation could not be shown.</Label></p>
	</div>;
}

/** The step each simulation was left at, kept for this window. */
const PLACE = "lh-simulation:";
const placeOf = (source: string) => {
	let hash = 5381;
	for (let i = 0; i < source.length; i++) hash = (hash * 33 ^ source.charCodeAt(i)) >>> 0;
	return `${PLACE}${hash.toString(36)}-${source.length}`;
};
function savedPlace(source: string): number {
	try { return Number(sessionStorage.getItem(placeOf(source))) || 0; } catch { return 0; }
}

function Player({ id, play, simulation, locked, corner }: { id: string; play: Play; simulation: Simulation; locked: ReturnType<typeof useSimulationLock>; corner?: ReactNode }) {
	const [saved, setAt] = useState(0);
	const total = simulation.steps.length;
	const ready = play.frames.steps.length === total;
	const open = locked === false;
	useEffect(() => { if (open) setAt(Math.min(savedPlace(id), total)); }, [open, id, total]);
	// A locked or unfinished simulation is always at its scene.
	const at = open && ready ? saved : 0;
	const step = at > 0 ? simulation.steps[at - 1]! : null;
	const outputs = open && hasOutput(simulation) ? [play.frames.initial, ...play.frames.steps].map((_, index) => <Output key={index} play={play} at={index} />) : null;
	const go = (to: number) => {
		if (!open || !ready || to < 0 || to > total) return;
		setAt(to);
		try { sessionStorage.setItem(placeOf(id), String(to)); } catch { /* private window: the step just isn't kept */ }
	};
	// After a click the focus rests on the player, not the button: the arrows
	// step on, and Enter still submits an open question (focus-hygiene.ts).
	const player = useRef<HTMLDivElement>(null);
	const rest = (event: { detail: number }) => { if (event.detail > 0) player.current?.focus({ preventScroll: true }); };
	const onKeyDown = (event: KeyboardEvent) => {
		const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
		if (!move || !open || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		event.preventDefault();
		event.stopPropagation();
		go(at + move);
	};
	/** The next step that runs this line, starting over after the last one. */
	const jump = (line: number) => {
		const runs = simulation.steps.flatMap((candidate, index) => candidate.from <= line && line <= candidate.to ? [index + 1] : []);
		const to = runs.find(index => index > at) ?? runs[0];
		if (to) go(to);
	};
	// A line or two beside a tall scene leaves a hole: there the code goes on top.
	const beside = simulation.code.lines.length > 3;
	const web = play.kind === "web" ? frameAt(play.frames, at) : null;

	return <div ref={player} tabIndex={-1} onKeyDown={onKeyDown} className="group/md @container overflow-hidden rounded-xl border bg-card text-sm font-normal text-card-foreground">
		<div className={cn("grid", beside && "@xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]")}>
			<div className="relative min-w-0 py-3" onClick={rest}>
				{open && corner && <div className="absolute top-1.5 right-1.5 z-10">{corner}</div>}
				<Code code={simulation.code} from={step?.from ?? 0} to={step?.to ?? 0} onLine={open && ready ? jump : undefined} steps={simulation.steps} />
			</div>
			<div onClick={rest} className={cn("min-w-0 border-t bg-background", beside && "@xl:border-t-0 @xl:border-l")}><Stage play={play} at={at} locked={locked} /></div>
		</div>
		{outputs && <div className="border-t px-4 py-3"><Stack at={at}>{outputs}</Stack></div>}
		{locked && <p className="border-t px-4 py-3 text-muted-foreground"><Label>{locked === "problem" ? "The run unlocks when the problem ends." : "The run unlocks after your answer."}</Label></p>}
		{open && <div className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-2.5">
			<div className="min-w-0 flex-[1_1_14rem] text-base/snug" aria-live="polite">
				{step ? <>
					{step.caption && <Caption text={step.caption} />}
					{web?.found != null && <Label className="ml-2 whitespace-nowrap text-sm text-muted-foreground">{`${web.found} found`}</Label>}
					{web?.unseen && <span className="block text-sm text-warning"><Label>Not in the code shown:</Label> <code>{web.unseen}</code></span>}
				</> : <Label className="text-muted-foreground">{ready ? "Before the code runs." : "Running the query…"}</Label>}
			</div>
			<span className="font-mono text-xs text-muted-foreground tabular-nums">{at}/{total}</span>
			{/* Kept focusable at the ends, so a keyboard learner doesn't lose the spot. */}
			{([["Back", at - 1], ["Next", at + 1]] as const).map(([label, to]) => {
				const off = !ready || to < 0 || to > total;
				return <Button key={label} type="button" size="sm" variant="outline" aria-disabled={off} className={cn(off && "opacity-40")}
					onClick={event => { rest(event); go(to); }}>{label}</Button>;
			})}
		</div>}
	</div>;
}

const frameAt = <Frame,>(frames: Frames<Frame>, at: number): Frame => at > 0 ? frames.steps[at - 1] ?? frames.initial : frames.initial;

/** All states share one cell, so the controls don't move between steps. */
function Stack({ at, children }: { at: number; children: ReactNode[] }) {
	return <div className="grid">{children.map((child, index) =>
		<div key={index} className={cn("min-w-0 [grid-area:1/1]", index !== at && "invisible")} aria-hidden={index !== at || undefined}>{child}</div>)}</div>;
}

function Caption({ text }: { text: string }) {
	return <span>{text.split(/(`[^`]+`)/).map((part, index) => /^`.+`$/.test(part) ? <code key={index} className="font-mono text-[0.9em]">{part.slice(1, -1)}</code> : <Fragment key={index}>{part}</Fragment>)}</span>;
}

function Code({ code, from, to, steps, onLine }: { code: SimulationCode; from: number; to: number; steps: readonly { from: number; to: number }[]; onLine?: (line: number) => void }) {
	return <pre className="m-0 font-mono text-[12.5px]/[1.7]"><code>
		{code.lines.map((line, index) => {
			const on = index + 1 >= from && index + 1 <= to;
			const runs = onLine && steps.some(step => step.from <= index + 1 && index + 1 <= step.to);
			const indent = /^\s*/.exec(line)![0].replace(/\t/g, "    ").length;
			// Long lines wrap under their own indentation.
			return <span key={index} aria-current={on ? "step" : undefined} onClick={runs ? () => onLine(index + 1) : undefined}
				className={cn("block pr-4 break-words whitespace-pre-wrap", on ? "bg-warning/15 text-foreground" : "text-muted-foreground", runs && "cursor-pointer hover:bg-accent", runs && on && "hover:bg-warning/20")}
				style={{ paddingLeft: `calc(1rem + ${indent + 2}ch)`, textIndent: "-2ch" }}>{line.trim() || " "}</span>;
		})}
	</code></pre>;
}

const EYEBROW = "font-mono text-xs text-muted-foreground";
const HIT = "outline-2 outline-warning";

/** Later states only exist in the page once the run is unlocked. */
const states = <Frame,>(frames: Frames<Frame>, locked: ReturnType<typeof useSimulationLock>): Frame[] => locked === false ? [frames.initial, ...frames.steps] : [frames.initial];

function Stage({ play, at, locked }: { play: Play; at: number; locked: ReturnType<typeof useSimulationLock> }) {
	switch (play.kind) {
		case "web": return <WebStage key={String(locked)} page={play.page} url={play.simulation.url} frame={frameAt(play.frames, at)} locked={locked} />;
		case "algo": {
			const { lists, calls } = frameAt(play.frames, at);
			return <div className="space-y-4 p-4">
				{lists.map(list => list.children ? <figure key={list.name} className="m-0"><figcaption className={EYEBROW}>{list.name}</figcaption><Tree tree={list} /></figure> : <List key={list.name} list={list} />)}
				{usesCalls(play.simulation) && <div>
					<div className={cn(EYEBROW, "mb-2")}><Label>calls</Label></div>
					{/* The running call is on top, like the real stack. */}
					<Stack at={at}>{states(play.frames, locked).map((frame, index) => <div role="list" key={index} className="flex flex-col-reverse gap-1.5">
						{!frame.calls.length && <div className="text-muted-foreground"><Label>empty</Label></div>}
						{frame.calls.map((call, depth) => {
							const top = depth === frame.calls.length - 1;
							return <div role="listitem" key={depth} className={cn("flex flex-wrap items-baseline justify-between gap-x-3 rounded-md border bg-card px-3 py-1.5 font-mono text-[12.5px]", top ? HIT : "text-muted-foreground")}>
								<span className="min-w-0 break-words">{call.text}</span>
								{call.returned !== undefined ? <span className="text-success">→ {call.returned || <Label>ends</Label>}</span> : !top && <span className="text-xs"><Label>waiting</Label></span>}
							</div>;
						})}
					</div>)}</Stack>
				</div>}
			</div>;
		}
		case "http": return <div className="p-4">
			<div className={cn(EYEBROW, "mb-1.5")}><Label>server routes</Label></div>
			<div role="list" className="mb-4 space-y-1">{play.simulation.routes.map((route, index) =>
				<div role="listitem" key={index} className={cn("rounded-sm font-mono text-xs/relaxed break-words", frameAt(play.frames, at).route === index && "bg-warning/15")}>
					<span className="font-semibold">{route.method}</span> {route.path} <span className="text-muted-foreground">→ {route.status} {route.body}</span>
				</div>)}</div>
			<div className={cn(EYEBROW, "mb-3 flex justify-between")}><Label>client</Label><Label>server</Label></div>
			<Stack at={at}>{states(play.frames, locked).map((frame, index) => <div role="list" key={index} className="space-y-2.5">{frame.messages.map((message, position) =>
				<div role="listitem" key={position} className={cn("w-[85%] rounded-md border bg-card px-3 py-2 font-mono text-xs/relaxed break-words", message.from === "server" && "ml-auto", position >= frame.messages.length - frame.fresh && HIT)}>
					{message.from === "client" ? <><span className="font-semibold">{message.method}</span> {message.path}</>
						: <span className={cn("font-semibold", message.status < 300 ? "text-success" : message.status >= 400 && "text-error")}>{message.status}</span>}
					{message.body && <span className="block">{message.body}</span>}
				</div>)}</div>)}</Stack>
		</div>;
		case "sql": {
			const { marks } = frameAt(play.frames, at);
			return <div className="space-y-4 p-4">{play.simulation.tables.map(table => <div key={table.name}>
				<div className={cn(EYEBROW, "mb-1")}>{table.name}</div>
				<Grid columns={table.columns} rows={table.rows} marked={index => !!marks[table.name]?.includes(index)} />
			</div>)}</div>;
		}
	}
}

function List({ list }: { list: ListState }) {
	return <div>
		<div className={EYEBROW}>{list.name}{list.kind !== "list" && list.kind !== "dict" && <> · <Label>{list.kind}</Label></>}</div>
		{!list.items.length && <div className="mt-2 flex h-11 items-center text-muted-foreground"><Label>empty</Label></div>}
		<div role="list" className="mt-2 flex flex-wrap gap-x-1.5 gap-y-2">{list.items.map((item, index) => {
			const mark = list.marks[index];
			const end = list.kind === "stack" ? index === list.items.length - 1 && "top" : list.kind === "queue" && index === 0 && "front";
			return <div role="listitem" key={index} className="min-w-11 text-center font-mono">
				<div className={cn("grid h-11 place-items-center rounded-md border bg-card px-2 text-base tabular-nums", list.done.includes(index) && "border-success text-success", mark !== undefined && HIT)}>{item}</div>
				<div className={cn("mt-1 text-xs", mark || (list.keys && mark !== undefined) ? "text-warning" : "text-muted-foreground")}>
					{list.keys ? [list.keys[index], mark].filter(Boolean).join(" · ") : mark || (end ? <Label>{end}</Label> : list.kind === "list" ? index : " ")}</div>
			</div>;
		})}</div>
	</div>;
}

function WebStage({ page, url, frame, locked }: { page: Document | null; url: string; frame: WebFrame; locked: ReturnType<typeof useSimulationLock> }) {
	const host = useRef<HTMLDivElement>(null);
	// An exercise is worked out from the classes and tags, so it opens on them.
	const [source, setSource] = useState(!!locked);
	const lines = useMemo(() => page ? pageSource(page) : [], [page]);
	useLayoutEffect(() => {
		if (!page || source || !host.current) return;
		// Clonable: the question card measures itself on a copy of this content.
		drawPage(host.current.shadowRoot ?? host.current.attachShadow({ mode: "open", clonable: true }), page, frame);
	}, [page, frame, source]);
	return <>
		<div className="flex min-h-10 items-center gap-2 border-b bg-card py-1 pr-2 pl-4">
			<div className={cn(EYEBROW, "min-w-0 flex-1 truncate")}>{url}</div>
			{/* An option is itself a button, so it can't hold these. */}
			{locked !== "option" && <div className="flex gap-1">{([["Page", false], ["HTML", true]] as const).map(([label, value]) =>
				<Button key={label} type="button" size="xs" variant="ghost" aria-pressed={source === value} className={source === value ? "bg-accent" : "text-muted-foreground"}
					onClick={() => setSource(value)}>{label}</Button>)}</div>}
		</div>
		{source ? <pre data-testid="simulation-source" className="m-0 py-3 font-mono text-[12.5px]/[1.7]"><code>{lines.map((line, index) =>
			<span key={index} className={cn("block pr-4 break-words whitespace-pre-wrap", line.elements.some(element => frame.hits.includes(element)) && "bg-warning/15")}
				style={{ paddingLeft: `calc(1rem + ${line.depth * 2 + 2}ch)`, textIndent: "-2ch" }}>{line.text}</span>)}</code></pre>
			: <div ref={host} data-testid="simulation-page" className="pointer-events-none isolate overflow-hidden [contain:layout_paint]" />}
	</>;
}

const hasOutput = (simulation: Simulation) => simulation.kind === "sql" || (simulation.kind === "algo" && simulation.vars.length > 0)
	|| (simulation.steps as { actions: { type: string }[] }[]).some(step => step.actions.some(({ type }) => type === "extract" || type === "var" || type === "print"));

function Output({ play, at }: { play: Play; at: number }) {
	const nothing = <Label className="text-muted-foreground">No result yet.</Label>;
	if (play.kind === "sql") {
		const { result } = frameAt(play.frames, at);
		if (!result) return nothing;
		const hidden = result.rows.length - SHOWN_ROWS;
		return <>
			<Grid columns={result.columns} rows={result.rows.slice(0, SHOWN_ROWS)} />
			{!result.rows.length && <p className="pt-2 text-muted-foreground"><Label>No rows.</Label></p>}
			{hidden > 0 && <p className="pt-2 text-muted-foreground"><Label>{`${hidden}${result.more ? "+" : ""} more rows`}</Label></p>}
		</>;
	}
	const frames: Frames<Shown> = play.frames;
	const frame = frameAt(frames, at), before = at > 0 ? frameAt(frames, at - 1) : frame;
	const columns = play.kind === "web" ? frameAt(play.frames, at).columns : [];
	const earlier = play.kind === "web" && at > 0 ? frameAt(play.frames, at - 1).columns : columns;
	if (!columns.length && !frame.vars.length && !frame.output.length) return nothing;
	return <div className="space-y-3">
		{columns.length > 0 && <Grid columns={columns.map(({ name }) => name)} fresh={columns.map(column => !earlier.includes(column))}
			rows={Array.from({ length: Math.max(1, ...columns.map(({ values }) => values.length)) }, (_, row) => columns.map(({ values }) => row < values.length ? values[row] ?? MISSING : ""))} />}
		<Variables frame={frame} before={before} />
	</div>;
}

function Variables({ frame: { vars, output }, before }: { frame: Shown; before: Shown }) {
	if (!vars.length && !output.length) return null;
	const changed = (name: string, value: string) => !before.vars.some(([known, old]) => known === name && old === value);
	return <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 font-mono text-[12.5px]/relaxed">
		{vars.map(([name, value]) => <Fragment key={name}><dt className="text-muted-foreground">{name}</dt>
			<dd className={cn("m-0 w-fit break-words", changed(name, value) && "bg-warning/15")}>{value}</dd></Fragment>)}
		{output.length > 0 && <><dt className="text-muted-foreground"><Label>output</Label></dt>
			<dd className="m-0 break-words whitespace-pre-wrap">{output.map((line, index) => <div key={index} className={cn("w-fit", index >= before.output.length && "bg-warning/15")}>{line}</div>)}</dd></>}
	</dl>;
}

const SHOWN_ROWS = 20;
/** An element the selector didn't find. In the real code, reading it fails. */
const MISSING = Symbol("missing");

function cellText(value: unknown): ReactNode {
	if (value === MISSING) return <span className="text-error"><Label>not found</Label></span>;
	if (value === null) return <span className="text-muted-foreground">NULL</span>;
	if (typeof value !== "object") return String(value);
	const bounded = value as { integer?: string; real?: string; textPrefix?: string; hexPrefix?: string };
	return bounded.integer ?? bounded.real ?? `${bounded.textPrefix ?? bounded.hexPrefix ?? ""}…`;
}

function Grid({ columns, rows, marked, fresh }: { columns: string[]; rows: unknown[][]; marked?: (row: number) => boolean; fresh?: boolean[] }) {
	return <div className="overflow-x-auto"><table className="w-full border-collapse text-left">
		<thead><tr>{columns.map((name, index) => <th key={index} className="border-b px-2 py-1 font-mono text-xs font-normal text-muted-foreground first:pl-1">{name}</th>)}</tr></thead>
		<tbody>{rows.map((row, index) => <tr key={index} className={cn(marked?.(index) && "bg-warning/15")}>{row.map((value, column) =>
			<td key={column} className={cn("h-7 border-b border-border/50 px-2 py-1 first:pl-1", fresh?.[column] && "bg-warning/15")}>{cellText(value)}</td>)}</tr>)}</tbody>
	</table></div>;
}
