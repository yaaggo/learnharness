"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { drawingGap, drawnLine, axisTicks, fitScale, runGraph, startingControls, type GraphSimulation, type LearnerWork } from "@/src/core";
import type { SaveWork } from "./learner-work";
import type { useSimulationLock } from "./lock";
import { Caption, INKS, Label, shown, useWidth } from "./parts";

/**
 * Curves calculated from the tutor's rules (src/core/simulation-graph.ts). In
 * an exercise only the known part is in the page, and the learner can draw how
 * they expect it to go on.
 */

const MARGIN = { left: 46, right: 14, top: 12, bottom: 40 };
/** A fixed scattering, so the same person keeps the same place. */
const PLACES = Array.from({ length: 100 }, (_, i) => i).sort((a, b) => a * 37 % 101 - b * 37 % 101);

interface Props { id: string; graph: GraphSimulation; locked: Exclude<ReturnType<typeof useSimulationLock>, null>; work: LearnerWork | null; save: SaveWork; corner?: ReactNode }

export function Graph({ graph, locked, work, save, corner }: Props) {
	const open = locked === false;
	const [at, setAt] = useState(0);
	const [moved, setMoved] = useState<Record<string, number>>({});
	const [ghost, setGhost] = useState<Record<string, number> | null>(null);
	const [cursor, setCursor] = useState<number | null>(null);
	const step = graph.steps[at]!;
	const planned = useMemo(() => Object.assign({}, startingControls(graph), ...graph.steps.slice(0, at + 1).map(({ set }) => set)) as Record<string, number>, [graph, at]);
	const controls = useMemo(() => ({ ...planned, ...moved }), [planned, moved]);
	const run = useMemo(() => runGraph(graph, controls), [graph, controls]);
	const before = useMemo(() => ghost && open ? runGraph(graph, ghost) : null, [graph, ghost, open]);
	const scale = useMemo(() => {
		if (graph.y) return graph.y;
		const first = startingControls(graph), runs = [first, ...graph.controls.flatMap(({ name, from, to }) => [{ ...first, [name]: from }, { ...first, [name]: to }])].map(set => runGraph(graph, set).points);
		return fitScale(runs.flatMap(points => points.flatMap(point => graph.lines.map(({ name }) => point[name]!))));
	}, [graph]);

	const until = open ? step.to : graph.known ?? graph.x.from;
	const whole = open && until >= graph.x.to;
	const visible = graph.lines.filter(({ name }) => !open || !step.lines || step.lines.includes(name));
	const points = run.points.filter(point => point.x! <= until + 1e-9);
	const here = run.points.reduce((best, point) => Math.abs(point.x! - (cursor ?? until)) < Math.abs(best.x! - (cursor ?? until)) ? point : best, points[0]!);
	const reading = open && here.x! <= until ? here : points.at(-1)!;

	const target = useMemo(() => drawnLine(graph), [graph]);
	const draws = locked !== "option" && target.real.length > 1 && (!open || !!work?.drawing);
	const [drawing, setDrawing] = useState<Map<number, number>>(new Map());
	useEffect(() => { if (work?.drawing) setDrawing(new Map(work.drawing)); }, [work]);
	const compared = whole && at === graph.steps.length - 1 && !Object.keys(moved).length && drawing.size > 1;
	const gap = compared ? drawingGap(graph, [...drawing]) : null;

	const go = (to: number) => {
		if (to < 0 || to >= graph.steps.length) return;
		// A step that changes a control leaves the earlier curve to compare with.
		setGhost(to > at && Object.keys(graph.steps[to]!.set).length && graph.steps[to]!.to >= graph.x.to ? controls : null);
		setAt(to); setMoved({}); setCursor(null);
	};
	// What is left of a curve that has all but died out is not worth its decimals.
	const near = (value: number) => value !== 0 && Math.abs(value) < (scale.to - scale.from) / 1000 ? "≈ 0" : shown(value);
	const shownEvents = graph.events.length > 0;
	return <div className="group/md @container overflow-hidden rounded-xl border bg-card text-sm font-normal text-card-foreground">
		<div className={cn("grid", graph.people.length > 0 && open && "@xl:grid-cols-[minmax(0,1fr)_11rem]")}>
			<div className="relative min-w-0 bg-background px-3 pt-3 pb-1">
				{open && corner && <div className="absolute top-1.5 right-1.5 z-10">{corner}</div>}
				<div className="mb-1 flex flex-wrap gap-x-4 gap-y-0.5 pr-8 pl-1 text-xs">
					{visible.length === 1 && !shownEvents ? <span className="font-mono">{graph.y?.label || graph.yLabel || visible[0]!.label}</span> : <>
						{(graph.y?.label || graph.yLabel) && <span className="font-mono text-muted-foreground">{graph.y?.label || graph.yLabel}</span>}
						{visible.map(({ name, label }) => <Key key={name} color={ink(graph, name)} label={label} />)}
						{graph.events.map(({ name, label }, index) => <Key key={name} color={INKS[index + 1]!} label={label} shape={index} />)}
					</>}
				</div>
				<Plot graph={graph} points={points} all={run.points} before={before && whole ? before.points : null} lines={visible} scale={scale} until={until} crosses={open ? run.crosses.filter(({ x }) => x <= until) : []}
					reading={open ? reading : null} onCursor={open ? setCursor : undefined} revealKey={`${at}${open}`}
					drawing={draws && (!open || compared) ? drawing : null} target={compared ? target : null} from={target.from}
					onDraw={!open && draws ? next => { setDrawing(next); } : undefined} onDrawn={next => { if (next.size > 1) void save({ drawing: [...next] }); }} />
			</div>
			{graph.people.length > 0 && open && <People graph={graph} point={reading} points={run.points} />}
		</div>
		{open && <div className="flex flex-wrap gap-x-6 gap-y-1 border-t px-4 py-2" aria-live="off">
			<span className="text-muted-foreground">{graph.x.label} <b className="ml-1 font-mono font-semibold text-foreground">{shown(reading.x!)}</b></span>
			{visible.map(({ name, label }) => <span key={name} className="text-muted-foreground">{label} <b className="ml-1 font-mono font-semibold text-foreground">{near(reading[name]!)}</b></span>)}
			{whole && graph.facts.map(({ label, value }) => <span key={label} className="text-muted-foreground">{label} <b className="ml-1 font-mono font-semibold text-foreground">{shown(value(run.points[0]!, run.points))}</b></span>)}
			{gap !== null && <span className="text-muted-foreground"><Label>average gap to your drawing</Label> <b className="ml-1 font-mono font-semibold text-foreground">{shown(gap, 2)}</b></span>}
		</div>}
		{open && graph.controls.length > 0 && <div className="border-t px-4 py-1.5">{graph.controls.map(({ name, label, from, to, step }) => <label key={name} className="grid grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-x-3 @md:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_3.5rem]">
			<span>{label}</span>
			<input type="range" min={from} max={to} step={step} value={controls[name]} className="order-last col-span-2 h-8 w-full accent-warning @md:order-none @md:col-span-1"
				onPointerDown={() => setGhost(controls)} onKeyDown={event => { if (event.key.startsWith("Arrow")) { event.stopPropagation(); if (!event.repeat) setGhost(controls); } }}
				onChange={event => { const value = Number(event.target.value); setMoved(now => ({ ...now, [name]: value })); }} />
			<output className="text-right font-mono text-xs tabular-nums">{shown(controls[name]!)}</output>
		</label>)}</div>}
		{open ? (graph.steps.length > 1 || step.caption) && <div className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-2.5">
			<div className="min-w-0 flex-[1_1_14rem] text-base/snug" aria-live="polite">{step.caption && <Caption text={step.caption} />}</div>
			{graph.steps.length > 1 && <>
				<span className="font-mono text-xs text-muted-foreground tabular-nums">{at + 1}/{graph.steps.length}</span>
				{([["Back", at - 1], ["Next", at + 1]] as const).map(([label, to]) => { const off = to < 0 || to >= graph.steps.length; return <Button key={label} type="button" size="sm" variant="outline" aria-disabled={off} className={cn(off && "opacity-40")} onClick={() => go(to)}>{label}</Button>; })}
			</>}
		</div>
			: <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t px-4 py-2 text-muted-foreground">
				<p className="m-0"><Label>{draws ? "Drag on the graph to draw how you think it goes on." : ""}</Label> <Label>{locked === "problem" ? "The rest appears when the problem ends." : "The rest appears after your answer."}</Label></p>
				{drawing.size > 1 && draws && <Button type="button" size="xs" variant="ghost" onClick={() => setDrawing(new Map())}>Clear drawing</Button>}
			</div>}
	</div>;
}

