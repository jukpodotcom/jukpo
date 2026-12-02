/**
 * The Space's areas as one card of ruled rows, each area drawn the same way, with its ideas under it one line each.
 * An opened area is folded until unfolded, except the one holding the Next idea, the one the page was sent to, and one
 * just opened. What shows while the model drafts is the workspace's (`useWork()`), so leaving the page and coming back
 * finds the draft still arriving.
 */
import { ChevronRight, CircleDashed, MoreHorizontal, NotebookPen, NotebookText, Plus, Scissors } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  ADD_LIMITS,
  levelGroup,
  plural,
  spaceCounts,
  type AreaId,
  type AreaView,
  type IdeaId,
  type SpaceView,
} from "../../../core";
import { isIdOf } from "../../ids";
import { Button } from "../../components/Button";
import { Panel } from "../../components/Card";
import { DropdownMenu } from "../../components/Menu";
import { cx } from "../../components/cx";
import { useNoted } from "../../notes/useNotebook";
import { Mark, nextOf, progressWords, standingFor, standingWord, STANDING_COLOUR } from "../../components/Standing";
import { ADDING, WORTH_REVISITING } from "../../app/words";
import { AddDialog } from "./AddDialog";
import { TidiedNote } from "./TidiedNote";
import type { SpaceLearning } from "../../../core";
import { WorkMark } from "../../components/WorkMark";
import { useWorkspace } from "../../app/workspace";
import { OpeningProgress, useAreaOpening } from "./AreaOpening";
import { AddIdeaDialog, IdeaDraft, useIdeaAdding } from "./IdeaAdding";

/** Where what hangs under an area's row starts: under its name (the row's left padding, the lead glyph and the gap). */
const INDENT = "ml-[38px] mr-3";

export function AreasList({
  view,
  focus,
  selected,
  onIdea,
}: {
  view: SpaceView;
  focus: string | null;
  selected: string | null;
  onIdea(idea: IdeaId): void;
}) {
  const { state } = view;
  const counts = spaceCounts(state);
  const upNext = nextOf(state, view.learning);
  const noted = useNoted(state.id);
  const ws = useWorkspace();
  const ids = state.areas.map((a) => a.id).join("|");
  useEffect(() => ws.spaceViews.keepAreas(state.id, ids === "" ? [] : ids.split("|")), [ws, state.id, ids]);
  const [addingArea, setAddingArea] = useState(false);
  /** The area the learner has just added: its row takes the focus as Open would give it. */
  const [fresh, setFresh] = useState<AreaId | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex h-6 items-center justify-between gap-3">
        <h2 className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Areas</h2>
        <p className="text-tiny text-faint">
          <span data-testid="areas-summary">
            {plural(counts.areas, "area")} · {counts.opened} opened
          </span>{" "}
          · {plural(counts.ideas, "idea")}
        </p>
      </div>
      <Panel>
        <ol aria-label="Areas" className="divide-y divide-line">
          {state.areas.map((area) => (
            <AreaRow
              key={area.id}
              view={view}
              fresh={fresh === area.id}
              space={state.id}
              area={area}
              learning={view.learning}
              unfolded={focus === area.id || upNext?.area.id === area.id}
              focused={focus === area.id}
              selected={selected}
              onIdea={onIdea}
              noted={noted}
            />
          ))}
        </ol>
      </Panel>
      <div>
        <Button ref={addButton} variant="quiet" onClick={() => setAddingArea(true)}>
          <Plus className="size-3.5" aria-hidden="true" />
          {ADDING.area.open}
        </Button>
      </div>
      <AddDialog
        open={addingArea}
        words={ADDING.area}
        subtitle={state.title}
        limits={ADD_LIMITS.area}
        cancel={ADDING.cancel}
        returnTo={addButton}
        onAdd={async (name, line) => {
          const done = await ws.work.addArea(state.id, { title: name, covers: line });
          if ("problem" in done) return done.problem;
          setFresh(done.area);
          return null;
        }}
        onClose={() => setAddingArea(false)}
      />
    </div>
  );
}

