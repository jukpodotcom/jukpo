/**
 * History's page (the route `{ page: "history" }`): one Space's, opened from its page, or every Space's,
 * opened from Home. At the top a switch (All · Answers · Changes) and the activity grid, whose days pick
 * one day to show alone (a chip with × puts every day back, as does picking the same day again); under
 * them the lines, a month heading where each month begins, each day on the left and its lines on a rule
 * beside it, newest first, a page of days at a time with "Show earlier" at the foot.
 *
 * An answer is a row of its own: the idea, the kind of question, how it went in words (never coloured by
 * the result, no score), its time, and the learner's own words under it (the first line, with "more").
 * A row whose idea can be opened opens it, and that idea's page offers Back to here: the filter is the
 * route's, and the page count and scroll are kept here for that one return. Across Spaces each line
 * shows its Space's tile and name.
 *
 * What each line says, which lines a page holds and where months begin are the core's (history.ts,
 * timeline.ts); this only sets them out.
 */
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  CircleHelp,
  FolderPlus,
  GitFork,
  GitMerge,
  Palette,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  activityOf,
  timelineOf,
  HISTORY_SHOWS,
  type HistoryEntry,
  type HistoryKind,
  type HistoryRead,
  type HistoryRoute,
  type HistoryShow,
} from "../../../core";
import { Button } from "../../components/Button";
import { Segmented } from "../../components/Controls";
import { cx } from "../../components/cx";
import { Frame } from "../../components/Page";
import { useHistory } from "../../app/useRead";
import { useSnapshot, useWorkspace } from "../../app/workspace";
import { HISTORY, WORDS } from "../../app/words";
import { colourVar, SpaceTile } from "../../style/SpaceTile";
import { ActivityGrid } from "./graph/Activity";
import { longDay, monthName, shortDay, timeOf } from "./graph/days";

const ICONS: Record<HistoryKind, typeof Plus> = {
  created: Sparkles,
  renamed: Pencil,
  style: Palette,
  area: FolderPlus,
  opened: BookOpen,
  idea: Plus,
  removed: Trash2,
  merged: GitMerge,
  split: GitFork,
  deleted: Trash2,
  archived: Archive,
  unarchived: ArchiveRestore,
  answer: CircleHelp,
};
const CHOICES = HISTORY_SHOWS.map((id) => ({ id, label: HISTORY.shows[id] }));

/**
 * Where History was left when one of its rows opened an idea, by the route it was left at; taken by the visit that
 * comes back to that route.
 */
const left = new Map<string, { pages: number; top: number }>();
const keyOf = (r: HistoryRoute) => `${r.space ?? "all"}|${r.day ?? ""}|${r.show}`;

export function HistoryPage() {
  const route = useSnapshot().route;
  if (route.page !== "history") return null;
  return <Body key={route.space ?? "all"} route={route} />;
}

