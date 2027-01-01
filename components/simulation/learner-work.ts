"use client";

import { useCallback, useContext, useEffect, useState } from "react";
import { simulationKey, type LearnerWork, type TrialResult } from "@/src/core";
import { LessonSessionContext } from "./lock";

type Saved = Record<string, LearnerWork>;
/** One read per session, shared by all its simulations. */
const sessions = new Map<string, Promise<Saved>>();
const read = (session: string) => {
	let saved = sessions.get(session);
	if (!saved) {
		saved = fetch(`/api/chats/${session}/learner-work`).then(async response => response.ok ? (await response.json() as { work: Saved }).work : {});
		sessions.set(session, saved);
		saved.catch(() => sessions.delete(session));
	}
	return saved;
};

export interface SaveWork {
	/** False where there is no session to keep it in. */
	kept: boolean;
	(done: { trial: TrialResult } | { drawing: [number, number][] }): Promise<boolean>;
}

/** What the learner already did in this simulation, and how to save more. */
export function useLearnerWork(source: string, meta: string): [LearnerWork | null, SaveWork] {
	const session = useContext(LessonSessionContext);
	const [work, setWork] = useState<LearnerWork | null>(null);
	const learner = /^\s*(?:graph|test)\b/.test(meta) || /^\s*(?:kind:\s*)?(?:graph|test)\b/.test(source);
	useEffect(() => {
		if (!session || !learner) return;
		let current = true;
		read(session).then(saved => { if (current) setWork(saved[simulationKey(source)] ?? null); }, () => { /* shown as not done yet */ });
		return () => { current = false; };
	}, [session, learner, source]);
	const save = useCallback(async (done: { trial: TrialResult } | { drawing: [number, number][] }) => {
		if (!session) return false;
		try {
			const response = await fetch(`/api/chats/${session}/learner-work`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, meta, ...done }) });
			if (!response.ok) return false;
			const { work } = await response.json() as { work: LearnerWork };
			sessions.set(session, read(session).then(saved => ({ ...saved, [simulationKey(source)]: work })));
			setWork(work);
			return true;
		} catch { return false; }
	}, [session, source, meta]);
	return [work, Object.assign(save, { kept: session !== null })];
}