function AreaRow({
  view,
  fresh,
  space,
  area,
  learning: how,
  unfolded,
  focused,
  selected,
  onIdea,
  noted,
}: {
  view: SpaceView;
  fresh: boolean;
  noted: ReadonlySet<string>;
  space: SpaceView["state"]["id"];
  area: AreaView;
  learning: SpaceLearning;
  unfolded: boolean;
  focused: boolean;
  selected: string | null;
  onIdea(idea: IdeaId): void;
}) {
  const ws = useWorkspace();
  const id = isIdOf("a", area.id) ? area.id : null;
  const isOpened = area.ideas.length > 0;
  const fold = useFold(space, area, { focused, unfolded });
  const [opening, { open, stop: stopOpening, retry: retryOpening, firstIdea }] = useAreaOpening(space, area, fresh);
  const [adding, { menu, stop: stopDraft, retry: retryDraft }] = useIdeaAdding(area, fold.unfold);
  const { job } = opening;
  const groupOf = (i: AreaView["ideas"][number]) => levelGroup(how.ideas.get(i.id)?.level ?? "new");
  const holding = area.ideas.filter((i) => groupOf(i) === "holding").length;
  const learning = area.ideas.filter((i) => groupOf(i) === "learning").length;
  const hasNext = isOpened && !job && area.ideas.some((i) => how.nextNew === i.id);

  return (
    <li
      data-area={area.id}
      data-state={job ? job.phase : isOpened ? "opened" : "closed"}
      data-focused={focused || undefined}
      ref={(el) => {
        if (focused && el) el.scrollIntoView?.({ block: "nearest" });
      }}
    >
      {/* One anatomy for every area: glyph, name, how it stands, its one action. */}
      <div
        className={cx(
          "relative grid grid-cols-[16px_minmax(0,1fr)_auto_44px] items-center gap-x-3 py-2 pl-2.5 pr-3",
          isOpened && !job && "hover:bg-hover",
        )}
      >
        {isOpened && !job ? (
          <button
            type="button"
            aria-expanded={!fold.folded}
            aria-label={`${fold.folded ? "Show" : "Hide"} the ideas of ${area.title}`}
            onClick={fold.toggle}
            className={cx(
              "flex size-4 items-center justify-center rounded-chip text-faint",
              "after:absolute after:inset-0 after:content-[''] hover:text-ink",
              "focus-visible:outline-none focus-visible:after:outline-2",
              "focus-visible:after:-outline-offset-2",
              "focus-visible:after:outline-focus",
            )}
          >
            <ChevronRight aria-hidden className={cx("size-3.5 transition-transform", !fold.folded && "rotate-90")} />
          </button>
        ) : job && job.phase !== "failed" ? (
          <WorkMark className="justify-self-center" />
        ) : (
          <CircleDashed aria-hidden className="size-3.5 justify-self-center text-faint" />
        )}
        <div className="min-w-0">
          <h3 className={cx("truncate text-body font-semibold", !isOpened && !job && "text-soft")}>{area.title}</h3>
          {area.afterThis && (
            <p title={area.afterThis} className="truncate text-small text-faint">
              {area.afterThis}
            </p>
          )}
        </div>
        <p className="flex items-center gap-1.5 text-tiny tabular-nums text-faint">
          {hasNext && (
            <span title="The next idea is in this area" className="size-1.5 shrink-0 rounded-full bg-ink">
              <span className="sr-only">Next is here.</span>
            </span>
          )}
          <span>
            <span data-testid="area-status" role="status" aria-live="polite">
              {opening.status}
            </span>
            {isOpened && !job && learning > 0 && ` · ${learning} learning`}
            {isOpened && !job && holding > 0 && ` · ${holding} holding`}
          </span>
        </p>
        <div className="relative flex justify-center">
          {id !== null && isOpened && !job && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button ref={menu} variant="quiet" icon aria-label={`Actions for ${area.title}`}>
                  <MoreHorizontal className="size-3.5" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end">
                <DropdownMenu.Item icon={<Plus className="size-3.5" />} disabled={adding.busy} onSelect={adding.ask}>
                  {ADDING.idea.open}
                </DropdownMenu.Item>
                {/* Not while an idea is being added: the area it goes into must stay as it is. */}
                {area.ideas.length > 1 && !adding.busy && (
                  <DropdownMenu.Item
                    icon={<Scissors className="size-3.5" />}
                    onSelect={() => void ws.splits.propose(space, { kind: "splitArea", area: id })}
                  >
                    Split this area…
                  </DropdownMenu.Item>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          )}
          {id !== null && !isOpened && !job && (
            <Button ref={open} variant="quiet" aria-label={`Open area ${area.title}`} onClick={opening.start}>
              Open
            </Button>
          )}
        </div>
        <AddIdeaDialog adding={adding} menu={menu} view={view} area={area} />
      </div>

      {!job && id !== null && (
        <TidiedNote id={id} title={area.title} className={cx(INDENT, "-mt-1 mb-2.5 flex flex-col gap-1")} />
      )}

      <OpeningProgress
        opening={opening}
        stop={stopOpening}
        retry={retryOpening}
        title={area.title}
        className={INDENT}
      />

      {!job && isOpened && !fold.folded && (
        <IdeaRows
          space={space}
          area={area}
          learning={how}
          noted={noted}
          selected={selected}
          onIdea={onIdea}
          firstIdea={firstIdea}
        />
      )}

      {!job &&
        area.ideas.map((i) => (
          <TidiedNote key={i.id} id={i.id} title={i.title} className={cx(INDENT, "-mt-1 mb-3 flex flex-col gap-1")} />
        ))}

      {!job && <IdeaDraft adding={adding} stop={stopDraft} retry={retryDraft} area={area} className={INDENT} />}
    </li>
  );
}

/**
 * Whether an area's ideas are folded away: as the learner left it, else as the page says (`unfolded`). Where the page
 * is sent (`focused`) and an area just opened show their ideas whatever was left.
 */
function useFold(
  space: SpaceView["state"]["id"],
  area: AreaView,
  { focused, unfolded }: { focused: boolean; unfolded: boolean },
) {
  const ws = useWorkspace();
  const isOpened = area.ideas.length > 0;
  const [folded, setFolded] = useState(() => {
    if (focused) return false;
    const left = ws.spaceViews.get(space).areas[area.id];
    return left === undefined ? !unfolded : !left;
  });
  // Adjusting state while rendering, as React advises.
  const [was, setWas] = useState(isOpened);
  if (was !== isOpened) {
    setWas(isOpened);
    if (isOpened) setFolded(false);
  }
  const [sent, setSent] = useState(focused);
  if (sent !== focused) {
    setSent(focused);
    if (focused) setFolded(false);
  }
  return {
    folded,
    toggle() {
      setFolded(!folded);
      ws.spaceViews.setAreaOpen(space, area.id, folded);
    },
    /** Shows the ideas, and remembers that the learner left them shown. */
    unfold() {
      setFolded(false);
      ws.spaceViews.setAreaOpen(space, area.id, true);
    },
  };
}

/** An opened area's ideas, one line each: its mark, name, progress and standing, and its note. */
function IdeaRows({
  space,
  area,
  learning: how,
  noted,
  selected,
  onIdea,
  firstIdea,
}: {
  space: SpaceView["state"]["id"];
  area: AreaView;
  learning: SpaceLearning;
  noted: ReadonlySet<string>;
  selected: string | null;
  onIdea(idea: IdeaId): void;
  /** The first idea's button, which the focus is put on when the area's opening ends. */
  firstIdea: RefObject<HTMLButtonElement | null>;
}) {
  const ws = useWorkspace();
  return (
    <ul aria-label="Ideas" className="mb-2 ml-[17px] mr-2 border-l border-line pl-2">
      {area.ideas.map((i) => {
        const standing = standingFor(how, i.id);
        const mine = how.ideas.get(i.id);
        const second = [i.afterThis, ...progressWords(how, i.id)].filter(Boolean).join(" · ");
        const word = standingWord(standing);
        const isNext = standing.next;
        const hasNote = noted.has(i.id);
        return (
          <li
            key={i.id}
            data-idea-row={i.id}
            data-standing={isNext ? "next" : standing.level}
            className={cx(
              "group flex items-center rounded-row hover:bg-hover",
              selected === i.id ? "bg-hover shadow-[inset_2px_0_0_var(--sage)]" : isNext && "bg-selected",
            )}
          >
            <button
              ref={i === area.ideas[0] ? firstIdea : undefined}
              type="button"
              aria-label={i.title}
              aria-description={`${word}${mine?.worthRevisiting ? ` · ${WORTH_REVISITING.toLowerCase()}` : ""}`}
              data-idea-chip={i.id}
              onClick={() => onIdea(i.id)}
              className={cx(
                "flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-row pl-3 pr-2",
                "text-left focus-visible:-outline-offset-2",
              )}
            >
              <Mark standing={standing} size={16} />
              <span className={cx("max-w-[60%] shrink-0 truncate text-body", isNext && "font-semibold")}>
                {i.title}
              </span>
              <span title={second || undefined} className="min-w-0 flex-1 truncate text-small text-faint">
                {second}
              </span>
              {mine?.worthRevisiting && (
                <span className="shrink-0 rounded-full bg-hover px-1.5 text-tiny text-amber">{WORTH_REVISITING}</span>
              )}
              {/* New, the most common, says nothing: the words left are the ones worth seeing. */}
              <span
                className="flex w-[72px] shrink-0 items-center justify-end text-tiny font-medium"
                style={{ color: isNext ? undefined : STANDING_COLOUR[standing.level] }}
              >
                {/* Next must be found at a glance: a solid ink pill, the strongest thing in the list. */}
                {isNext ? (
                  <span className="whitespace-nowrap rounded-full bg-ink px-2 py-0.5 font-semibold text-page">
                    {word}
                  </span>
                ) : standing.level === "new" ? null : (
                  word
                )}
              </span>
            </button>
            <Button
              variant="quiet"
              icon
              className={cx(
                "mr-1",
                !hasNote &&
                  "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100",
              )}
              title={hasNote ? "Open its note" : "Add a note"}
              aria-label={hasNote ? `Open the note of ${i.title}` : `Add a note to ${i.title}`}
              onClick={() => void ws.notes.add(space, i.id)}
            >
              {hasNote ? <NotebookText className="size-3.5 text-soft" /> : <NotebookPen className="size-3.5" />}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
