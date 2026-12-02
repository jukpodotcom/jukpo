/**
 * Opening an area: the model drafts its ideas while the area's row shows how far it has got, or why it failed. It hides
 * where the focus goes as the button the learner pressed is replaced (Open, Cancel, Try again, then the first idea).
 */
import { useEffect, useRef, type RefObject } from "react";
import { plural, type AreaView, type SpaceView, type SpaceWork } from "../../../core";
import { isIdOf } from "../../ids";
import { Button } from "../../components/Button";
import { Steps } from "../../components/Marks";
import { cx } from "../../components/cx";
import { ThinkingNotes } from "../../components/ThinkingNotes";
import { ModelLink } from "../../components/ModelLink";
import { WAITING } from "../../app/words";
import { useWork, useWorkspace } from "../../app/workspace";

export interface AreaOpening {
  /** The opening under way or failed; undefined when there is none. */
  readonly job: SpaceWork["opening"][string] | undefined;
  /** How the row says where the area stands: its opening's phase, its ideas, or not opened. */
  readonly status: string;
  start(): void;
  cancel(): void;
}

/**
 * The buttons the focus is put on: Open, Cancel, Try again, and the area's first idea. They are kept apart from
 * `AreaOpening`, and taken out of this one by name, because React's compiler takes any object a ref is read from for a
 * ref, which render may not read.
 */
export interface OpeningButtons {
  readonly open: RefObject<HTMLButtonElement | null>;
  readonly stop: RefObject<HTMLButtonElement | null>;
  readonly retry: RefObject<HTMLButtonElement | null>;
  readonly firstIdea: RefObject<HTMLButtonElement | null>;
}

/** `fresh`: the area was just added, so the focus follows its opening as if the learner had pressed Open. */
export function useAreaOpening(
  space: SpaceView["state"]["id"],
  area: AreaView,
  fresh: boolean,
): [AreaOpening, OpeningButtons] {
  const ws = useWorkspace();
  const job = useWork((w) => w.opening[area.id]);
  const id = isIdOf("a", area.id) ? area.id : null;
  const isOpened = area.ideas.length > 0;
  const phase = job?.phase ?? null;
  const acted = useRef(fresh);
  const stopping = useRef(false);
  const open = useRef<HTMLButtonElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const firstIdea = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!acted.current) return;
    if (phase === "drafting" || phase === "queued") stop.current?.focus();
    else if (phase === "failed") retry.current?.focus();
    else if (phase === null) {
      // Ended by Stop: back to Open. Ended by finishing: to the first idea, once the page has read the Space again and
      // shows it (until then, wait).
      if (stopping.current) open.current?.focus();
      else if (isOpened) firstIdea.current?.focus();
      else return;
      acted.current = false;
      stopping.current = false;
    }
  }, [phase, isOpened]);

  const status =
    job?.phase === "queued"
      ? "Waiting for the area before it…"
      : job?.phase === "drafting"
        ? "Drafting its ideas…"
        : job?.phase === "writing"
          ? "Saving its ideas…"
          : job?.phase === "failed"
            ? "Could not be opened"
            : isOpened
              ? plural(area.ideas.length, "idea")
              : "Not opened";
  const opening: AreaOpening = {
    job,
    status,
    start() {
      if (id === null) return;
      acted.current = true;
      void ws.work.openArea(space, id);
    },
    cancel() {
      if (id === null) return;
      stopping.current = true;
      ws.work.stopOpening(id);
    },
  };
  return [opening, { open, stop, retry, firstIdea }];
}

const STEPS = ["Reading area", "Drafting ideas", "Saving ideas"];

/** The opening while it runs: its steps, the ideas arrived so far, and Cancel; or why it failed, with Try again. */
export function OpeningProgress({
  opening,
  stop,
  retry,
  title,
  className,
}: {
  opening: AreaOpening;
  stop: OpeningButtons["stop"];
  retry: OpeningButtons["retry"];
  title: string;
  className: string;
}) {
  const { job } = opening;
  const phase = job?.phase ?? null;
  if (job?.phase === "failed")
    return job.error ? (
      <div className={cx(className, "mb-3 flex flex-col gap-2")}>
        <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Jukpo could not open this area</p>
        <p role="alert" data-testid="area-error" className="text-small text-danger">
          {job.error.message} <ModelLink error={job.error} />
        </p>
        <div className="flex gap-2">
          <Button ref={retry} variant="primary" aria-label={`Retry ${title}`} onClick={opening.start}>
            Try again
          </Button>
          <Button onClick={opening.cancel}>Cancel</Button>
        </div>
      </div>
    ) : null;
  if (phase !== "drafting" && phase !== "queued" && phase !== "writing") return null;
  const step = phase === "writing" ? 2 : phase === "drafting" ? (job && job.ideas.length > 0 ? 1 : 0) : -1;
  return (
    <div className={cx(className, "mb-3 flex flex-col gap-3")}>
      {phase !== "queued" && (
        <Steps
          className="text-small"
          labels={STEPS}
          step={step}
          note={job ? { at: 1, text: `${job.ideas.length} so far` } : undefined}
        />
      )}
      <p className="text-small text-faint">{WAITING.openArea}</p>
      <ThinkingNotes thoughts={phase === "drafting" ? job?.thoughts : undefined} />
      {job && job.ideas.length > 0 && (
        <ul aria-label="Ideas arriving" className="flex flex-col border-l border-line">
          {job.ideas.map((i, n) => (
            <li key={n} data-arriving-idea="" className="flex min-w-0 items-baseline gap-2.5 py-1 pl-3 text-body">
              <span className="shrink-0 text-ink">{i.title}</span>
              {i.afterThis && <span className="min-w-0 truncate text-small text-faint">{i.afterThis}</span>}
            </li>
          ))}
        </ul>
      )}
      <div>
        {(phase === "drafting" || phase === "queued") && (
          <Button ref={stop} variant="quiet" aria-label={`Stop drafting ${title}`} onClick={opening.cancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}
