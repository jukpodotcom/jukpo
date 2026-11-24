/** A Space's History as a dialog: its activity grid and every event, newest day first. The same dialog Home opens for all Spaces. */
import type { SpaceId } from "../../../core";
import { Dialog } from "../../components/Dialog";
import { localToday } from "./graph/Activity";
import { colourVar } from "../../style/SpaceTile";
import { HistoryView } from "./HistoryView";
import { useHistory } from "../../app/useRead";

export function HistoryDialog({ space, title, colour, open, onClose }: { space: SpaceId; title: string; colour: string | null; open: boolean; onClose(): void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="History" subtitle={title} done="Close" place="top" top={36} className="max-h-[calc(100vh-72px)] w-[920px] max-w-[calc(100vw-2rem)]">
      {open && <Body space={space} colour={colour} />}
    </Dialog>
  );
}

function Body({ space, colour }: { space: SpaceId; colour: string | null }) {
  const entries = useHistory(space);
  const counts = (() => {
    const by = new Map<string, number>();
    for (const e of entries ?? []) by.set(e.day, (by.get(e.day) ?? 0) + 1);
    return [...by].map(([day, count]) => ({ day, count }));
  })();
  return (
    <div className="min-h-0 overflow-y-auto pr-1">
      <HistoryView space={space} counts={counts} today={localToday()} colour={colourVar(colour)} />
    </div>
  );
}
