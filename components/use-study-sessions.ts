"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatListItem } from "@/src/core";
import { useServerEvent, useServerResync } from "@/components/server-events";

export interface StudySessionState { title: string; started: boolean }

/** Live titles and progress of a study's sessions, by id. A session missing
 * from a loaded map was deleted. Undefined until the first read. */
export function useStudySessions(): ReadonlyMap<string, StudySessionState> | undefined {
	const [sessions, setSessions] = useState<ReadonlyMap<string, StudySessionState>>();
	const request = useRef<AbortController | null>(null);
	const read = useCallback(async () => {
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		try {
			const response = await fetch("/api/chats", { cache: "no-store", signal: controller.signal });
			if (!response.ok) return;
			const { chats } = await response.json() as { chats: ChatListItem[] };
			// The opening context is the only message of an untouched session.
			if (!controller.signal.aborted) setSessions(new Map(chats.map((chat) => [chat.id, { title: chat.title, started: chat.messageCount > 1 }])));
		} catch { /* keep the last good read; the links still work */ }
	}, []);
	useEffect(() => { void read(); return () => request.current?.abort(); }, [read]);
	useServerEvent("chats-changed", () => void read());
	useServerEvent("turn-settled", () => void read());
	useServerResync(() => void read());
	return sessions;
}
