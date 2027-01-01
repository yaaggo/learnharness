"use client";

import { useContext, useState } from "react";
import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StudyDivisionDetails } from "@/src/core";
import { Button } from "@/components/ui/button";
import { ChatActionsContext } from "@/components/chat";
import { useStudySessions } from "@/components/use-study-sessions";

export type StudyPartData = Extract<StudyDivisionDetails, { role: "part" }>;

const linkClass = "text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground";

/** Opens a session made by dividing a study: what it covers and where it sits.
 * Full until the learner starts it, then one quiet line that expands. */
export function StudyPartCard({ data, started }: { data: StudyPartData; started: boolean }) {
	const actions = useContext(ChatActionsContext);
	const sessions = useStudySessions();
	const [expanded, setExpanded] = useState(false);
	const open = !started || expanded;
	const session = (ref: { id: string; title: string }) => sessions && !sessions.has(ref.id)
		? <span>{ref.title}</span>
		: <Link href={`/chat/${ref.id}`} className={linkClass}>{sessions?.get(ref.id)?.title ?? ref.title}</Link>;
	const place = <>
		<span className="shrink-0 font-medium">{`Part ${data.position} of ${data.total}`}</span>
		<span className="min-w-0 truncate">{data.study}</span>
	</>;
	return (
		<section data-testid="study-part-card" className="rounded-xl border bg-card/60 font-ui text-sm">
			{started ? (
				<button type="button" data-testid="study-part-toggle" aria-expanded={open} onClick={() => setExpanded((value) => !value)}
					className="flex w-full cursor-pointer items-center gap-2 px-4 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground">
					<ChevronRightIcon aria-hidden="true" className={cn("size-3.5 shrink-0 motion-safe:transition-transform", open && "rotate-90")} />
					{place}
				</button>
			) : <div className="flex items-center gap-2 px-4 pt-4 text-xs text-muted-foreground">{place}</div>}
			{open && (
				<div className={cn("space-y-3 px-4 pb-4", started ? "pt-1" : "pt-2")}>
					<p className="whitespace-pre-wrap leading-relaxed text-foreground">{data.teaches}</p>
					{data.after.length > 0 && (
						<p className="text-xs leading-relaxed text-muted-foreground">
							<span>Builds on</span>{" "}
							{data.after.map((ref, index) => <span key={ref.id}>{index > 0 && " · "}{session(ref)}</span>)}
						</p>
					)}
					<div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs text-muted-foreground">
						{!started && actions && (
							<Button type="button" size="sm" data-testid="study-part-start" className="cursor-pointer" onClick={() => actions.sendText(data.title)}>Start session</Button>
						)}
						{data.next && <span><span>Next up</span>{" "}{session(data.next)}</span>}
						{(!sessions || sessions.has(data.originId)) && <Link href={`/chat/${data.originId}`} className={linkClass}>Study overview</Link>}
					</div>
				</div>
			)}
		</section>
	);
}
