/**
 * The upkeep of an idea's question bank once its lesson is kept: spent cases retired, withdrawn questions replaced, the
 * bank topped up, then the check asked for. Topping up happens only when the learner is on the idea and practice is
 * about to run out, or asked for more. One upkeep runs per idea at a time and nothing throws: on a failure the record
 * is as it was and the next upkeep tries again after a pause.
 */
import type { IdeaId, KeyPointId, SpaceId, TargetId } from "../ids";
import {
  bankShort,
  needsWhole,
  refillAsk,
  refillNeed,
  runningOut,
  spentTransfers,
  type Need,
  type Slot,
} from "../learning/bank";
import { askFor } from "../learning/catalogue";
import type { Rules } from "../learning/rules";
import { isTransfer } from "../learning/kinds";
import type { Demand } from "../models/models";
import type { ModelWork } from "../models/model-work";
import { ideaIn, type IdeaView, type KeyPointView } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { RefillInput, RefillPoint, Teaching } from "../teaching";
import { createBackoff } from "./backoff";
import { casesOf, factsOf, pointsOf, textOf, turn, type Work } from "./lesson-calls";

/** A withdrawn question waiting for upkeep to write its replacement, kept in memory only (a restart loses the note). */
export interface Withdrawn {
  readonly keyPoint: KeyPointId;
  /** The target it was written for, which its replacement is written for too. */
  readonly target?: TargetId;
  readonly prompt: string;
  readonly note: string | null;
}

export interface Upkeep {
  /**
   * Upkeep of the idea's bank, then its check (`"asked"`: the learner asked for more). Resolves when over, a once-more
   * run included.
   */
  run(space: SpaceId, idea: IdeaId, demand?: Demand): Promise<void>;
  /** A withdrawn question's replacement, asked of upkeep so the bank keeps its size. */
  replace(space: SpaceId, idea: IdeaId, withdrawn: Withdrawn): Promise<void>;
  /** Whether upkeep has bank work to do for the idea now. Reads the state alone, so it is cheap. */
  owed(idea: IdeaView): boolean;
  /** The Space is gone: its upkeep under way is ended. */
  forgetSpace(space: SpaceId): void;
  /** Upkeep under way, for `idle` to wait for. */
  running(): Promise<void>[];
}

interface UpkeepDeps {
  modelWork: ModelWork;
  teaching: Teaching;
  rules(): Rules;
  now(): number;
  /** The record changed: read it again. */
  changed(): Promise<void>;
  /** Whether Prepare ahead is on. */
  aheadOn(): Promise<boolean>;
  handleOf(space: SpaceId): SpaceHandle | null;
  /** Upkeep's calls in the waiting line: who they are for, whether stopped, and each call's stop. */
  workOf(
    space: SpaceId,
    idea: IdeaId,
    demand: () => Demand,
    stopped: () => boolean,
    onCall: (stop: () => void) => void,
  ): Work;
  /** Whether the idea is on screen. */
  onScreen(idea: IdeaId): boolean;
  /** Whether a first lesson's job is still at work on the idea: upkeep follows it. */
  writingFirst(idea: IdeaId): boolean;
  /** Starts the lesson's check, quietly. */
  check(space: SpaceId, handle: SpaceHandle, idea: IdeaId): void;
}

/** Upkeep under way for an idea. */
interface Entry {
  done: Promise<void>;
  /** It may turn from "ahead" to "asked" while it waits or runs, never back. */
  demand: Demand;
  space: SpaceId;
  stopped: boolean;
  stop: () => void;
  /** Whether it has decided to top the bank up (null until it has): an ask that comes after a "no" is not lost. */
  toppingUp: boolean | null;
  /** Asked for again after it decided not to top up: once more when it is over ("asked" if any such ask was). */
  again: { demand: Demand } | null;
}

/**
 * What a key point needs with its withdrawn questions replaced: a slot on each one's target, whatever the bank still
 * holds, unless the shortfall already has one there.
 */
function withReplacements(view: KeyPointView, short: Need | null, mine: readonly Withdrawn[]): Need | null {
  const slots: Slot[] = [...(short?.slots ?? [])];
  const claimed = new Set<number>();
  for (const w of mine) {
    const at = Math.max(
      0,
      view.targets.findIndex((t) => t.id === w.target),
    );
    const target = view.targets[at];
    if (!target) continue;
    // The shortfall's own slot on this target replaces the first withdrawn question there.
    if (slots.some((s) => s.target === at) && !claimed.has(at)) {
      claimed.add(at);
      continue;
    }
    const asked = view.bank.filter((q) => q.target === target.id).map((q) => q.asks);
    slots.push({ target: at, asks: askFor(target.kind, asked) });
  }
  return slots.length > 0 || short?.transfer ? { slots, transfer: short?.transfer ?? false } : null;
}

