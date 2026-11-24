/**
 * The Space's areas as one card of ruled rows. An opened area is folded to a line (its name
 * and how its ideas stand) until the learner unfolds it; the area holding the Next idea, the
 * one the page was sent to, and one just opened start unfolded. An area not opened shows its
 * description and a quiet "Open". While the model drafts an area's ideas the row shows its
 * steps (Reading area, Drafting ideas · n so far, Saving ideas), the ideas arriving and Cancel;
 * if that fails, why, with Try again and Cancel. What is shown while it works is the
 * workspace's (`useWork().opening`), so leaving the page and coming back finds the draft still arriving.
 */
import { Loader2, MoreHorizontal, Scissors } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AreaId, AreaView, SpaceView } from "../../../core";
import { Button } from "../../components/Button";
import { Panel } from "../../components/Card";
import { DropdownMenu } from "../../components/Menu";
import { Steps } from "../../components/Marks";
import { cx } from "../../components/cx";
import { ThinkingNotes } from "../../components/ThinkingNotes";
import { useNoted } from "../../notes/useNotebook";
import { Mark, nextOf, standingFor, standingWord, STANDING_COLOUR } from "../../components/Standing";
import { cardsLeft, rememberedFor, WAITING, WORTH_REVISITING } from "../../app/words";
import type { SpaceLearning } from "../../../core";
import { ModelLink } from "../../components/ModelLink";
import { useWork, useWorkspace } from "../../app/workspace";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function AreasList({ view, focus, selected, onIdea }: { view: SpaceView; focus: string | null; selected: string | null; onIdea(idea: string): void }) {
  const { state } = view;
  const opened = state.areas.filter((a) => a.ideas.length > 0).length;
  const ideas = state.areas.reduce((n, a) => n + a.ideas.length, 0);
  const upNext = nextOf(state, view.learning);
  const noted = useNoted(state.id);
  const ws = useWorkspace();
  const ids = state.areas.map((a) => a.id).join("|");
  // An area that is gone (split, merged) is forgotten.
  useEffect(() => ws.spaceViews.keepAreas(state.id, ids === "" ? [] : ids.split("|")), [ws, state.id, ids]);
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex h-6 items-center justify-between gap-3">
        <h2 className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Areas</h2>
        <p className="text-tiny text-faint">
          <span data-testid="areas-summary">
            {plural(state.areas.length, "area")} · {opened} opened
          </span>{" "}
          · {plural(ideas, "idea")}
        </p>
      </div>
      <Panel>
        <ol aria-label="Areas" className="divide-y divide-line">
          {state.areas.map((area) => (
            <AreaRow key={area.id} space={state.id} area={area} learning={view.learning} unfolded={focus === area.id || upNext?.area.id === area.id} focused={focus === area.id} selected={selected} onIdea={onIdea} noted={noted} />
          ))}
        </ol>
      </Panel>
    </div>
  );
}

