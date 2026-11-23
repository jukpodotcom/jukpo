/**
 * A Space's History: its events as lines a person reads, a heading for each
 * day, the newest first. What each line says is the core's (history.ts); this
 * only sets them out.
 */
import { BookOpen, FolderPlus, GitMerge, GitFork, Palette, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import type { HistoryEntry, HistoryKind } from "../../core";
import { groupByDay } from "../../core";
import { useHistory } from "./useRead";
import type { SpaceId } from "../../core";

const ICONS: Record<HistoryKind, typeof Plus> = { created: Sparkles, renamed: Pencil, style: Palette, area: FolderPlus, opened: BookOpen, idea: Plus, removed: Trash2, merged: GitMerge, split: GitFork, deleted: Trash2 };

/** "Sunday 22 November 2026": the day is already the writer's own, so the calendar is read in UTC. */
const dayName = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const timeOf = (e: HistoryEntry) => new Date(e.at + e.tz * 60_000).toISOString().slice(11, 16);

export function HistoryView({ space }: { space: SpaceId }) {
  const entries = useHistory(space);
  if (!entries) return <p className="text-sm text-soft">Reading the History…</p>;
  if (entries.length === 0) return <p className="text-sm text-soft">Nothing has happened here yet.</p>;
  return (
    <div data-testid="history" className="flex flex-col gap-5">
      {groupByDay(entries).map((d) => (
        <section key={d.day} data-day={d.day} aria-label={dayName(d.day)}>
          <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-faint">{dayName(d.day)}</h3>
          <ol className="flex flex-col divide-y divide-line rounded-panel border border-line bg-panel">
            {d.entries.map((e) => {
              const Icon = ICONS[e.kind];
              return (
                <li key={e.id} data-history-kind={e.kind} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <Icon className="size-4 shrink-0 text-faint" aria-hidden="true" />
                  <span className="min-w-0 flex-1">{e.text}</span>
                  {e.by === "model" && e.kind !== "opened" && <span className="rounded-chip border border-line px-1.5 text-xs text-faint">drafted</span>}
                  <time className="text-xs text-faint">{timeOf(e)}</time>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
