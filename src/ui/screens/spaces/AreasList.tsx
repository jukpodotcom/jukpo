/**
 * The Space's areas as one card of ruled rows, every area drawn the same way so the list scans
 * as one: a lead glyph (the fold of an opened area, the work mark while it is drafted, a dashed
 * circle while it is not opened), its name and what it covers, how it stands ("6 ideas ·
 * 2 learning", "Not opened", the draft's step), and its one action (⋯, or Open) in a fixed slot.
 * The area holding the Next idea has an ink dot. An opened area is folded until the learner
 * unfolds it; the area holding the Next idea, the one the page was sent to, and one just opened
 * start unfolded. Its ideas hang under it in the same card, one line each (mark, name, its line),
 * and only the standings worth reading are written: Next (a solid ink pill on a row raised in the neutral hover shade:
 * where to start; no warm colour, which read as wrong),
 * Learning and the sage levels; New, the default, is left to the mark and to the row's description
 * for a screen reader. The note action is an icon that shows on hover or focus; an idea that has a
 * note always shows it. While the model drafts an area's ideas the row shows its
 * steps (Reading area, Drafting ideas · n so far, Saving ideas), the ideas arriving and Cancel;
 * if that fails, why, with Try again and Cancel. What is shown while it works is the
 * workspace's (`useWork().opening`), so leaving the page and coming back finds the draft still arriving.
 *
 * The learner's own: a quiet "Add an area" at the list's foot (the new area is opened at once, and the focus follows
 * its draft as Open's does), and "Add an idea…" in an opened area's menu (its key points are drafted under the area's
 * ideas, with Cancel, a failure's Try again, and the focus on the new idea when it lands; `useWork().adding`). A name
 * the
 * model tidied says so under the area's row, or under the area's ideas for an idea, with Keep (`TidiedNote`).
 */
