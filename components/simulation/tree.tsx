import { cn } from "@/lib/utils";
import type { ListState } from "@/src/core";

const GAP = 46, LEVEL = 58, RADIUS = 18, LABEL = 16;

/** Each leaf, and each empty place beside a real child, takes one column; a
 * parent sits over the middle of its children. */
function place(children: (number | null)[][]): { x: number; y: number }[] {
	const spots: { x: number; y: number }[] = [];
	let column = 0;
	const visit = (node: number, depth: number): number => {
		const below = children[node]!;
		const xs = below.some(child => child !== null) ? below.map(child => child === null ? column++ : visit(child, depth + 1)) : [column++];
		const x = (xs[0]! + xs.at(-1)!) / 2;
		spots[node] = { x, y: depth };
		return x;
	};
	visit(0, 0);
	return spots;
}

export function Tree({ tree }: { tree: ListState }) {
	const children = tree.children!;
	const spots = place(children).map(({ x, y }) => ({ x: x * GAP + GAP / 2, y: y * LEVEL + RADIUS + LABEL }));
	const width = Math.max(...spots.map(({ x }) => x)) + GAP / 2, height = Math.max(...spots.map(({ y }) => y)) + RADIUS + 3;
	return <svg viewBox={`0 0 ${width} ${height}`} className="mx-auto mt-1 block h-auto w-full overflow-visible" style={{ maxWidth: width }} role="img"
		aria-label={`${tree.name}: ${tree.items.join(", ")}`}>
		{children.flatMap((below, parent) => below.map(child => child !== null && <line key={child} className="stroke-border" strokeWidth={1.5}
			x1={spots[parent]!.x} y1={spots[parent]!.y} x2={spots[child]!.x} y2={spots[child]!.y} />))}
		{tree.items.map((item, index) => {
			const mark = tree.marks[index], done = tree.done.includes(index), { x, y } = spots[index]!;
			return <g key={index} className="font-mono" textAnchor="middle">
				<circle cx={x} cy={y} r={RADIUS} strokeWidth={mark !== undefined ? 2.5 : 1.5} className={cn("fill-card", mark !== undefined ? "stroke-warning" : done ? "stroke-success" : "stroke-border")} />
				<text x={x} y={y} dominantBaseline="central" className={done ? "fill-success" : "fill-foreground"} fontSize={item.length > 3 ? 10 : 14}>{item}</text>
				{mark && <text x={x} y={y - RADIUS - 6} className="fill-warning" fontSize={11}>{mark}</text>}
			</g>;
		})}
	</svg>;
}
