/**
 * The status/ folder is what the window says about model work: the activity
 * pill (this module), the Usage popover (UsagePanel) and what both read
 * (useModelWork, over the core's feed).
 *
 * The activity pill: what the model is doing, always there (quiet, "Nothing running", with a few leaves
 * a leaf or two behind it when `appearance.leaves` is on and motion is not reduced: still on learning screens), floating centred a little above the foot of the main pane. A breathing dot,
 * the line ("Writing the lesson for Vnodes"), the phase in words and one
 * clock, the model, and "+N" for the other calls running or waiting. Click or
 * Enter opens the list upwards: what runs for the learner and in the
 * background, what waits (a line that unfolds into each waiting call, in the
 * feed's words, with its Space when it is not the one on screen and why it
 * waits when the Space on screen goes first), what just finished (✓) and what
 * failed (its reason, and Try again where the core can start the work again),
 * and at its foot the Background work switch (the same setting as Settings ›
 * Model › Model work, `useWorkSettings`). When work the
 * learner asked for ends well, the pill says so briefly ("✓ Lesson ready ·
 * Vnodes") and fades. Never any prompt, reply or thought.
 *
 * Room: it floats over the pane's foot, a band always there (theme.css
 * `.pane-foot`), which every page's end padding scrolls clear of, so the pill
 * never covers what was not already under the band and nothing moves when it
 * appears. While it shows it sets `--pill-space` on the document, and the
 * window's notices (bottom right) rise by as much: a notice sits above the
 * pill, never under it. It stays one line however much runs; only a click
 * opens the list.
 *
 * One clock per wait: the seconds of a call whose wait the page itself shows
 * (the lesson of the idea on screen) are left to the page.
 *
 * Screen readers hear failures, and the start and end of what the learner
 * asked for, once each, politely; never the seconds. The pill's button has a
 * fixed name ("Model activity"), so its changing text is not its name.
 */
import * as Popover from "@radix-ui/react-popover";
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { resolveMotion, askedFor, canRetry, doneLine, endedBetween, shortModel, type ActivityView, type Route, type IdeaId, type ModelCall, type ProviderStatus, type QueuedCall, type SpaceId } from "../../../core";
import { Button } from "../../components/Button";
import { Switch } from "../../components/Controls";
import { useWorkSettings } from "../../app/useWorkSettings";
import { cx } from "../../components/cx";
import { core } from "../../app/core";
import { useSystemReducesMotion } from "../../app/systemMotion";
import { useSnapshot, useWorkspace } from "../../app/workspace";
import { ago, duration, useActivity, useInUse, useNow } from "./useModelWork";

const activity = core.models.activity;

/** How far the window's notices rise while the pill shows, so they sit above it. */
const PILL_SPACE = "52px";
/** How long "✓ Lesson ready" stays (its last fifth fades), and a failure's note. */
const DONE_MS = 3000;
const FAILED_MS = 6000;

const PHASE: Record<ModelCall["phase"], string> = { starting: "starting", thinking: "thinking", working: "working", writing: "writing" };

/** The call the pill names: the one for the idea on screen if any (what the learner waits for), else one asked for, else the longest running. */
const leading = (view: ActivityView, onScreen: IdeaId | undefined): ModelCall | null =>
  view.running.find((c) => onScreen !== undefined && c.about.idea === onScreen) ?? view.running.find((c) => askedFor(c, onScreen)) ?? view.running[0] ?? null;

/** The note after a call ended: done (what it brought) or failed. */
type Note = { readonly kind: "done" | "failed"; readonly call: ModelCall };

