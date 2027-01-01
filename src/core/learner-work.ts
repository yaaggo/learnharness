import { runGraph, startingControls, type GraphSimulation } from "./simulation-graph.ts";
import type { TrialResult } from "./simulation-trial.ts";

/** What the learner did in one simulation, kept with the session. */
export interface LearnerWork {
	/** ISO time it was saved; the learner's next input carries it once. */
	at: string;
	/** What the tutor is told. Totals only. */
	note: string;
	trial?: TrialResult;
	/** A drawn prediction: [x, y] from where the known part ends. */
	drawing?: [number, number][];
}

/** The curve a drawing continues: the first line, at the starting controls. */
export function drawnLine(graph: GraphSimulation): { name: string; label: string; from: number; real: [number, number][] } {
	const { name, label } = graph.lines[0]!, { points } = runGraph(graph, startingControls(graph)), from = graph.known ?? graph.x.from;
	return { name, label, from, real: points.filter(point => point.x! >= from).map(point => [point.x!, point[name]!]) };
}

/** Average distance between the drawing and the curve, in the curve's unit. */
export function drawingGap(graph: GraphSimulation, drawing: readonly (readonly [number, number])[]): number | null {
	const real = new Map(drawnLine(graph).real), gaps = drawing.flatMap(([x, y]) => { const value = real.get(x); return value !== undefined && Number.isFinite(value) ? [Math.abs(y - value)] : []; });
	return gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
}

/** A drawing as saved by the browser, or null when it can't be one. */
export function checkDrawing(graph: GraphSimulation, value: unknown): [number, number][] | null {
	if (!Array.isArray(value) || value.length < 2 || value.length > 201) return null;
	const allowed = new Set(drawnLine(graph).real.map(([x]) => x)), seen = new Set<number>();
	for (const point of value) {
		if (!Array.isArray(point) || point.length !== 2 || !allowed.has(point[0]) || seen.has(point[0]) || typeof point[1] !== "number" || !Number.isFinite(point[1])) return null;
		seen.add(point[0]);
	}
	return (value as [number, number][]).map(([x, y]): [number, number] => [x, Number(y.toPrecision(4))]).sort((a, b) => a[0] - b[0]);
}

const short = (value: number) => String(Number(value.toPrecision(3)));

export function drawingNote(graph: GraphSimulation, drawing: readonly [number, number][]): string {
	const { label, real } = drawnLine(graph), curve = new Map(real), gap = drawingGap(graph, drawing);
	const every = Math.max(1, Math.ceil(drawing.length / 6)), some = drawing.filter((_, i) => i % every === 0 || i === drawing.length - 1);
	return `before seeing the curve he drew how "${label}" would go on (${graph.x.label}: his value, the rule's value): ${some.map(([x, y]) => `${short(x)}: ${short(y)}, ${short(curve.get(x) ?? NaN)}`).join("; ")}${gap === null ? "" : `. Average gap ${short(gap)}`}. Use the shape he expected, not the exact numbers.`;
}