export function createUpkeep(deps: UpkeepDeps): Upkeep {
  /** Upkeep under way, one per idea. */
  const upkeep = new Map<IdeaId, Entry>();
  /** Withdrawn questions waiting for their replacements, and the pause one that failed waits out. */
  const replacing = new Map<IdeaId, Withdrawn[]>();
  const replaceRetry = createBackoff<Withdrawn>(deps.now);
  /** Upkeep that left an idea's bank short waits a pause, but only for the same reason (`pausedFor`). */
  const upkeepRetry = createBackoff<IdeaId>(deps.now);
  const pausedFor = new Map<IdeaId, string>();

  /** The withdrawn questions whose replacement may be asked for now. */
  const dueReplacements = (idea: IdeaId) => (replacing.get(idea) ?? []).filter((w) => replaceRetry.ready(w));
  /** Why an idea's bank is short: the same reason after a run means the run did not help. */
  const reasonOf = (idea: IdeaView): string =>
    JSON.stringify([needsWhole(idea), idea.keyPoints.map((k) => refillNeed(k, deps.now(), deps.rules()))]);
  /** Whether upkeep may ask a model to top the idea's bank up now: not while the same shortfall waits out its pause. */
  const mayTopUp = (idea: IdeaView): boolean => upkeepRetry.ready(idea.id) || pausedFor.get(idea.id) !== reasonOf(idea);
  /** Whether the learner is on the idea and it lacks its whole-idea question, or practice is about to run out. */
  const dueTopUp = (idea: IdeaView): boolean =>
    deps.onScreen(idea.id) && (needsWhole(idea) || idea.keyPoints.some((k) => runningOut(k, deps.now(), deps.rules())));

  function run(space: SpaceId, ideaId: IdeaId, demand: Demand = "ahead"): Promise<void> {
    const running = upkeep.get(ideaId);
    if (running) {
      if (demand === "asked" && running.demand === "ahead") {
        running.demand = "asked";
        deps.modelWork.refresh();
      }
      if (running.toppingUp === false && !running.stopped)
        running.again = { demand: running.again?.demand === "asked" ? "asked" : demand };
      return running.done;
    }
    const entry: Entry = {
      done: Promise.resolve(),
      demand,
      space,
      stopped: false,
      stop: () => {},
      toppingUp: null,
      again: null,
    };
    const calls = deps.workOf(
      space,
      ideaId,
      () => entry.demand,
      () => entry.stopped,
      (stop) => (entry.stop = stop),
    );
    const release = deps.modelWork.reserve(calls);
    const work = (async () => {
      // Urgency is read after the settings: upkeep raised while they were read goes on.
      if (!(await deps.aheadOn()) && entry.demand === "ahead") {
        entry.toppingUp = false;
        return;
      }
      // A first lesson's job is still at work: upkeep follows it, never beside it.
      if (deps.writingFirst(ideaId)) return;
      const handle = deps.handleOf(space);
      if (!handle) return;
      try {
        const first = ideaIn(await handle.state(), ideaId);
        if (!first?.lesson || first.frozen) return;
        const read = await textOf(handle, ideaId);
        // The lesson the idea shows has not arrived yet (still syncing), or is a split idea's borrowed one: nothing
        // written now may be tied to it.
        if (!read || read.lesson.syncing || read.lesson.stale || read.lesson.id !== first.lesson.id) return;
        for (const p of first.keyPoints)
          for (const q of spentTransfers(p)) await handle.teaching.retireQuestion(q, "spent");
        const state = await handle.state();
        const idea = ideaIn(state, ideaId);
        if (!idea) throw new Error("The idea is gone from the record it was just read from.");
        const rules = deps.rules();
        const now = deps.now();
        const cards = read.lesson.cards.map((c) => c.card);
        const facts = factsOf(state, idea, read.text, space);
        const cases = casesOf(idea);
        const points = pointsOf(idea);
        // Taken now, handed back below if the replacement is not saved.
        const withdrawn = dueReplacements(ideaId);
        replacing.set(
          ideaId,
          (replacing.get(ideaId) ?? []).filter((w) => !withdrawn.includes(w)),
        );
        const handBack = (mine: readonly Withdrawn[]): void => {
          for (const w of mine) {
            replaceRetry.failed(w);
            replacing.set(ideaId, [...(replacing.get(ideaId) ?? []), w]);
          }
        };
        // A shortfall the last run left as it was waits out its pause. A withdrawn question is replaced all the same.
        const topUp = (entry.demand === "asked" || dueTopUp(idea)) && mayTopUp(idea);
        entry.toppingUp = topUp;
        const views = new Map(idea.keyPoints.map((k) => [k.id, k]));
        const viewOf = (id: KeyPointId): KeyPointView => {
          const view = views.get(id);
          if (!view) throw new Error("A key point asked about is not in its idea.");
          return view;
        };
        const mineOf = (id: KeyPointId): Withdrawn[] => withdrawn.filter((w) => w.keyPoint === id);
        const refill = refillAsk(
          points,
          (p) => viewOf(p.id).bank,
          (p) => {
            const short = topUp ? refillNeed(viewOf(p.id), now, rules) : null;
            return withReplacements(viewOf(p.id), short, mineOf(p.id));
          },
        );
        const replaced = refill.points.map((a) => ({ a, mine: mineOf(a.point.id) }));
        const asks: RefillPoint[] = replaced.map(({ a, mine }) =>
          mine.length > 0 ? { ...a, replaces: mine.map((w) => ({ prompt: w.prompt, note: w.note })) } : a,
        );
        if (asks.length > 0) {
          // Every key point that needs questions, in one call: a call costs about the same however few it asks for.
          const ask: RefillInput = { ...facts, points: asks, others: refill.others, cases };
          try {
            const got = await turn(calls, () => deps.teaching.refill(ask, calls));
            if (got.value.questions.length > 0)
              await handle.teaching.addQuestions(got.value.questions, { lesson: read.lesson.id, cards }, got.by);
            // Each practice question written for a key point replaces one of its withdrawn questions; the rest are
            // kept for the next upkeep.
            replaced.forEach(({ a, mine }) => {
              const wrote = got.value.questions.filter(
                (q) => q.keyPoints.length === 1 && q.keyPoints[0] === a.point.id && !isTransfer(q),
              ).length;
              for (const w of mine.slice(0, wrote)) replaceRetry.clear(w);
              handBack(mine.slice(wrote));
            });
          } catch {
            // Asked for again at the next upkeep, and so are the questions it was to replace.
            for (const { mine } of replaced) handBack(mine);
          }
        }
        if (topUp && needsWhole(idea)) {
          try {
            const got = await turn(calls, () =>
              deps.teaching.whole({ ...facts, points, have: { prompts: [], cases } }, calls),
            );
            if (got.value.questions.length > 0)
              await handle.teaching.addQuestions(got.value.questions, { lesson: read.lesson.id, cards }, got.by);
          } catch {
            // Asked for again at the next upkeep.
          }
        }
        if (topUp) {
          // Still short after asking: the same shortfall waits a pause that doubles.
          const after = ideaIn(await handle.state(), ideaId);
          if (after && bankShort(after, deps.now(), deps.rules())) {
            upkeepRetry.failed(ideaId);
            pausedFor.set(ideaId, reasonOf(after));
          } else {
            upkeepRetry.clear(ideaId);
            pausedFor.delete(ideaId);
          }
        }
        release();
        // The check may wait long, so it goes on by itself: the learner's next ask is never held behind it.
        if (!entry.stopped) deps.check(space, handle, ideaId);
        await deps.changed();
      } catch {
        // Upkeep is quiet: the record is as it was, and it is tried again.
      }
    })();
    entry.done = work
      .finally(() => {
        release();
        upkeep.delete(ideaId);
      })
      .then(() => (entry.again && !entry.stopped ? run(space, ideaId, entry.again.demand) : undefined));
    upkeep.set(ideaId, entry);
    return entry.done;
  }

  return {
    run,
    async replace(space, idea, withdrawn) {
      replacing.set(idea, [...(replacing.get(idea) ?? []), withdrawn]);
      // Upkeep under way may have read the list before this one was added: wait for it, then go once more.
      await upkeep.get(idea)?.done.catch(() => undefined);
      if (dueReplacements(idea).length > 0) await run(space, idea).catch(() => undefined);
    },
    owed: (idea) =>
      (dueTopUp(idea) && mayTopUp(idea)) ||
      idea.keyPoints.some((k) => spentTransfers(k).length > 0) ||
      dueReplacements(idea.id).length > 0,
    forgetSpace(space) {
      for (const entry of upkeep.values()) {
        if (entry.space !== space) continue;
        entry.stopped = true;
        entry.stop();
      }
    },
    running: () => [...upkeep.values()].map((u) => u.done),
  };
}
