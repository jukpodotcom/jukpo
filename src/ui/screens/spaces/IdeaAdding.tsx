/**
 * Adding an idea to an area: the dialog that names it, then its draft under the area's ideas while the model writes
 * it. It hides where the focus goes meanwhile: the draft's buttons, then the new idea once the page shows it.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { ADD_LIMITS, newIdeaProblem, type AreaView, type IdeaId, type SpaceView, type SpaceWork } from "../../../core";
import { isIdOf } from "../../ids";
import { Button } from "../../components/Button";
import { cx } from "../../components/cx";
import { ThinkingNotes } from "../../components/ThinkingNotes";
import { ModelLink } from "../../components/ModelLink";
import { WorkMark } from "../../components/WorkMark";
import { ADDING } from "../../app/words";
import { useWork, useWorkspace } from "../../app/workspace";
import { AddDialog } from "./AddDialog";

export interface IdeaAdding {
  /** The idea being drafted, or the one that failed; undefined when there is none. */
  readonly draft: SpaceWork["adding"][string] | undefined;
  /** An idea is being drafted or saved, so the area must stay as it is. */
  readonly busy: boolean;
  /** Shows the dialog that names a new idea. */
  ask(): void;
  /** The dialog is showing. */
  readonly asking: boolean;
  close(): void;
  /** Follows an idea being added, or retried, until it lands and takes the focus. */
  add(go: Promise<IdeaId | null>): void;
  /** Puts the focus on the draft, or on the idea if it has landed already. */
  afterAdd(): void;
}

/** The buttons the focus is put on, apart from `IdeaAdding` as `OpeningButtons` are (AreaOpening.tsx). */
export interface AddingButtons {
  /** The area's actions menu: the dialog gives the focus back to it, and so does a draft that ends with nothing. */
  readonly menu: RefObject<HTMLButtonElement | null>;
  /** The draft's Cancel and Try again, which take the focus while it is drafted or once it fails. */
  readonly stop: RefObject<HTMLButtonElement | null>;
  readonly retry: RefObject<HTMLButtonElement | null>;
}

/** Ideas added to `area`; `unfold` shows the area's ideas, where a new one lands. */
export function useIdeaAdding(area: AreaView, unfold: () => void): [IdeaAdding, AddingButtons] {
  const draft = useWork((w) => w.adding[area.id]);
  const [asking, setAsking] = useState(false);
  /** The idea just added, until the page shows it and it has the focus. */
  const landed = useRef<IdeaId | null>(null);
  const acted = useRef(false);
  const stop = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const phase = draft?.phase ?? null;
  useEffect(() => {
    if (!acted.current) return;
    if (phase === "drafting") stop.current?.focus();
    else if (phase === "failed") retry.current?.focus();
    else if (phase === null && landed.current === null) {
      menu.current?.focus();
      acted.current = false;
    }
  }, [phase]);
  const focusLanded = () => {
    // Asked of the page, not of this render's props: the answer may come after the last render.
    const chip =
      landed.current === null
        ? null
        : document.querySelector<HTMLElement>(`[data-idea-chip="${CSS.escape(landed.current)}"]`);
    if (!chip) return;
    chip.focus();
    acted.current = false;
    landed.current = null;
  };
  useEffect(focusLanded);
  const adding: IdeaAdding = {
    draft,
    busy: phase === "drafting" || phase === "writing",
    ask: () => setAsking(true),
    asking,
    close: () => setAsking(false),
    add(go) {
      acted.current = true;
      unfold();
      void go.then((idea) => {
        if (idea === null) return;
        landed.current = idea;
        focusLanded();
      });
    },
    afterAdd() {
      const button = stop.current ?? retry.current;
      if (button) button.focus();
      else focusLanded();
    },
  };
  return [adding, { menu, stop, retry }];
}

/** The dialog that names a new idea for `area`, which must be one the record knows. */
export function AddIdeaDialog({
  adding,
  menu,
  view,
  area,
}: {
  adding: IdeaAdding;
  menu: AddingButtons["menu"];
  view: SpaceView;
  area: AreaView;
}) {
  const ws = useWorkspace();
  if (!isIdOf("a", area.id)) return null;
  const id = area.id;
  return (
    <AddDialog
      open={adding.asking}
      words={ADDING.idea}
      subtitle={area.title}
      limits={ADD_LIMITS.idea}
      cancel={ADDING.cancel}
      returnTo={menu}
      afterAdd={adding.afterAdd}
      onAdd={(name, line) => {
        const problem = newIdeaProblem(view.state, name);
        if (problem !== null) return problem;
        adding.add(ws.work.addIdea(view.state.id, id, { title: name, about: line }));
        return null;
      }}
      onClose={adding.close}
    />
  );
}

/** The idea being drafted under the area's ideas, with Cancel; or why it failed, with Try again. */
export function IdeaDraft({
  adding,
  stop,
  retry,
  area,
  className,
}: {
  adding: IdeaAdding;
  stop: AddingButtons["stop"];
  retry: AddingButtons["retry"];
  area: AreaView;
  className: string;
}) {
  const ws = useWorkspace();
  const { draft } = adding;
  if (!draft) return null;
  const id = isIdOf("a", area.id) ? area.id : null;
  const cancel = () => {
    if (id !== null) ws.work.stopIdea(id);
  };
  return (
    <div data-adding-idea={draft.phase} className={cx(className, "mb-3 flex flex-col gap-2")}>
      {draft.phase === "failed" ? (
        <>
          <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{ADDING.idea.failed}</p>
          <p className="text-small text-soft">“{draft.title}”</p>
          <p role="alert" data-testid="adding-error" className="text-small text-danger">
            {draft.error?.message} {draft.error && <ModelLink error={draft.error} />}
          </p>
          <div className="flex gap-2">
            <Button
              ref={retry}
              variant="primary"
              aria-label={`Retry ${draft.title}`}
              onClick={() => {
                if (id !== null) adding.add(ws.work.retryIdea(id));
              }}
            >
              Try again
            </Button>
            <Button onClick={cancel}>{ADDING.cancel}</Button>
          </div>
        </>
      ) : (
        <>
          <p
            data-testid="adding-status"
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 text-small text-soft"
          >
            <WorkMark />
            {draft.phase === "writing" ? ADDING.idea.saving(draft.title) : ADDING.idea.drafting(draft.title)}
          </p>
          <p className="text-small text-faint">{ADDING.waiting}</p>
          <ThinkingNotes thoughts={draft.phase === "drafting" ? draft.thoughts : undefined} />
          {draft.keyPoints.length > 0 && (
            <ul aria-label={ADDING.idea.keyPointsSoFar} className="flex flex-col border-l border-line">
              {draft.keyPoints.map((k, n) => (
                <li key={n} data-arriving-point="" className="py-1 pl-3 text-body text-soft">
                  {k}
                </li>
              ))}
            </ul>
          )}
          {draft.phase === "drafting" && (
            <div>
              <Button ref={stop} variant="quiet" aria-label={`Stop drafting ${draft.title}`} onClick={cancel}>
                {ADDING.cancel}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
