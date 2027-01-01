"use client";

import { createContext, useContext, useLayoutEffect, useState, type RefObject } from "react";

/**
 * A simulation inside an open question or problem shows its scene only: its
 * steps are the answer. Host UI locks with the context. Plugin question text
 * mounts as its own Markdown tree, so the host marks the element around it.
 */
export const SimulationLockContext = createContext<false | "question" | "option" | "problem">(false);
export const SIMULATION_LOCK_ATTRIBUTE = "data-simulation-locked";

/** The simulation the tutor is writing right now, if any (unfinishedSimulation). */
export const WritingSimulationContext = createContext<string | null>(null);

/** The session a simulation is in, where tests and drawings are saved. Null where
 * there is none, such as a plugin's own pages. */
export const LessonSessionContext = createContext<string | null>(null);

/** Whether a posed practice problem has ended. Nothing is released by default. */
export const ProblemReleasedContext = createContext<(toolCallId: string) => boolean>(() => false);

/** null until known, so an unlocked state is never assumed. */
export function useSimulationLock(root: RefObject<HTMLElement | null>): boolean | "question" | "option" | "problem" | null {
	const locked = useContext(SimulationLockContext);
	const [marked, setMarked] = useState<boolean | null>(null);
	useLayoutEffect(() => {
		const read = () => root.current?.isConnected ? !!root.current.closest(`[${SIMULATION_LOCK_ATTRIBUTE}]`) : null;
		const now = read();
		setMarked(now);
		if (now !== null) return;
		// A plugin can attach its container after filling it.
		const frame = requestAnimationFrame(() => setMarked(read()));
		return () => cancelAnimationFrame(frame);
	}, [root]);
	return locked || marked;
}
