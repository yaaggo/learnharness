"use client";

import { Fragment, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

/** Interface text inside lesson content; interface translations look for it. */
export function Label({ children, className }: { children: ReactNode; className?: string }) {
	return <span data-lh-interface="" className={className}>{children}</span>;
}

/** A caption with its `code` set apart. */
export function Caption({ text }: { text: string }) {
	return <span>{text.split(/(`[^`]+`)/).map((part, index) => /^`.+`$/.test(part) ? <code key={index} className="font-mono text-[0.9em]">{part.slice(1, -1)}</code> : <Fragment key={index}>{part}</Fragment>)}</span>;
}

/** Line colours, legible on both themes; the first is the app's own mark. */
export const INKS = ["var(--lh-warning)", "light-dark(#1d5fd1, #7fb3ff)", "var(--lh-success)", "light-dark(#7a4bc2, #c3a1ff)"] as const;

/** Numbers the way the learner's own system writes them. */
export const shown = (value: number, digits = 3) => Number.isFinite(value) ? new Intl.NumberFormat(undefined, { maximumSignificantDigits: digits }).format(Math.abs(value) < 1e-9 ? 0 : value) : "–";

/** Drawings are laid out at their real width, so their text keeps its size. */
export function useWidth(initial: number): [RefObject<HTMLDivElement | null>, number] {
	const box = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(initial);
	useLayoutEffect(() => {
		if (!box.current) return;
		const read = () => { const now = box.current?.clientWidth; if (now) setWidth(Math.round(now)); };
		read();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(read);
		observer.observe(box.current);
		return () => observer.disconnect();
	}, []);
	return [box, width];
}