export function ActivityPill() {
  const { activityPill: on, leaves, reduceMotion } = useSnapshot().appearance;
  const reduced = resolveMotion(reduceMotion, useSystemReducesMotion());
  const route = useSnapshot().route;
  const onScreen = "idea" in route ? route.idea : undefined;
  const view = useActivity();
  const [open, setOpen] = useState(false);
  const note = useEndNote(onScreen);
  const working = view.running.length > 0;
  const [burst, setBurst] = useState(0);
  const was = useRef(false);
  useEffect(() => {
    // Work ending is a moment: leaves fall once (never on a learning screen, where nothing moves).
    if (was.current && !working && !learning(route)) setBurst((n) => n + 1);
    was.current = working;
  }, [working, route]);
  const idle = !working && note === null && !open;
  const shown = on;

  useEffect(() => {
    const root = document.documentElement;
    if (shown) root.style.setProperty("--pill-space", PILL_SPACE);
    else root.style.removeProperty("--pill-space");
    return () => void root.style.removeProperty("--pill-space");
  }, [shown]);

  return (
    <>
      {shown && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center">
          <Popover.Root open={open} onOpenChange={setOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                data-testid="activity-pill"
                data-state-working={working ? "yes" : "no"}
                aria-label="Model activity"
                className="pointer-events-auto flex h-8 max-w-[min(640px,calc(100%-32px))] whitespace-nowrap animate-[pill-in_200ms_ease-out] items-center gap-2.5 relative min-w-[176px] justify-center overflow-hidden rounded-full border border-line bg-card px-3.5 text-small shadow-float hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus data-[state=open]:bg-hover"
              >
                {idle && leaves && !reduced && <Leaves still={learning(route)} burst={burst} />}
                {/* An ending the learner should hear of is said for its moment, even while other work runs on. */}
                {note && !open ? <Ended note={note} /> : <Working view={view} onScreen={onScreen} open={open} />}
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content side="top" align="center" sideOffset={8} collisionPadding={8} data-testid="activity-list" aria-label="Model activity" className="z-50 flex max-h-[70vh] w-[460px] flex-col overflow-y-auto rounded-panel border border-line bg-card p-1.5 text-small shadow-float">
                <ActivityList view={view} onScreen={onScreen} spaceOnScreen={"space" in route ? route.space : undefined} />
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      )}
      <Announcer onScreen={onScreen} />
    </>
  );
}

/** Learning screens: an idea's lesson or questions, a sitting. Nothing moves there; the one place that decides it. */
const learning = (route: Route): boolean => route.page === "idea" || route.page === "sitting" || ("idea" in route && route.idea !== undefined);

const LEAF_PATH = { green: "M35,35.54 C20.58,29.73 14.2,17.72 19.04,5.52 C31.86,8.33 38.24,20.34 35,35.54 Z", coral: "M35,33.54 C31.76,18.34 38.14,6.33 50.96,3.52 C55.8,15.72 49.42,27.73 35,33.54 Z" } as const;
/** The few leaves of a finished piece of work: they fall once. */
const BURST = [
  { tone: "green", left: "22%", delay: "0s", dx: "8px", r1: "70deg" },
  { tone: "coral", left: "50%", delay: "1.4s", dx: "-10px", r1: "-60deg" },
  { tone: "green", left: "78%", delay: "2.8s", dx: "6px", r1: "90deg" },
] as const;

function Leaf({ tone, className, style }: { tone: "green" | "coral"; className: string; style?: CSSProperties }) {
  return (
    <svg viewBox={tone === "coral" ? "34 2 23 33" : "17 4 23 33"} className={className} style={style}>
      <path fill={tone === "coral" ? "#ff9e7d" : "#8fc39a"} d={LEAF_PATH[tone]} />
    </svg>
  );
}

/**
 * The mark's leaves, very faint, behind the idle text. Where the learner learns, one still leaf; elsewhere at most one
 * drifts down at a time (a new one every ~18 s), and when work has just ended (`burst` changes) three fall once first.
 * Pure CSS on transform and opacity: nothing runs but the compositor, and nothing is drawn when the pill is not idle.
 */
