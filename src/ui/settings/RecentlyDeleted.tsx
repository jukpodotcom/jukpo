/**
 * Settings › Recently deleted: the Spaces in the trash, each with Restore and
 * Delete forever, and when it will be erased by itself. What erasing reaches
 * is said plainly here and again before Delete forever: this device now, the
 * learner's other devices as they sync, and not the copies a sync service or a
 * backup already holds; and what stays (what a split or merge shared with
 * another Space stays in that Space's folder while it is there, and a
 * bridge's sentence stays in the record's own log). The list and its days
 * are this device's count, the workspace's; this only sets them out and asks
 * before erasing.
 */
import { RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import type { TrashedSpace } from "../../core";
import { Button } from "../components/Button";
import { Card, SettingRow } from "../components/Card";
import { Dialog } from "../components/Dialog";
import { SpaceTile } from "../style/SpaceTile";
import { useSnapshot, useWorkspace } from "../workspace";

/** The reach of erasing, the same words on the page and in the dialog. */
export const ERASES_ACTIVITY = "This also removes its activity from your history.";
export const ERASE_REACH = "Copies a sync service or a backup already holds (its version history, for example) are outside Jukpo's reach.";

const ago = (days: number) => days <= 0 ? "Deleted today" : days === 1 ? "Deleted yesterday" : `Deleted ${days} days ago`;
const left = (days: number) => days <= 0 ? "erased the next time Jukpo opens" : days === 1 ? "erased tomorrow" : `erased in ${days} days`;

export function RecentlyDeleted() {
  const { trash, trashDays, readOnly } = useSnapshot();
  const ws = useWorkspace();
  const [erasing, setErasing] = useState<TrashedSpace | null>(null);
  return (
    <Card title="Recently deleted" help={`A Space you delete stays here for ${trashDays} days from when this device first saw it here, then is erased for good. Erasing it removes it from this device and, when they next sync, from your other devices. ${ERASES_ACTIVITY} ${ERASE_REACH}`}>
      {trash.length === 0 && <SettingRow title="Nothing here" help="Spaces you delete wait here, ready to restore." id="trash-empty" />}
      {trash.map((t) => (
        <div key={t.entry.id} data-trashed={t.entry.title} className="flex items-center gap-3 px-4 py-3">
          <SpaceTile space={t.entry} size="md" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-body font-medium">{t.entry.title}</div>
            <div className="mt-0.5 text-tiny text-faint">
              {ago(t.daysAgo)} · {left(t.daysLeft)}
              {!t.restorable && " · deleted before Recently deleted existed, so it cannot be restored"}
              {t.entry.readOnly && " · changed by a newer Jukpo: update to restore or erase it"}
            </div>
          </div>
          {t.restorable && (
            <Button disabled={readOnly || t.entry.readOnly} onClick={() => void ws.restoreSpace(t.entry.id)}>
              <RotateCcw className="size-3.5" />
              Restore
            </Button>
          )}
          <Button disabled={readOnly || t.entry.readOnly} onClick={() => setErasing(t)}>
            <Trash2 className="size-3.5" />
            Delete forever
          </Button>
        </div>
      ))}
      <Dialog open={erasing !== null} onOpenChange={(open) => !open && setErasing(null)} title="Delete this Space forever?" subtitle={erasing?.entry.title ?? ""} done={null} className="w-[460px] max-w-[calc(100vw-2rem)]">
        <p className="text-body text-soft">Its ideas, lessons, notes, highlights and answers are erased from this device now, and from your other devices when they next sync. This cannot be undone. {ERASES_ACTIVITY}</p>
        {erasing?.entry.sharesHistory && <p className="mt-2 text-body text-soft">Part of it came from or went to another Space by a split or merge: that part stays in the other Space&apos;s folder until it is erased too.</p>}
        <p className="mt-2 text-body text-soft">A device that is still working in it before it syncs loses that work too. A bridge&apos;s sentence to another Space stays in the record&apos;s own log, unshown.</p>
        <p className="mt-2 text-body text-soft">{ERASE_REACH}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button autoFocus onClick={() => setErasing(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const id = erasing?.entry.id;
              setErasing(null);
              if (id) void ws.eraseSpace(id);
            }}
          >
            Delete forever
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}