function AreaRow({ space, area, learning: how, unfolded, focused, selected, onIdea, noted }: { noted: ReadonlySet<string>; space: SpaceView["state"]["id"]; area: AreaView; learning: SpaceLearning; unfolded: boolean; focused: boolean; selected: string | null; onIdea(idea: string): void }) {
  const ws = useWorkspace();
  const job = useWork((w) => w.opening[area.id]);
  const id = area.id as AreaId;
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
  const levelOf = (i: AreaView["ideas"][number]) => how.ideas.get(i.id)?.level;
  const holding = area.ideas.filter((i) => levelOf(i) === "holding" || levelOf(i) === "mastered").length;
  const learning = area.ideas.filter((i) => levelOf(i) === "learning" || levelOf(i) === "learned").length;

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

  // Where the focus goes, after the learner opens, stops or retries: the button they pressed is replaced, and it must not leave the focus on nothing.
  const acted = useRef(false);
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
      // Ended by Stop: back to Open. Ended by finishing: to the first idea, once the page has read the Space again and shows it (until then, wait).
      if (stopping.current) open.current?.focus();
      else if (isOpened) chip.current?.focus();
      else return;
      acted.current = false;
      stopping.current = false;
    }
  }, [phase, isOpened]);
  const start = () => {
    acted.current = true;
    void ws.work.openArea(space, id);
  };
  const cancel = () => {
    stopping.current = true;
    ws.work.stopOpening(id);
  };

  const steps = ["Reading area", "Drafting ideas", "Saving ideas"];
  const step = phase === "writing" ? 2 : phase === "drafting" ? (job && job.ideas.length > 0 ? 1 : 0) : -1;

  return (
    <li
      data-area={area.id}
      data-state={job ? job.phase : isOpened ? "opened" : "closed"}
      data-focused={focused || undefined}
      ref={(el) => {
        if (focused && el) el.scrollIntoView?.({ block: "nearest" });
      }}
      className={cx("border-l-2", focused ? "border-l-sage bg-hover" : "border-l-transparent")}
    >
      <div className="flex items-center gap-2.5 px-4 py-2.5">
        {isOpened && !job ? (
          <button type="button" aria-expanded={!folded} aria-label={`${folded ? "Show" : "Hide"} the ideas of ${area.title}`} onClick={toggle} className="-ml-1 flex size-5 shrink-0 items-center justify-center rounded-chip text-faint hover:text-ink">
            <span aria-hidden className="text-small leading-none">{folded ? "▸" : "▾"}</span>
          </button>
        ) : (
          <span className="size-3.5 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="text-body font-semibold">{area.title}</h3>
          {area.afterThis && !isOpened && !job && <p className="mt-0.5 text-small text-faint">{area.afterThis}</p>}
        </div>
        <p className="shrink-0 text-tiny text-faint">
          <span data-testid="area-status" role="status" aria-live="polite">
            {job?.phase === "queued" ? "Waiting for the area before it…" : job?.phase === "drafting" ? "Drafting its ideas…" : job?.phase === "writing" ? "Saving its ideas…" : job?.phase === "failed" ? "Could not be opened" : isOpened ? plural(area.ideas.length, "idea") : "Not opened"}
          </span>
          {isOpened && !job && holding > 0 && ` · ${holding} holding`}
          {isOpened && !job && learning > 0 && ` · ${learning} learning`}
        </p>
        {area.id !== "unsorted" && isOpened && !job && area.ideas.length > 1 && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button variant="quiet" icon aria-label={`Actions for ${area.title}`}>
                <MoreHorizontal className="size-3.5" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end">
              <DropdownMenu.Item icon={<Scissors className="size-3.5" />} onSelect={() => void ws.splits.propose(space, { kind: "splitArea", area: id })}>
                Split this area…
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        )}
        {area.id !== "unsorted" && !isOpened && !job && (
          <Button ref={open} variant="quiet" aria-label={`Open area ${area.title}`} onClick={start}>
            Open
          </Button>
        )}
      </div>

      {(phase === "drafting" || phase === "queued" || phase === "writing") && (
        <div className="mx-4 mb-3 ml-[42px] flex flex-col gap-3">
          {phase !== "queued" && (
            <Steps className="text-small" labels={steps} step={step} note={job ? { at: 1, text: `${job.ideas.length} so far` } : undefined} />
          )}
          <p className="text-small text-faint">{WAITING.openArea}</p>
          <ThinkingNotes thoughts={phase === "drafting" ? job?.thoughts : undefined} />
          {job && job.ideas.length > 0 && (
            <ul aria-label="Ideas arriving" className="flex list-disc flex-col gap-1.5 rounded-row border border-line bg-recessed py-2.5 pl-8 pr-3 text-body shadow-well marker:text-faint">
              {job.ideas.map((i, n) => (
                <li key={n} data-arriving-idea="" className="text-soft">
                  <span className="text-ink">{i.title}</span>
                  {i.afterThis && <span className="block text-small text-faint">{i.afterThis}</span>}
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
            {phase === "writing" && <Loader2 className="size-3.5 animate-spin text-faint" aria-hidden="true" />}
          </div>
        </div>
      )}

      {job?.phase === "failed" && job.error && (
        <div className="mx-4 mb-3 ml-[42px] flex flex-col gap-2">
          <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Jukpo could not open this area</p>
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
        <ul aria-label="Ideas" className="mx-4 mb-3 divide-y divide-line overflow-hidden rounded-row border border-line bg-recessed shadow-well">
          {area.ideas.map((i) => {
            const standing = standingFor(how, i.id);
            const mine = how.ideas.get(i.id);
            const second = [i.afterThis, mine?.lesson ? cardsLeft(mine.lesson) : null, mine?.rememberedFor ? rememberedFor(mine.rememberedFor) : null].filter(Boolean).join(" · ");
            return (
              <li key={i.id} className={cx("flex items-center", selected === i.id && "border-l-2 border-l-sage bg-hover")}>
                <button ref={i === area.ideas[0] ? chip : undefined} type="button" aria-label={i.title} aria-description={`${standingWord(standing)}${mine?.worthRevisiting ? ` · ${WORTH_REVISITING.toLowerCase()}` : ""}`} data-idea-chip={i.id} onClick={() => onIdea(i.id)} className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left hover:bg-hover">
                  <Mark standing={standing} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body">{i.title}</span>
                    {second && <span className="block truncate text-tiny text-faint">{second}</span>}
                  </span>
                  <span className="shrink-0 text-tiny font-medium" style={{ color: STANDING_COLOUR[standing.level] }}>
                    {standingWord(standing)}
                  </span>
                  {mine?.worthRevisiting && <span className="shrink-0 rounded-full bg-hover px-1.5 text-tiny text-amber">{WORTH_REVISITING}</span>}
                </button>
                <Button variant="quiet" className="mr-2" aria-label={noted.has(i.id) ? `Open the note of ${i.title}` : `Add a note to ${i.title}`} onClick={() => void ws.addNote(space, i.id)}>
                  {noted.has(i.id) ? "Note" : "Add a note"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
