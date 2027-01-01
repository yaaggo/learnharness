"use client";

import { useContext, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { CheckIcon, ChevronRightIcon, CircleIcon, FolderIcon, FolderTreeIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { MAX_STUDY_NAME, parseStudyDivisionInput, type ArtifactPartProps, type StudyDivisionDetails, type StudyDivisionInput, type StudyDivisionRequest } from "@/src/core";
import { Button } from "@/components/ui/button";
import { ChatActionsContext } from "@/components/chat";
import { openSidebarFolder } from "@/components/sidebar-folders";
import { TranscriptNote } from "@/components/transcript-entry";
import { useStudySessions } from "@/components/use-study-sessions";

const shell = "overflow-hidden rounded-xl border bg-card/60 font-ui text-sm";
const rowClass = "flex min-h-9 items-center gap-2.5 px-4";

interface Draft { title: string; areas: Record<number, string>; titles: Record<string, string>; off: Record<string, true> }
/** The learner's unsaved edits outlive a remount of the transcript row. */
const drafts = new Map<string, Draft>();

const sessionCount = (count: number) => `${count} ${count === 1 ? "session" : "sessions"}`;

/** A tutor's proposal to divide a large study. The learner edits it here and
 * only their confirmation creates anything (POST …/study-division). */
export function StudyDivisionCard({ part }: ArtifactPartProps) {
	const actions = useContext(ChatActionsContext);
	const input = useMemo(() => parseStudyDivisionInput(part.input), [part.input]);
	const created = actions?.studies?.created[part.toolCallId];
	if (created) return <CreatedStudy study={created} />;
	// A rejected call is the tutor's to fix; its next card is the real one.
	if (part.state !== "output-available" || !input || !actions) return null;
	if (actions.studies?.latest && actions.studies.latest !== part.toolCallId) {
		return <TranscriptNote testId="study-division-replaced">Replaced by a newer division</TranscriptNote>;
	}
	return <StudyProposal key={part.toolCallId} toolCallId={part.toolCallId} input={input} chatId={actions.chatId}
		onChanges={actions.focusComposer} onCreated={actions.syncFromServer} />;
}

function NameInput({ value, label, disabled, onChange, className }: { value: string; label: string; disabled?: boolean; onChange: (value: string) => void; className?: string }) {
	const initial = useRef(value);
	return <input value={value} aria-label={label} disabled={disabled} maxLength={MAX_STUDY_NAME} spellCheck={false}
		onFocus={() => { initial.current = value; }}
		onChange={(event) => onChange(event.target.value)}
		onBlur={() => { if (!value.trim()) onChange(initial.current); }}
		onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
			if (event.key !== "Enter" && event.key !== "Escape") return;
			event.preventDefault(); event.stopPropagation();
			event.currentTarget.blur();
		}}
		className={cn("min-w-0 flex-1 truncate rounded-sm bg-transparent px-1 py-0.5 outline-none transition-colors hover:bg-accent/40 focus:bg-accent/60 disabled:hover:bg-transparent", className)} />;
}

function Check({ checked, mixed = false, label, disabled, onChange }: { checked: boolean; mixed?: boolean; label: string; disabled?: boolean; onChange: (checked: boolean) => void }) {
	return <input type="checkbox" checked={checked} aria-label={label} disabled={disabled} ref={(node) => { if (node) node.indeterminate = mixed; }}
		onChange={(event) => onChange(event.target.checked)} className="size-3.5 shrink-0 cursor-pointer accent-primary disabled:cursor-default" />;
}