const ink = (graph: GraphSimulation, name: string) => INKS[graph.events.length ? [0, 3, 1, 2][graph.lines.findIndex(line => line.name === name)]! : graph.lines.findIndex(line => line.name === name)]!;

function Key({ color, label, shape }: { color: string; label: string; shape?: number }) {
	return <span className="inline-flex items-center gap-1.5"><svg width="14" height="10" aria-hidden="true">{shape === undefined ? <line x1="0" x2="14" y1="5" y2="5" stroke={color} strokeWidth="2.5" /> : <Mark x={7} y={5} shape={shape} color={color} />}</svg>{label}</span>;
}
/** Told apart by shape as well as colour. */
function Mark({ x, y, shape, color }: { x: number; y: number; shape: number; color: string }) {
	return shape === 0 ? <circle cx={x} cy={y} r="3.5" fill={color} /> : shape === 1 ? <rect x={x - 3.2} y={y - 3.2} width="6.4" height="6.4" rx="1" fill={color} /> : <path d={`M${x} ${y - 4.2}l4 7.4h-8z`} fill={color} />;
}

type Point = Record<string, number>;
function Plot({ graph, points, all, before, lines, scale, until, crosses, reading, onCursor, revealKey, drawing, target, from, onDraw, onDrawn }: {
	graph: GraphSimulation; points: Point[]; all: Point[]; before: Point[] | null; lines: { name: string; label: string }[]; scale: { from: number; to: number }; until: number;
	crosses: { x: number; y: number; label: string }[]; reading: Point | null; onCursor?: (x: number | null) => void; revealKey: string;
	drawing: Map<number, number> | null; target: ReturnType<typeof drawnLine> | null; from: number; onDraw?: (next: Map<number, number>) => void; onDrawn: (next: Map<number, number>) => void;
}) {
	const [box, width] = useWidth(640);
	const clip = useId();
	const height = Math.round(Math.min(330, Math.max(210, width * 0.47)));
	const X = (x: number) => MARGIN.left + (x - graph.x.from) / (graph.x.to - graph.x.from) * (width - MARGIN.left - MARGIN.right);
	const Y = (y: number) => height - MARGIN.bottom - (y - scale.from) / (scale.to - scale.from) * (height - MARGIN.top - MARGIN.bottom);
	const path = (values: readonly (readonly [number, number])[]) => {
		let line = "", on = false;
		for (const [x, y] of values) { if (!Number.isFinite(y)) { on = false; continue; } line += `${on ? "L" : "M"}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`; on = true; }
		return line;
	};
	const along = (set: Point[], name: string) => path(set.map(point => [point.x!, point[name]!]));

	// A new step draws itself from the left.
	const curves = useRef<SVGGElement>(null), last = useRef(revealKey);
	useEffect(() => {
		if (last.current === revealKey) return;
		last.current = revealKey;
		if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		curves.current?.animate?.([{ clipPath: "inset(-20px 100% -20px 0)" }, { clipPath: "inset(-20px 0 -20px 0)" }], { duration: 600, easing: "cubic-bezier(.3,0,.2,1)" });
	}, [revealKey]);

	const svg = useRef<SVGSVGElement>(null), pen = useRef<[number, number] | null>(null), sheet = useRef(new Map<number, number>());
	const spot = (event: PointerEvent): [number, number] => {
		const frame = svg.current!.getBoundingClientRect(), share = (event.clientX - frame.left) / frame.width * width, down = (event.clientY - frame.top) / frame.height * height;
		const inside = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
		return [inside(graph.x.from + (share - MARGIN.left) / (width - MARGIN.left - MARGIN.right) * (graph.x.to - graph.x.from), graph.x.from, graph.x.to), inside(scale.from + (height - MARGIN.bottom - down) / (height - MARGIN.top - MARGIN.bottom) * (scale.to - scale.from), scale.from, scale.to)];
	};
	const places = useMemo(() => all.map(point => point.x!).filter(x => x > from + 1e-9), [all, from]);
	const anchor = all.find(point => point.x === from)?.[graph.lines[0]!.name];
	const draw = (to: [number, number]) => {
		const start = pen.current ?? to, [low, high] = start[0] <= to[0] ? [start, to] : [to, start], reach = graph.x.by / 2;
		for (const x of places) if (x >= low[0] - reach && x <= high[0] + reach) sheet.current.set(x, high[0] === low[0] ? to[1] : low[1] + (high[1] - low[1]) * Math.min(1, Math.max(0, (x - low[0]) / (high[0] - low[0]))));
		// It continues the known part, wherever the pen came down.
		if (graph.known !== null && anchor !== undefined && Number.isFinite(anchor)) sheet.current.set(from, anchor);
		pen.current = to;
		onDraw?.(new Map([...sheet.current].sort((a, b) => a[0] - b[0])));
	};
	const [keyed, setKeyed] = useState<number | null>(null);
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const across = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0, up = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
		if (!across && !up) return;
		event.preventDefault(); event.stopPropagation();
		if (onDraw) {
			const index = Math.min(places.length - 1, Math.max(0, (keyed === null ? -1 : places.indexOf(keyed)) + across)), x = places[index === -1 ? 0 : index]!;
			const level = drawing?.get(x) ?? drawing?.get(places[index - 1] ?? from) ?? anchor ?? scale.from;
			setKeyed(x);
			sheet.current = new Map(drawing);
			pen.current = null;
			draw([x, Math.min(scale.to, Math.max(scale.from, level + up * (scale.to - scale.from) / 40))]);
		} else if (across && onCursor && reading) onCursor(Math.min(until, Math.max(graph.x.from, reading.x! + across * graph.x.by)));
	};
	const sketch = drawing ? [...drawing] as [number, number][] : [];
	return <div ref={box}>
		<svg ref={svg} data-testid="graph-plot" viewBox={`0 0 ${width} ${height}`} className={cn("block h-auto w-full rounded-sm focus-visible:ring-2 focus-visible:ring-ring/50", onDraw && "cursor-crosshair touch-none")} tabIndex={0} role="img"
			aria-label={`${lines.map(({ label }) => label).join(", ")} / ${graph.x.label}`} onKeyDown={onKeyDown} onBlur={() => { if (keyed !== null && onDraw) { setKeyed(null); onDrawn(new Map(sheet.current)); } }}
			onPointerDown={event => { if (!onDraw) return; event.preventDefault(); svg.current!.setPointerCapture?.(event.pointerId); sheet.current = new Map(drawing); pen.current = null; draw(spot(event)); }}
			onPointerMove={event => { if (onDraw) { if (pen.current) draw(spot(event)); } else onCursor?.(spot(event)[0]); }}
			onPointerUp={() => { if (onDraw && pen.current) { pen.current = null; onDrawn(new Map(sheet.current)); } }} onPointerLeave={() => { if (!onDraw) onCursor?.(null); }}>
			<defs><clipPath id={clip}><rect x={MARGIN.left} y={MARGIN.top - 4} width={width - MARGIN.left - MARGIN.right + 4} height={height - MARGIN.top - MARGIN.bottom + 5} /></clipPath></defs>
			{graph.bands.map((band, index) => <g key={index}><rect x={X(band.from)} y={MARGIN.top} width={X(band.to) - X(band.from)} height={height - MARGIN.top - MARGIN.bottom} style={{ fill: INKS[1], opacity: 0.08 }} />
				<text x={X(band.from) + 8} y={MARGIN.top + 15} className="fill-muted-foreground" fontSize="12">{band.label}</text></g>)}
			{axisTicks(scale.from, scale.to, 4).map(value => <g key={value}><line x1={MARGIN.left} x2={width - MARGIN.right} y1={Y(value)} y2={Y(value)} className="stroke-border" opacity={value === 0 ? 0.9 : 0.4} /><text x={MARGIN.left - 7} y={Y(value) + 4} textAnchor="end" className="fill-muted-foreground font-mono" fontSize="11">{shown(value)}</text></g>)}
			{axisTicks(graph.x.from, graph.x.to, width < 420 ? 4 : 6).map(value => <text key={value} x={X(value)} y={height - MARGIN.bottom + 16} textAnchor="middle" className="fill-muted-foreground font-mono" fontSize="11">{shown(value)}</text>)}
			<text x={width - MARGIN.right} y={height - 6} textAnchor="end" className="fill-foreground font-mono" fontSize="12">{graph.x.label}</text>
			<g clipPath={`url(#${clip})`}>
				{before && lines.map(({ name }) => <path key={name} d={along(before, name)} fill="none" className="stroke-muted-foreground" strokeWidth="2" strokeDasharray="4 5" opacity="0.7" />)}
				{target && sketch.length > 1 && <path d={`${path(sketch)}${path(target.real.filter(([x]) => x >= sketch[0]![0] && x <= sketch.at(-1)![0]).reverse()).replace("M", "L")}Z`} className="fill-muted-foreground" opacity="0.18" />}
				<g ref={curves}>
					{lines.length === 1 && points.length > 1 && <path d={`${along(points, lines[0]!.name)}L${X(points.at(-1)!.x!)} ${Y(Math.max(scale.from, 0))}L${X(points[0]!.x!)} ${Y(Math.max(scale.from, 0))}Z`} style={{ fill: ink(graph, lines[0]!.name), opacity: 0.1 }} />}
					{lines.map(({ name }) => <path key={name} data-line={name} d={along(points, name)} fill="none" style={{ stroke: ink(graph, name) }} strokeWidth="2.5" strokeLinejoin="round" />)}
				</g>
				{sketch.length > 1 && <path data-testid="graph-drawing" d={path(sketch)} fill="none" className="stroke-foreground" strokeWidth="2.5" strokeDasharray="6 5" strokeLinejoin="round" />}
			</g>
			{all.length <= 61 && graph.events.map(({ name }, row) => <g key={name}>{all.map(point => point[name] ? <Mark key={point.x} x={X(point.x!)} y={height - MARGIN.bottom - 7 - row * 11} shape={row} color={INKS[row + 1]!} /> : null)}</g>)}
			{crosses.map(({ x, y, label }, index) => <g key={index}><circle cx={X(x)} cy={Y(y)} r="6" className="fill-foreground stroke-background" strokeWidth="2" /><text x={Math.min(width - 60, Math.max(MARGIN.left + 50, X(x)))} y={Y(y) > 60 ? Y(y) - 22 : Y(y) + 32} textAnchor="middle" className="fill-foreground stroke-background" strokeWidth="4" paintOrder="stroke" fontSize="13">{[label, `${shown(x)} / ${shown(y)}`].filter(Boolean).join(" · ")}</text></g>)}
			{reading && <g pointerEvents="none"><line x1={X(reading.x!)} x2={X(reading.x!)} y1={MARGIN.top} y2={height - MARGIN.bottom} className="stroke-muted-foreground" strokeDasharray="2 3" />
				{lines.map(({ name }) => Number.isFinite(reading[name]) && reading[name]! >= scale.from && reading[name]! <= scale.to && <circle key={name} cx={X(reading.x!)} cy={Y(reading[name]!)} r="5" style={{ fill: ink(graph, name) }} className="stroke-background" strokeWidth="2" />)}</g>}
			{keyed !== null && drawing?.has(keyed) && <circle cx={X(keyed)} cy={Y(drawing.get(keyed)!)} r="5" className="fill-foreground" />}
		</svg>
	</div>;
}