function Leaves({ still, burst }: { still: boolean; burst: number }) {
  return (
    <span aria-hidden data-testid="pill-leaves" data-mode={still ? "still" : "drift"} className="pointer-events-none absolute inset-0">
      {still ? (
        <Leaf tone="green" className="pill-leaf-still" />
      ) : (
        <>
          {burst > 0 && BURST.map((l, i) => <Leaf key={`${burst}-${i}`} tone={l.tone} className="pill-leaf pill-leaf-once" style={{ left: l.left, "--delay": l.delay, "--dx": l.dx, "--r0": "-15deg", "--r1": l.r1, "--o": 0.3 } as CSSProperties} />)}
          <Leaf tone="coral" className="pill-leaf pill-leaf-drift" style={{ left: "64%", "--dx": "-12px", "--r0": "25deg", "--r1": "-45deg", "--o": 0.22 } as CSSProperties} />
        </>
      )}
    </span>
  );
}

/** The pill while work runs (or while its list is open after it ended). */
function Working({ view, onScreen, open }: { view: ActivityView; onScreen: IdeaId | undefined; open: boolean }) {
  const now = useNow(true);
  const { statuses } = useInUse();
  const call = leading(view, onScreen) ?? view.recent[0];
  if (!call) return <span className="relative text-faint">Nothing running</span>;
  const more = view.running.length - 1 + view.queued.length;
  // The page shows its own clock for the wait on the idea it is about.
  const pageClock = onScreen !== undefined && call.about.idea === onScreen;
  return (
    <>
      <span aria-hidden className="size-2 shrink-0 animate-[pulse-check_2s_ease-in-out_infinite] rounded-full bg-sage" />
      <span data-testid="pill-line" className="min-w-0 truncate font-medium text-ink">
        {call.line}
      </span>
      <span data-testid="pill-phase" className="shrink-0 text-faint">
        {pageClock ? PHASE[call.phase] : `${PHASE[call.phase]} · ${duration(now - call.startedAt)}`}
      </span>
      {call.model && (
        <span data-testid="pill-model" className="hidden shrink-0 border-l border-line pl-2.5 text-soft sm:inline">
          {shortModel(statuses, call.model)}
        </span>
      )}
      {more > 0 && (
        <span data-testid="pill-more" className="shrink-0 rounded-full bg-hover px-1.5 text-tiny text-soft">
          +{more}
        </span>
      )}
      <span className="sr-only">{open ? "" : "Open the list of the model's work"}</span>
    </>
  );
}

/** The pill for a moment after work ends: "✓ Lesson ready · Vnodes", or what failed. */
function Ended({ note }: { note: Note }) {
  const failed = note.kind === "failed";
  return (
    <span data-testid="pill-ended" className={cx("flex min-w-0 items-center gap-2", !failed && "animate-[pill-done_3s_ease-in_forwards]")}>
      <span aria-hidden className={failed ? "text-danger" : "text-sage"}>
        {failed ? "!" : "✓"}
      </span>
      <span className="min-w-0 truncate font-medium text-ink">{failed ? `Couldn’t finish: ${note.call.line}` : doneLine(note.call)}</span>
      {!failed && note.call.about.name && <span className="truncate text-faint">{note.call.about.name}</span>}
    </span>
  );
}