function StudyProposal({ toolCallId, input, chatId, onChanges, onCreated }: {
	toolCallId: string; input: StudyDivisionInput; chatId: string; onChanges?: () => void; onCreated: () => Promise<void>;
}) {
	const key = `${chatId}:${toolCallId}`;
	const [draft, setDraft] = useState<Draft>(() => drafts.get(key) ?? { title: input.title, areas: {}, titles: {}, off: {} });
	const edit = (change: (draft: Draft) => Draft) => setDraft((previous) => { const next = change(previous); drafts.set(key, next); return next; });
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
	const [busy, setBusy] = useState(false);
	const inFlight = useRef(false);
	const [failure, setFailure] = useState("");
	const [conflict, setConflict] = useState("");
	const detailId = useId();

	const all = input.areas.flatMap((area) => area.sessions);
	const proposedTitle = new Map(all.map((session) => [session.id, session.title]));
	const titleOf = (id: string) => draft.titles[id] ?? proposedTitle.get(id)!;
	const kept = all.filter((session) => !draft.off[session.id]);
	const toggle = (ids: string[], on: boolean) => edit((previous) => {
		const off = { ...previous.off };
		for (const id of ids) { if (on) delete off[id]; else off[id] = true; }
		return { ...previous, off };
	});

	const create = async (existing?: "use" | "new") => {
		// A ref, not state: a double click lands before the first render.
		if (inFlight.current || kept.length === 0) return;
		inFlight.current = true;
		setBusy(true); setFailure(""); setConflict("");
		try {
			const body: StudyDivisionRequest = {
				toolCallId, title: draft.title, areaNames: input.areas.map((area, index) => draft.areas[index] ?? area.name ?? ""),
				sessions: kept.map((session) => ({ id: session.id, title: titleOf(session.id) })), ...(existing ? { existing } : {}),
			};
			const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}/study-division`, {
				method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
			});
			const result = await response.json().catch(() => ({})) as { error?: string; code?: string; folderId?: string };
			if (result.code === "folder-exists") { setConflict(result.error ?? "There is already a folder with this name."); return; }
			if (!response.ok) { setFailure(result.error ?? "Could not create the sessions. Try again."); return; }
			drafts.delete(key);
			if (result.folderId) openSidebarFolder(result.folderId);
			await onCreated();
		} catch {
			// The answer was lost, not necessarily the work. Repeating is safe.
			setFailure("Connection lost. Try again: sessions already created are not duplicated.");
		} finally {
			inFlight.current = false;
			setBusy(false);
		}
	};

	return (
		<section data-testid="study-division-card" className={shell}>
			<div className="flex items-center gap-2.5 border-b px-4 py-2.5">
				<FolderTreeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
				<NameInput value={draft.title} label="Study name" disabled={busy} onChange={(title) => edit((d) => ({ ...d, title }))} className="font-medium text-foreground" />
				<span className="shrink-0 text-xs text-muted-foreground">{sessionCount(kept.length)}</span>
			</div>
			<div className="max-h-[28rem] overflow-y-auto overscroll-contain py-1.5">
				{input.areas.map((area, index) => {
					const ids = area.sessions.map((session) => session.id);
					const on = ids.filter((id) => !draft.off[id]).length;
					const name = draft.areas[index] ?? area.name?.trim() ?? "";
					return (
						<div key={index} role="group" aria-label={name || undefined}>
							{area.name?.trim() && (
								<div className={rowClass}>
									<Check checked={on === ids.length} mixed={on > 0 && on < ids.length} label={`Include ${name}`} disabled={busy} onChange={(value) => toggle(ids, value)} />
									<FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
									<NameInput value={name} label="Folder name" disabled={busy || on === 0} onChange={(value) => edit((d) => ({ ...d, areas: { ...d.areas, [index]: value } }))}
										className={cn("-ml-1", on === 0 && "text-muted-foreground line-through")} />
								</div>
							)}
							{area.sessions.map((session) => {
								const off = !!draft.off[session.id];
								const open = expanded.has(session.id);
								// The row above already says "before this one"; name only the others.
								const after = (session.after ?? []).filter((id) => !draft.off[id] && id !== kept[kept.indexOf(session) - 1]?.id).map(titleOf);
								return (
									<div key={session.id} data-testid={`study-session-${session.id}`}>
										<div className={cn(rowClass, area.name?.trim() && "pl-10")}>
											<Check checked={!off} label={`Include ${titleOf(session.id)}`} disabled={busy} onChange={(value) => toggle([session.id], value)} />
											<div className="flex min-w-0 flex-1 flex-col py-1">
												<div className="flex min-w-0 items-center gap-2">
													<NameInput value={titleOf(session.id)} label="Session title" disabled={busy || off}
														onChange={(value) => edit((d) => ({ ...d, titles: { ...d.titles, [session.id]: value } }))} className={cn(off && "text-muted-foreground line-through")} />
													{session.practice && <span className="shrink-0 rounded-full border px-2 text-[11px] text-muted-foreground">Practice</span>}
												</div>
												{!off && after.length > 0 && <p className="truncate px-1 text-xs text-muted-foreground" title={after.join(", ")}><span>After</span>{" "}<span>{after.join(", ")}</span></p>}
											</div>
											<button type="button" aria-expanded={open} aria-controls={`${detailId}-${session.id}`} aria-label="What it covers"
												onClick={() => setExpanded((previous) => { const next = new Set(previous); if (!next.delete(session.id)) next.add(session.id); return next; })}
												className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
												<ChevronRightIcon aria-hidden="true" className={cn("size-3.5 motion-safe:transition-transform", open && "rotate-90")} />
											</button>
										</div>
										{open && <p id={`${detailId}-${session.id}`} className={cn("whitespace-pre-wrap pr-14 pb-2 text-xs leading-relaxed text-muted-foreground", area.name?.trim() ? "pl-[4.35rem]" : "pl-[2.85rem]")}>{session.teaches}</p>}
									</div>
								);
							})}
						</div>
					);
				})}
			</div>
			<div className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
				{(conflict || failure) && <p role="alert" className={cn("min-w-0 flex-1 basis-56 text-xs", failure ? "text-destructive" : "text-muted-foreground")}>{conflict || failure}</p>}
				{conflict ? <>
					<Button type="button" size="sm" variant="ghost" className="cursor-pointer" disabled={busy} onClick={() => void create("new")}>Create another folder</Button>
					<Button type="button" size="sm" className="cursor-pointer" disabled={busy} onClick={() => void create("use")}>Use that folder</Button>
				</> : <>
					{onChanges && <Button type="button" size="sm" variant="ghost" className="cursor-pointer" disabled={busy} onClick={onChanges}>Ask for changes</Button>}
					<Button type="button" size="sm" className="cursor-pointer" data-testid="study-division-create" disabled={busy || kept.length === 0} aria-busy={busy} onClick={() => void create()}>
						{busy ? "Creating…" : `Create ${sessionCount(kept.length)}`}
					</Button>
				</>}
			</div>
		</section>
	);
}

/** After creation the same card is the study's map: what was started, what comes next. */
function CreatedStudy({ study }: { study: Extract<StudyDivisionDetails, { role: "created" }> }) {
	const sessions = useStudySessions();
	const live = study.sessions.filter((session) => !sessions || sessions.has(session.id));
	const started = (id: string) => sessions?.get(id)?.started === true;
	const startedCount = live.filter((session) => started(session.id)).length;
	const next = sessions ? live.find((session) => !started(session.id)) : undefined;
	let area: string | null = null;
	const rows: ReactNode[] = [];
	for (const session of live) {
		if (session.area !== area) {
			area = session.area;
			if (area) rows.push(<div key={`area-${session.id}`} className={cn(rowClass, "text-muted-foreground")}><FolderIcon aria-hidden="true" className="size-3.5 shrink-0" /><span className="min-w-0 truncate">{area}</span></div>);
		}
		const Icon = started(session.id) ? CheckIcon : CircleIcon;
		rows.push(
			<Link key={session.id} href={`/chat/${session.id}`} data-testid={`study-open-${session.id}`}
				className={cn(rowClass, "transition-colors hover:bg-accent/40", area && "pl-10")}>
				<Icon role="img" aria-label={started(session.id) ? "Started" : "Not started"} className={cn("shrink-0", started(session.id) ? "size-3.5 text-primary" : "mx-[3px] size-2 text-muted-foreground/60")} />
				<span className="min-w-0 truncate">{sessions?.get(session.id)?.title ?? session.title}</span>
			</Link>,
		);
	}
	return (
		<section data-testid="study-created-card" className={shell}>
			<div className="flex items-center gap-2.5 border-b px-4 py-2.5">
				<FolderTreeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
				<span className="min-w-0 flex-1 truncate font-medium">{study.study}</span>
				<span className="shrink-0 text-xs text-muted-foreground">{startedCount > 0 ? `${startedCount} of ${live.length} started` : sessionCount(live.length)}</span>
			</div>
			<div className="max-h-[28rem] overflow-y-auto overscroll-contain py-1.5">{rows}</div>
			{next && <div className="flex justify-end border-t px-4 py-3">
				<Button asChild size="sm"><Link href={`/chat/${next.id}`} data-testid="study-open-next">{startedCount > 0 ? "Open the next session" : "Open the first session"}</Link></Button>
			</div>}
		</section>
	);
}