/** A hundred people at the chosen moment, one colour for each group. */
function People({ graph, point, points }: { graph: GraphSimulation; point: Point; points: Point[] }) {
	const groups = graph.people.map(({ label, value }, index) => {
		const line = graph.lines.findIndex(candidate => candidate.label === label);
		return { label, color: line >= 0 ? ink(graph, graph.lines[line]!.name) : INKS[(index + (graph.lines.some(candidate => graph.people.some(person => person.label === candidate.label)) ? 0 : 1)) % INKS.length]!, count: Math.max(0, Math.round(value(point, points))) };
	});
	const colors = groups.flatMap(({ color, count }) => Array<string>(Math.min(100, count)).fill(color)).slice(0, 100);
	return <div className="grid content-start gap-3 border-t bg-background p-4 @xl:border-t-0 @xl:border-l">
		<svg viewBox="0 0 100 100" className="block w-full max-w-36" aria-hidden="true">{PLACES.map((place, index) => <circle key={place} cx={5 + place % 10 * 10} cy={5 + Math.floor(place / 10) * 10} r="3.7" className="fill-border transition-[fill] duration-200" style={colors[index] ? { fill: colors[index] } : undefined} />)}</svg>
		<ul className="m-0 list-none space-y-0.5 p-0! text-[13px]">{groups.map(({ label, color, count }) => <li key={label} className="m-0 flex items-center gap-2"><span className="size-2 shrink-0 rounded-full" style={{ background: color }} /><span className="min-w-0 flex-1">{label}</span><span className="font-mono text-xs tabular-nums">{count}</span></li>)}</ul>
	</div>;
}