/** The last call the learner asked for that ended (or any that failed), kept for a moment. */
function useEndNote(onScreen: IdeaId | undefined): Note | null {
  const [note, setNote] = useState<Note | null>(null);
  const screen = useRef(onScreen);
  useEffect(() => {
    screen.current = onScreen;
  }, [onScreen]);
  useEffect(() => {
    let before = activity.view();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = activity.subscribe(() => {
      const view = activity.view();
      const ended = endedBetween(before, view);
      before = view;
      const last = [...ended].reverse().find((c) => c.outcome?.kind === "failed" || (c.outcome?.kind === "done" && askedFor(c, screen.current)));
      if (!last) return;
      const kind = last.outcome?.kind === "failed" ? "failed" : "done";
      setNote({ kind, call: last });
      clearTimeout(timer);
      timer = setTimeout(() => setNote(null), kind === "failed" ? FAILED_MS : DONE_MS);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, []);
  return note;
}

function ActivityList({ view, onScreen, spaceOnScreen }: { view: ActivityView; onScreen: IdeaId | undefined; spaceOnScreen: SpaceId | undefined }) {
  const ws = useWorkspace();
  const now = useNow(true);
  const { statuses } = useInUse();
  const lead = leading(view, onScreen);
  const count = view.running.length + view.queued.length;
  const recent = view.recent.filter((c) => c.outcome?.kind !== "stopped");
  return (
    <>
      <div className="flex items-center gap-2 px-2.5 pb-1.5 pt-1.5">
        <span aria-hidden className={cx("size-2 rounded-full", count > 0 ? "animate-[pulse-check_2s_ease-in-out_infinite] bg-sage" : "bg-edge")} />
        <span className="flex-1 font-semibold text-ink">{count === 0 ? "Nothing running now" : count === 1 ? "Working on 1 thing" : `Working on ${count} things`}</span>
        {lead?.model && <span className="text-tiny text-faint">{shortModel(statuses, lead.model)}</span>}
      </div>
      {count + recent.length === 0 && <p className="px-2.5 pb-2 text-faint">What the model writes, checks and grades shows here while it happens, background work too.</p>}
      <ul>
        {view.running.map((call) => (
          <Row key={call.id} call={call} mark={<span aria-hidden className="size-3 rounded-full border-2 border-sage border-t-transparent motion-safe:animate-spin" />} highlight={call === lead} detail={`${askedFor(call, onScreen) ? "for you" : "in the background"} · ${PHASE[call.phase]}`} right={duration(now - call.startedAt)} statuses={statuses} />
        ))}
        {view.queued.length > 0 && <Waiting queued={view.queued} spaceOnScreen={spaceOnScreen} />}
      </ul>
      {recent.length > 0 && (
        <>
          <h3 className="px-2.5 pb-0.5 pt-2 text-eyebrow font-semibold uppercase text-faint">Just now</h3>
          <ul>
            {recent.map((call) =>
              call.outcome?.kind === "failed" ? (
                <Row key={call.id} call={call} mark={<span aria-hidden className="w-3 text-center font-semibold text-danger">!</span>} detail={call.outcome.reason} danger right={call.endedAt !== null ? ago(now - call.endedAt) : ""} statuses={statuses}>
                  {canRetry(call, view) && (
                    <Button variant="secondary" className="h-6 px-2" onClick={() => void ws.lessons.ensure(call.about.space!, call.about.idea!).catch(() => undefined)}>
                      Try again
                    </Button>
                  )}
                </Row>
              ) : (
                <Row key={call.id} call={call} mark={<span aria-hidden className="w-3 text-center text-sage">✓</span>} right={call.endedAt !== null ? ago(now - call.endedAt) : ""} statuses={statuses} />
              ),
            )}
          </ul>
        </>
      )}
      <BackgroundSwitch />
    </>
  );
}

/** "N more waiting for a turn", which unfolds into each waiting call: its line, its Space if not the one on screen, and why it waits if the Space on screen goes first. */
function Waiting({ queued, spaceOnScreen }: { queued: readonly QueuedCall[]; spaceOnScreen: SpaceId | undefined }) {
  const [open, setOpen] = useState(false);
  const spaces = useSnapshot().spaces;
  const titleOf = (id: SpaceId) => spaces.find((s) => s.id === id)?.title;
  const detail = (call: QueuedCall): string | undefined => {
    const elsewhere = call.about.space !== undefined && call.about.space !== spaceOnScreen ? titleOf(call.about.space) : undefined;
    const parts = [elsewhere !== undefined ? `in ${elsewhere}` : null, call.behindSpaceOnScreen ? "the Space on screen goes first" : null].filter((p) => p !== null);
    return parts.length > 0 ? parts.join(" · ") : undefined;
  };
  return (
    <li data-testid="activity-waiting">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-faint hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus">
        <span aria-hidden className="flex w-3 shrink-0 justify-center"><span className="size-3 rounded-full border-2 border-dashed border-edge" /></span>
        <span className="flex-1">{queued.length === 1 ? "1 more waiting for a turn" : `${queued.length} more waiting for a turn`}</span>
        <ChevronDown aria-hidden className={cx("size-3.5 shrink-0", open && "rotate-180")} />
      </button>
      {open && (
        <ul data-testid="activity-queue">
          {queued.map((call, i) => (
            <li key={i} data-testid="activity-queued" data-task={call.task} className="flex items-center gap-2.5 rounded-control py-1 pl-8 pr-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-soft">{call.line}</span>
                {detail(call) && <span className="block truncate text-tiny text-faint">{detail(call)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** The Background work switch: the one setting, kept by the core, that Settings › Model › Model work shows too. */
function BackgroundSwitch() {
  const work = useWorkSettings();
  return (
    <div data-testid="activity-background" className="mt-1 border-t border-line px-2.5 pb-1 pt-2">
      <div className="flex items-center gap-2.5">
        <span className="flex-1 text-ink">Background work</span>
        <fieldset disabled={work.busy || work.settings === null} className="flex">
          <Switch label="Background work" checked={work.settings?.background ?? false} onCheckedChange={(background) => work.settings && work.change({ ...work.settings, background })} />
        </fieldset>
      </div>
      {work.error && <p role="alert" className="pt-1 text-tiny text-danger">{work.error}</p>}
    </div>
  );
}

function Row({ call, mark, detail, right, highlight, danger, children }: { call: ModelCall; mark: ReactNode; detail?: string; right: string; highlight?: boolean; danger?: boolean; statuses: readonly ProviderStatus[] | null; children?: ReactNode }) {
  return (
    <li data-testid="activity-call" data-task={call.task} data-outcome={call.outcome?.kind ?? "running"} className={cx("flex items-center gap-2.5 rounded-control px-2.5 py-1.5", highlight && "bg-hover")}>
      <span className="flex w-3 shrink-0 justify-center">{mark}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ink">{call.line}</span>
        {detail && <span className={cx("block text-tiny", danger ? "text-danger" : "text-faint")}>{detail}</span>}
      </span>
      {children}
      <span className="shrink-0 font-mono text-tiny tabular-nums text-faint">{right}</span>
    </li>
  );
}

/**
 * Says each failure, and the start and end of what the learner asked for (`askedFor`), once and politely; never the seconds,
 * and never background work going well (prepare-ahead, upkeep, checks would be a steady stream).
 */
function Announcer({ onScreen }: { onScreen: IdeaId | undefined }) {
  const [said, setSaid] = useState("");
  const screen = useRef(onScreen);
  useEffect(() => {
    screen.current = onScreen;
  }, [onScreen]);
  useEffect(() => {
    let before = activity.view();
    return activity.subscribe(() => {
      const view = activity.view();
      const running = new Set(before.running.map((c) => c.id));
      const ended = endedBetween(before, view);
      before = view;
      const asked = (c: ModelCall) => askedFor(c, screen.current);
      const lines = [
        ...view.running.filter((c) => !running.has(c.id) && asked(c)).map((c) => `Started: ${c.line}.`),
        ...ended.filter((c) => c.outcome?.kind === "failed" || asked(c)).map((c) => (c.outcome?.kind === "failed" ? `Failed: ${c.line}.` : c.outcome?.kind === "stopped" ? `Stopped: ${c.line}.` : `Done: ${c.line}.`)),
      ];
      if (lines.length > 0) setSaid(lines.join(" "));
    });
  }, []);
  return (
    <div role="status" aria-live="polite" data-testid="activity-announce" className="sr-only">
      {said}
    </div>
  );
}
