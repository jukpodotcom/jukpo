/**
 * The screens/archive/ folder: the Archive (this module) and the toast that
 * follows archiving a Space (UndoToast).
 *
 * The Archive: every archived Space, each with Unarchive and Delete forever.
 * Opened from "Archived" at the foot of the sidebar. Archiving keeps a Space
 * whole and out of the way; Delete forever is the only way anything is erased,
 * and it asks first, saying plainly what it reaches (this device now, the
 * learner's other devices as they sync, the Space's activity in their history)
 * and what it does not (copies a sync service or a backup already holds, what
 * a split or merge shared with another Space, a bridge's sentence). The list is
 * the workspace's; this only sets it out and asks before erasing.
 */
import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ArchivedSpace } from "../../../core";
import { Button } from "../../components/Button";
import { Panel } from "../../components/Card";
import { Dialog } from "../../components/Dialog";
import { Page } from "../../components/Page";
import { SpaceTile } from "../../style/SpaceTile";
import { WORDS } from "../../app/words";
import { useSnapshot, useWorkspace } from "../../app/workspace";

/** The reach of erasing, the same words on the page and in the dialog. */
export const ERASES_ACTIVITY = "This also removes its activity from your history.";
export const ERASE_REACH =
  "Copies a sync service or a backup already holds (its version history, for example) are outside Jukpo's reach.";

const when = (days: number) =>
  days <= 0 ? "Archived today" : days === 1 ? "Archived yesterday" : `Archived ${days} days ago`;

export function ArchivePage() {
  const { archive, readOnly } = useSnapshot();
  const ws = useWorkspace();
  const [erasing, setErasing] = useState<ArchivedSpace | null>(null);
  return (
    <Page title={WORDS.archive} testId="archive-page">
      <p className="text-body text-soft">
        Archived Spaces are kept whole, out of your sidebar, Home and sittings; their activity still shows in your
        history. Unarchive one to bring it back as it was. Delete forever erases it, from this device and, when they
        next sync, from your other devices. {ERASE_REACH}
      </p>
      {archive.length === 0 ? (
        <div className="flex flex-col items-center gap-2 pt-10 text-center">
          <Archive className="size-6 text-faint" />
          <p className="text-title font-semibold">Nothing is archived</p>
          <p className="text-small text-faint">Archive a Space from its menu to put it away without losing anything.</p>
          <Button className="mt-2" onClick={() => ws.navigation.go({ page: "home" })}>
            Go to Home
          </Button>
        </div>
      ) : (
        <Panel>
          {archive.map((t) => (
            <div key={t.entry.id} data-archived={t.entry.title} className="flex items-center gap-3 px-4 py-3">
              <SpaceTile space={t.entry} size="md" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-body font-medium">{t.entry.title}</div>
                <div className="mt-0.5 text-tiny text-faint">
                  {when(t.daysAgo)}
                  {!t.unarchivable && " · deleted before the Archive existed, so it cannot be unarchived"}
                  {t.entry.readOnly && " · changed by a newer Jukpo: update to unarchive or delete it"}
                </div>
              </div>
              {t.unarchivable && (
                <Button disabled={readOnly || t.entry.readOnly} onClick={() => void ws.archive.unarchive(t.entry.id)}>
                  <ArchiveRestore className="size-3.5" />
                  {WORDS.unarchive}
                </Button>
              )}
              <Button disabled={readOnly || t.entry.readOnly} onClick={() => setErasing(t)}>
                <Trash2 className="size-3.5" />
                {WORDS.deleteForever}
              </Button>
            </div>
          ))}
        </Panel>
      )}
      <Dialog
        open={erasing !== null}
        onOpenChange={(open) => !open && setErasing(null)}
        title="Delete this Space forever?"
        subtitle={erasing?.entry.title ?? ""}
        done={null}
        className="w-[460px] max-w-[calc(100vw-2rem)]"
      >
        <p className="text-body text-soft">
          Its ideas, lessons, notes, highlights and answers are erased from this device now, and from your other devices
          when they next sync. This cannot be undone. {ERASES_ACTIVITY}
        </p>
        {erasing?.entry.sharesHistory && (
          <p className="mt-2 text-body text-soft">
            Part of it came from or went to another Space by a split or merge: that part stays in the other Space&apos;s
            folder until it is deleted too.
          </p>
        )}
        <p className="mt-2 text-body text-soft">
          A device that is still working in it before it syncs loses that work too. A bridge&apos;s sentence to another
          Space stays in the record&apos;s own log, unshown.
        </p>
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
              if (id) void ws.archive.erase(id);
            }}
          >
            {WORDS.deleteForever}
          </Button>
        </div>
      </Dialog>
    </Page>
  );
}
