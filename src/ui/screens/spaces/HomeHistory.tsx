/**
 * History across Spaces, from Home's "View history": the activity grid and every
 * event of every Space by day, newest first, each tagged with its Space. Read from
 * each Space's own history when it opens (one read per Space), so it is as fresh
 * as the page and costs nothing until asked for.
 */
import { useEffect, useMemo, useState } from "react";
import type { HistoryEntry, SpaceId } from "../../../core";
import { Dialog } from "../../components/Dialog";
import { Eyebrow } from "../../components/Page";
import { ActivityGrid } from "./graph/Activity";
import { useWorkspace } from "../../app/workspace";
import { Timeline } from "./HistoryView";

export function HomeHistory({ open, onClose, spaces, today }: { open: boolean; onClose(): void; spaces: readonly { id: SpaceId; title: string }[]; today: string }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="History" subtitle="All spaces" done="Close" place="top" top={36} className="max-h-[calc(100vh-96px)] w-[920px] max-w-[calc(100vw-2rem)]">
      {open && <Body spaces={spaces} today={today} />}
    </Dialog>
  );
}

function Body({ spaces, today }: { spaces: readonly { id: SpaceId; title: string }[]; today: string }) {
  const ws = useWorkspace();
  const [read, setRead] = useState<{ entry: HistoryEntry; space: string }[] | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all(spaces.map(async (s) => (await ws.readHistory(s.id)).map((entry) => ({ entry, space: s.title })))).then((all) => live && setRead(all.flat().sort((a, b) => b.entry.at - a.entry.at)));
    return () => {
      live = false;
    };
  }, [ws, spaces]);
  const where = useMemo(() => new Map((read ?? []).map((r) => [r.entry.id as string, r.space])), [read]);
  // The grid counts the events the list shows (answers are not listed yet, so they are not counted here), so the two agree.
  const counts = useMemo(() => {
    const by = new Map<string, number>();
    for (const r of read ?? []) by.set(r.entry.day, (by.get(r.entry.day) ?? 0) + 1);
    return [...by].map(([day, count]) => ({ day, count }));
  }, [read]);
  return (
    <div className="flex min-h-0 flex-col gap-5 overflow-y-auto pr-1">
      <ActivityGrid counts={counts} today={today} label="Events over the last 52 weeks" />
      <Eyebrow>Every event</Eyebrow>
      {read === null ? <p className="text-body text-soft">Reading the History…</p> : read.length === 0 ? <p className="text-body text-soft">Nothing has happened yet.</p> : <Timeline entries={read.map((r) => r.entry)} tag={(e) => where.get(e.id as string)} />}
    </div>
  );
}
