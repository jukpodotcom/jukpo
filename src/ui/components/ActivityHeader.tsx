/**
 * The header of one learning activity: its title (a card title, h2 within the
 * step) and an (i) that opens a short plain explanation of why the activity is
 * there. It owns the look and the popover (Enter or Space opens it, Escape
 * closes it and focus returns to the (i)); the words are in `ACTIVITIES`, so a
 * caller names only the kind, and may add a `detail` ("card 1 of 3").
 *
 * The header is where a step says how it stands, once: `status` (the verdict
 * chip, after an answer) sits beside the title, and `note` (a muted line:
 * whether the answer counts, the grader at work) right under it. Nothing else on
 * the step repeats them. With no kind (a card's check, under the card that names
 * the step), only the verdict and the note are drawn.
 */
import * as Popover from "@radix-ui/react-popover";
import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { ACTIVITIES, WHY_THIS, type ActivityKind } from "../app/words";
import { Button } from "./Button";

export function ActivityHeader({
  kind,
  detail,
  status,
  note,
}: {
  kind: ActivityKind | null;
  /** After the title: "Lesson · card 1 of 3". */ detail?: string;
  /** The verdict, once there is one: announced as it appears. */ status?: ReactNode;
  /** A muted line at the right. */ note?: ReactNode;
}) {
  if (kind === null) {
    return (
      <div data-testid="activity-header" className="flex flex-col gap-0.5 empty:hidden">
        <span role="status" className="inline-flex empty:hidden">
          {status}
        </span>
        {note && <div className="text-small text-faint">{note}</div>}
      </div>
    );
  }
  const { title, why } = ACTIVITIES[kind];
  return (
    <div data-testid="activity-header" className="flex flex-col gap-0.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex items-center gap-1.5">
          <h2 className="text-heading font-semibold text-ink">{detail ? `${title} · ${detail}` : title}</h2>
          <Popover.Root>
            <Popover.Trigger asChild>
              <Button variant="quiet" icon aria-label={WHY_THIS}>
                <Info className="size-3.5" aria-hidden />
              </Button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                side="bottom"
                align="start"
                sideOffset={6}
                data-testid="activity-why"
                className="z-50 w-72 rounded-menu border border-line bg-page p-3 text-small text-soft shadow-float"
              >
                {why}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
        <span role="status" className="inline-flex">
          {status}
        </span>
      </div>
      {note && <div className="text-small text-faint">{note}</div>}
    </div>
  );
}