import { ChevronRight, CircleDashed, MoreHorizontal, NotebookPen, NotebookText, Plus, Scissors } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  ADD_LIMITS,
  levelGroup,
  newIdeaProblem,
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
import { Steps } from "../../components/Marks";
import { cx } from "../../components/cx";
import { ThinkingNotes } from "../../components/ThinkingNotes";
import { useNoted } from "../../notes/useNotebook";
import { Mark, nextOf, progressWords, standingFor, standingWord, STANDING_COLOUR } from "../../components/Standing";
import { ADDING, WAITING, WORTH_REVISITING } from "../../app/words";
import { AddDialog } from "./AddDialog";
import { TidiedNote } from "./TidiedNote";
import type { SpaceLearning } from "../../../core";
import { ModelLink } from "../../components/ModelLink";
import { WorkMark } from "../../components/WorkMark";
import { useWork, useWorkspace } from "../../app/workspace";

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
  // An area that is gone (split, merged) is forgotten.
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
  const job = useWork((w) => w.opening[area.id]);
  const id = isIdOf("a", area.id) ? area.id : null;
  const isOpened = area.ideas.length > 0;
  const phase = job?.phase ?? null;
  // How the learner left this area wins over the page's default; where the page was sent wins over both.
  const [folded, setFolded] = useState(() => {
    if (focused) return false;
    const left = ws.spaceViews.get(space).areas[area.id];
    return left === undefined ? !unfolded : !left;
  });
  const toggle = () => {
    setFolded(!folded);
    ws.spaceViews.setAreaOpen(space, area.id, folded);
  };
  const groupOf = (i: AreaView["ideas"][number]) => levelGroup(how.ideas.get(i.id)?.level ?? "new");
  const holding = area.ideas.filter((i) => groupOf(i) === "holding").length;
  const learning = area.ideas.filter((i) => groupOf(i) === "learning").length;

  // An area that has just been opened shows its ideas (adjusting state while rendering, as React advises).
  const [was, setWas] = useState(isOpened);
  if (was !== isOpened) {
    setWas(isOpened);
    if (isOpened) setFolded(false);
  }
  // The page sent here (a search result, "Open in its area") unfolds it.
  const [sent, setSent] = useState(focused);
  if (sent !== focused) {
    setSent(focused);
    if (focused) setFolded(false);
  }

  // Where the focus goes, after the learner opens, stops or retries: the button they pressed is replaced, and it must
  // not leave the focus on nothing.
  const acted = useRef(fresh);
  const stopping = useRef(false);
  const stop = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!acted.current) return;
    if (phase === "drafting" || phase === "queued") stop.current?.focus();
    else if (phase === "failed") retry.current?.focus();
    else if (phase === null) {
      // Ended by Stop: back to Open. Ended by finishing: to the first idea, once the page has read the Space again and
      // shows it (until then, wait).
      if (stopping.current) open.current?.focus();
      else if (isOpened) chip.current?.focus();
      else return;
      acted.current = false;
      stopping.current = false;
    }
  }, [phase, isOpened]);
  const start = () => {
    if (id === null) return;
    acted.current = true;
    void ws.work.openArea(space, id);
  };
  const cancel = () => {
    if (id === null) return;
    stopping.current = true;
    ws.work.stopOpening(id);
  };

  // An idea the learner adds: its draft under the ideas, and where the focus goes as it moves on (as for opening,
  // above).
  const adding = useWork((w) => w.adding[area.id]);
  const [addOpen, setAddOpen] = useState(false);
  /** The idea just added, until the page shows it and it has the focus. */
  const landed = useRef<IdeaId | null>(null);
  const addActed = useRef(false);
  const addStop = useRef<HTMLButtonElement>(null);
  const addRetry = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const addPhase = adding?.phase ?? null;
  useEffect(() => {
    if (!addActed.current) return;
    if (addPhase === "drafting") addStop.current?.focus();
    else if (addPhase === "failed") addRetry.current?.focus();
    else if (addPhase === null && landed.current === null) {
      // Ended by Cancel, or by a failure put away: back to the area's menu.
      menu.current?.focus();
      addActed.current = false;
    }
  }, [addPhase]);
  // The new idea takes the focus once the page shows it (which may be before or after the store says which it is).
  const focusLanded = () => {
    // Asked of the page, not of this render's props: the answer may come after the last render.
    const chip =
      landed.current === null
        ? null
        : document.querySelector<HTMLElement>(`[data-idea-chip="${CSS.escape(landed.current)}"]`);
    if (!chip) return;
    chip.focus();
    addActed.current = false;
    landed.current = null;
  };
  useEffect(focusLanded);
  const addIdea = (go: Promise<IdeaId | null>) => {
    addActed.current = true;
    setFolded(false);
    ws.spaceViews.setAreaOpen(space, area.id, true);
    void go.then((idea) => {
      if (idea === null) return;
      landed.current = idea;
      focusLanded();
    });
  };
  const stopAdding = () => {
    if (id !== null) ws.work.stopIdea(id);
  };

  const steps = ["Reading area", "Drafting ideas", "Saving ideas"];
  const step = phase === "writing" ? 2 : phase === "drafting" ? (job && job.ideas.length > 0 ? 1 : 0) : -1;

  const hasNext = isOpened && !job && area.ideas.some((i) => how.nextNew === i.id);
  const state =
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

  return (
    <li
      data-area={area.id}
      data-state={job ? job.phase : isOpened ? "opened" : "closed"}
      data-focused={focused || undefined}
      ref={(el) => {
        if (focused && el) el.scrollIntoView?.({ block: "nearest" });
      }}
    >
      {/* One anatomy for every area: what it is (a fold, a draft at work, or not opened yet), its name
         and goal, how it stands, its one action. */}
      <div
        className={cx(
          "relative grid grid-cols-[16px_minmax(0,1fr)_auto_44px] items-center gap-x-3 py-2 pl-2.5 pr-3",
          isOpened && !job && "hover:bg-hover",
        )}
      >
        {isOpened && !job ? (
          // The whole row folds and unfolds: the button's hit area covers it, under the row's own controls.
          <button
            type="button"
            aria-expanded={!folded}
            aria-label={`${folded ? "Show" : "Hide"} the ideas of ${area.title}`}
            onClick={toggle}
            className={cx(
              "flex size-4 items-center justify-center rounded-chip text-faint",
              "after:absolute after:inset-0 after:content-[''] hover:text-ink",
              "focus-visible:outline-none focus-visible:after:outline-2",
              "focus-visible:after:-outline-offset-2",
              "focus-visible:after:outline-focus",
            )}
          >
            <ChevronRight aria-hidden className={cx("size-3.5 transition-transform", !folded && "rotate-90")} />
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
              {state}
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
                <DropdownMenu.Item
                  icon={<Plus className="size-3.5" />}
                  disabled={addPhase === "drafting" || addPhase === "writing"}
                  onSelect={() => setAddOpen(true)}
                >
                  {ADDING.idea.open}
                </DropdownMenu.Item>
                {/* Not while an idea is being added: the area it goes into must stay as it is. */}
                {area.ideas.length > 1 && addPhase !== "drafting" && addPhase !== "writing" && (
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
            <Button ref={open} variant="quiet" aria-label={`Open area ${area.title}`} onClick={start}>
              Open
            </Button>
          )}
        </div>
        {id !== null && (
          <AddDialog
            open={addOpen}
            words={ADDING.idea}
            subtitle={area.title}
            limits={ADD_LIMITS.idea}
            cancel={ADDING.cancel}
            returnTo={menu}
            afterAdd={() => {
              const draft = addStop.current ?? addRetry.current;
              if (draft) draft.focus();
              else focusLanded();
            }}
            onAdd={(name, line) => {
              const problem = newIdeaProblem(view.state, name);
              if (problem !== null) return problem;
              addIdea(ws.work.addIdea(space, id, { title: name, about: line }));
              return null;
            }}
            onClose={() => setAddOpen(false)}
          />
        )}
      </div>

      {!job && id !== null && (
        <TidiedNote id={id} title={area.title} className={cx(INDENT, "-mt-1 mb-2.5 flex flex-col gap-1")} />
      )}

      {(phase === "drafting" || phase === "queued" || phase === "writing") && (
        <div className={cx(INDENT, "mb-3 flex flex-col gap-3")}>
          {phase !== "queued" && (
            <Steps
              className="text-small"
              labels={steps}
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
              <Button ref={stop} variant="quiet" aria-label={`Stop drafting ${area.title}`} onClick={cancel}>
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}

      {job?.phase === "failed" && job.error && (
        <div className={cx(INDENT, "mb-3 flex flex-col gap-2")}>
          <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">
            Jukpo could not open this area
          </p>
          <p role="alert" data-testid="area-error" className="text-small text-danger">
            {job.error.message} <ModelLink error={job.error} />
          </p>
          <div className="flex gap-2">
            <Button ref={retry} variant="primary" aria-label={`Retry ${area.title}`} onClick={start}>
              Try again
            </Button>
            <Button onClick={cancel}>Cancel</Button>
          </div>
        </div>
      )}

      {!job && isOpened && !folded && (
        // The ideas in the same card, one line each, on a guide from the area's fold.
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
                  ref={i === area.ideas[0] ? chip : undefined}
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
                    <span className="shrink-0 rounded-full bg-hover px-1.5 text-tiny text-amber">
                      {WORTH_REVISITING}
                    </span>
                  )}
                  {/* New, the most common, says nothing: the words left are the ones worth seeing. */}
                  <span
                    className="flex w-[72px] shrink-0 items-center justify-end text-tiny font-medium"
                    style={{ color: isNext ? undefined : STANDING_COLOUR[standing.level] }}
                  >
                    {/* Next is the one word that must be found at a glance: a solid ink pill, the
                       strongest thing in the list, and no colour. */}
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
      )}

      {!job &&
        area.ideas.map((i) => (
          <TidiedNote key={i.id} id={i.id} title={i.title} className={cx(INDENT, "-mt-1 mb-3 flex flex-col gap-1")} />
        ))}

      {adding && !job && (
        <div data-adding-idea={adding.phase} className={cx(INDENT, "mb-3 flex flex-col gap-2")}>
          {adding.phase === "failed" ? (
            <>
              <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{ADDING.idea.failed}</p>
              <p className="text-small text-soft">“{adding.title}”</p>
              <p role="alert" data-testid="adding-error" className="text-small text-danger">
                {adding.error?.message} {adding.error && <ModelLink error={adding.error} />}
              </p>
              <div className="flex gap-2">
                <Button
                  ref={addRetry}
                  variant="primary"
                  aria-label={`Retry ${adding.title}`}
                  onClick={() => {
                    if (id !== null) addIdea(ws.work.retryIdea(id));
                  }}
                >
                  Try again
                </Button>
                <Button onClick={stopAdding}>{ADDING.cancel}</Button>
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
                {adding.phase === "writing" ? ADDING.idea.saving(adding.title) : ADDING.idea.drafting(adding.title)}
              </p>
              <p className="text-small text-faint">{ADDING.waiting}</p>
              <ThinkingNotes thoughts={adding.phase === "drafting" ? adding.thoughts : undefined} />
              {adding.keyPoints.length > 0 && (
                <ul aria-label={ADDING.idea.keyPointsSoFar} className="flex flex-col border-l border-line">
                  {adding.keyPoints.map((k, n) => (
                    <li key={n} data-arriving-point="" className="py-1 pl-3 text-body text-soft">
                      {k}
                    </li>
                  ))}
                </ul>
              )}
              {adding.phase === "drafting" && (
                <div>
                  <Button
                    ref={addStop}
                    variant="quiet"
                    aria-label={`Stop drafting ${adding.title}`}
                    onClick={stopAdding}
                  >
                    {ADDING.cancel}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}