function Body({ route }: { route: HistoryRoute }) {
  const ws = useWorkspace();
  const read = useHistory(route.space);
  const [back] = useState(() => {
    const kept = left.get(keyOf(route)) ?? null;
    left.delete(keyOf(route));
    return kept;
  });
  const [pages, setPages] = useState(back?.pages ?? 1);
  // A new filter starts again at its first page.
  const filter = `${route.day}|${route.show}`;
  const [shownFor, setShownFor] = useState(filter);
  if (shownFor !== filter) {
    setShownFor(filter);
    setPages(1);
  }
  const body = useRef<HTMLDivElement>(null);
  const top = useRef(0);
  const timeline = useMemo(
    () => (read ? timelineOf(read.entries, { show: route.show, day: route.day, pages }) : null),
    [read, route.show, route.day, pages],
  );
  const activity = useMemo(() => (read ? activityOf(read.entries) : []), [read]);

  // Coming back from an idea: the scroll it was left at, once the lines are there to scroll.
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!back || restored.current || !timeline || !body.current) return;
    body.current.scrollTop = back.top;
    restored.current = true;
  }, [back, timeline]);

  const space = route.space ? read?.spaces.get(route.space) : undefined;
  const go = (change: Partial<HistoryRoute>) => ws.navigation.go({ ...route, ...change });
  const open = (e: HistoryEntry) => {
    if (!e.answer?.idea) return;
    left.set(keyOf(route), { pages, top: top.current });
    ws.navigation.go({ page: "idea", space: e.space, idea: e.answer.idea, back: route });
  };

  return (
    <Frame
      title={route.space ? (space?.title ?? "") : WORDS.home}
      testId="history-title"
      onTitle={() => ws.navigation.go(route.space ? { page: "space", space: route.space } : { page: "home" })}
      after={
        <>
          <span aria-hidden className="text-faint">
            ›
          </span>
          <span className="text-title font-semibold">{HISTORY.title}</span>
        </>
      }
    >
      <div
        ref={body}
        data-testid="page-body"
        onScroll={(e) => (top.current = e.currentTarget.scrollTop)}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex w-full max-w-[var(--content-width)] flex-col gap-5 px-8 pb-14 pt-7">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented<HistoryShow>
              label={HISTORY.switchLabel}
              value={route.show}
              onChange={(show) => go({ show })}
              choices={CHOICES}
            />
            <span className="flex-1" />
            {route.day && (
              <span
                data-testid="history-day"
                className={cx(
                  "inline-flex h-6 items-center gap-1 rounded-chip border border-edge",
                  "pl-2 pr-0.5 text-small text-ink",
                )}
              >
                {longDay(route.day)}
                <button
                  type="button"
                  aria-label={HISTORY.showEveryDay}
                  title={HISTORY.showEveryDay}
                  onClick={() => go({ day: null })}
                  className={cx(
                    "flex size-5 items-center justify-center rounded-chip text-faint",
                    "hover:bg-hover hover:text-ink",
                  )}
                >
                  <X className="size-3" />
                </button>
              </span>
            )}
          </div>
          {read && (
            <ActivityGrid
              days={activity}
              today={read.today}
              colour={space ? colourVar(space.colour) : undefined}
              label={
                route.space
                  ? "This Space's answers and changes over the last 52 weeks: pick a day to show it alone"
                  : "Answers and changes over the last 52 weeks: pick a day to show it alone"
              }
              picked={route.day}
              onPick={(day) => go({ day: route.day === day ? null : day })}
            />
          )}
          {!read || !timeline ? (
            <p className="text-body text-soft">{HISTORY.reading}</p>
          ) : read.entries.length === 0 ? (
            <p className="text-body text-soft">{HISTORY.empty}</p>
          ) : !timeline.any ? (
            <p className="text-body text-soft">{route.day ? HISTORY.emptyDay : HISTORY.emptyShow}</p>
          ) : (
            <Lines timeline={timeline} spaces={route.space ? null : read.spaces} onOpen={open} />
          )}
          {timeline?.more && (
            <div className="flex justify-center">
              <Button variant="secondary" onClick={() => setPages((p) => p + 1)}>
                {HISTORY.showEarlier}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Frame>
  );
}

/**
 * The months, newest first, each with its days: the day on the left, its lines on a rule beside it. `spaces` is set
 * across Spaces, to show each line's.
 */
function Lines({
  timeline,
  spaces,
  onOpen,
}: {
  timeline: NonNullable<ReturnType<typeof timelineOf>>;
  spaces: HistoryRead["spaces"] | null;
  onOpen(e: HistoryEntry): void;
}) {
  return (
    <div data-testid="history" className="flex flex-col">
      {timeline.months.map((m) => (
        <section key={m.month} data-month={m.month} aria-label={monthName(m.month)} className="flex flex-col">
          <h2
            className={cx(
              "border-b border-line pb-1.5 pt-4 text-eyebrow font-semibold uppercase",
              "tracking-wide text-faint",
            )}
          >
            {monthName(m.month)}
          </h2>
          {m.days.map((d) => (
            <section key={d.day} data-day={d.day} aria-label={longDay(d.day)} className="flex gap-4 py-3.5">
              <h3 className="w-[104px] shrink-0 text-body font-medium">{shortDay(d.day)}</h3>
              <ol className="relative flex min-w-0 flex-1 flex-col gap-3 border-l border-line pl-5">
                {d.entries.map((e) => (
                  <li key={`${e.space}:${e.id}`} data-history-kind={e.kind} className="relative">
                    <span
                      aria-hidden
                      className="absolute -left-[25px] top-[7px] size-2 rounded-full border border-soft bg-page"
                    />
                    {e.answer ? (
                      <AnswerRow e={e} answer={e.answer} space={spaces?.get(e.space)} onOpen={onOpen} />
                    ) : (
                      <ChangeRow e={e} space={spaces?.get(e.space)} />
                    )}
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </section>
      ))}
    </div>
  );
}

type Look = { readonly title: string; readonly icon: string | null; readonly colour: string | null } | undefined;

/**
 * The Space a line is in, across Spaces: its tile and name, narrow, and the first thing on the row to give up room (the
 * idea is what the row is about).
 */
function Where({ space }: { space: Look }) {
  if (!space) return null;
  return (
    <span
      data-testid="history-space"
      className="flex min-w-[18px] max-w-[140px] shrink-[100] items-center gap-1.5 text-small text-soft"
    >
      <SpaceTile space={space} size="sm" />
      <span className="min-w-0 truncate">{space.title}</span>
    </span>
  );
}

function ChangeRow({ e, space }: { e: HistoryEntry; space: Look }) {
  const Icon = ICONS[e.kind];
  return (
    <div className="flex items-center gap-3 text-body">
      <time className="w-11 shrink-0 text-small text-faint">{timeOf(e)}</time>
      <Icon className="size-3.5 shrink-0 text-faint" aria-hidden="true" />
      <span className="min-w-0 flex-1">{e.text}</span>
      {e.by === "model" && e.kind !== "opened" && (
        <span className="rounded-chip border border-line px-1.5 text-tiny text-faint">{HISTORY.drafted}</span>
      )}
      <Where space={space} />
    </div>
  );
}

/** Words longer than this, or of more than one line, are cut to their first line until "more". */
const SHORT = 140;

function AnswerRow({
  e,
  answer: a,
  space,
  onOpen,
}: {
  e: HistoryEntry;
  answer: NonNullable<HistoryEntry["answer"]>;
  space: Look;
  onOpen(e: HistoryEntry): void;
}) {
  const [whole, setWhole] = useState(false);
  const first = a.words.split("\n")[0] ?? "";
  const long = a.words.includes("\n") || a.words.length > SHORT;
  const head = (
    <>
      <time className="w-11 shrink-0 text-small text-faint">{timeOf(e)}</time>
      <CircleHelp className="size-3.5 shrink-0 text-faint" aria-hidden="true" />
      <span className="min-w-0 truncate font-medium">{a.title}</span>
      <span data-testid="answer-asked" className="shrink-0 rounded-chip border border-line px-1.5 text-tiny text-soft">
        {a.asked}
      </span>
      {a.result && (
        <span data-testid="answer-result" className="shrink-0 text-small text-soft">
          {a.result}
        </span>
      )}
      <span className="flex-1" />
    </>
  );
  return (
    <div data-answer className="flex flex-col gap-1">
      <div className="flex items-center gap-3">
        {a.idea ? (
          <button
            type="button"
            onClick={() => onOpen(e)}
            aria-label={`${a.title} · ${a.asked}${a.result ? ` · ${a.result}` : ""} · ${timeOf(e)}`}
            className={cx(
              "-mx-1.5 flex min-w-0 flex-1 items-center gap-3 rounded-control px-1.5",
              "text-left text-body hover:bg-hover focus-visible:outline-2",
            )}
          >
            {head}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3 text-body">{head}</div>
        )}
        <Where space={space} />
      </div>
      {a.words && (
        <div
          className={cx(
            "flex min-w-0 gap-x-2 pl-[calc(2.75rem+0.75rem)] text-small text-soft",
            whole ? "flex-col items-start" : "items-baseline",
          )}
        >
          <p
            data-testid="answer-words"
            className={cx("min-w-0", whole ? "whitespace-pre-wrap break-words" : "truncate")}
          >
            {whole ? a.words : first}
          </p>
          {long && (
            <button
              type="button"
              aria-expanded={whole}
              onClick={() => setWhole(!whole)}
              className="shrink-0 text-faint underline-offset-2 hover:text-ink hover:underline"
            >
              {whole ? HISTORY.less : HISTORY.more}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
