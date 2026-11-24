/**
 * A Space's History: its activity grid, then its events as lines a person
 * reads, a day on the left and its events on a rule beside it, the newest day
 * first. What each line says is the core's (history.ts); this only sets them out.
 */
import { Archive, ArchiveRestore, BookOpen, Check, FolderPlus, GitMerge, GitFork, Palette, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import type { HistoryEntry, HistoryKind } from "../../../core";
import { groupByDay } from "../../../core";
import { Eyebrow } from "../../components/Page";
import { ActivityGrid } from "./graph/Activity";
import { useHistory } from "../../app/useRead";
import type { SpaceId } from "../../../core";

const ICONS: Record<HistoryKind, typeof Plus> = { created: Sparkles, renamed: Pencil, style: Palette, area: FolderPlus, opened: BookOpen, idea: Plus, removed: Trash2, merged: GitMerge, split: GitFork, deleted: Trash2, archived: Archive, unarchived: ArchiveRestore, answer: Check };

/** "Sunday 22 November 2026": the day is already the writer's own, so the calendar is read in UTC. */
const dayName = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const short = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const timeOf = (e: HistoryEntry) => new Date(e.at + e.tz * 60_000).toISOString().slice(11, 16);

/** Events as days on the left and each day's lines on a rule beside them; `tag` names where a line happened (Home's History across Spaces). */
export function Timeline({ entries, tag }: { entries: readonly HistoryEntry[]; tag?(e: HistoryEntry): string | undefined }) {
  return (
    <div data-testid="history" className="flex flex-col">
      {groupByDay(entries).map((d) => (
        <section key={d.day} data-day={d.day} aria-label={dayName(d.day)} className="flex gap-4 py-3.5">
          <h3 className="w-[104px] shrink-0 text-body font-medium">{short(d.day)}</h3>
          <ol className="relative flex min-w-0 flex-1 flex-col gap-3 border-l border-line pl-5">
            {d.entries.map((e) => {
              const Icon = ICONS[e.kind];
              const where = tag?.(e);
              return (
                <li key={e.id} data-history-kind={e.kind} className="relative flex items-center gap-3 text-body">
                  <span aria-hidden className="absolute -left-[25px] size-2 rounded-full border border-soft bg-page" />
                  <time className="w-11 shrink-0 text-small text-faint">{timeOf(e)}</time>
                  <Icon className="size-3.5 shrink-0 text-faint" aria-hidden="true" />
                  <span className="min-w-0 flex-1">{e.text}</span>
                  {where && <span className="max-w-[200px] shrink-0 truncate text-tiny text-faint">{where}</span>}
                  {e.by === "model" && e.kind !== "opened" && <span className="rounded-chip border border-line px-1.5 text-tiny text-faint">drafted</span>}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

export function HistoryView({ space, counts, today, colour }: { space: SpaceId; counts: readonly { day: string; count: number }[]; today: string; colour: string }) {
  const entries = useHistory(space);
  if (!entries) return <p className="text-body text-soft">Reading the History…</p>;
  if (entries.length === 0) return <p className="text-body text-soft">Nothing has happened here yet.</p>;
  return (
    <div className="flex flex-col gap-6">
      <ActivityGrid counts={counts} today={today} colour={colour} label="Events in this Space over the last 52 weeks" />
      <Eyebrow>Every event</Eyebrow>
      <Timeline entries={entries} />
    </div>
  );
}
