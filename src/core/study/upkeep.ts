/**
 * The upkeep of an idea's question bank once its lesson is kept: spent transfer cases retired, withdrawn questions
 * replaced, and the bank topped up from its first practice's worth to its size (`bankSizeOf`, and the transfer cases),
 * with a whole-idea question if it has none; then the lesson's check asked for.
 *
 * Hides: when the bank is topped up: only when the learner is on the idea and its practice is about to run out
 * (`runningOut`), or they asked for more (`urgent`: Keep practising, I already know this), so an idea prepared ahead
 * keeps its first bank until it is practised; that every key point short of its size comes in one call (a call costs
 * about the same however few it asks for), and a withdrawn question's replacement in the same call, told its prompt and
 * what the learner said; that a withdrawn question is only forgotten once its replacement is written (one that failed
 * waits out a pause, `Backoff`), and is remembered only in memory (a restart loses the learner's words, and upkeep
 * still fills the bank); that upkeep which left the bank short for the same reason waits a pause before it asks again
 * (a new reason, such as an answer, does not); that upkeep is prepared ahead unless the learner asked for it, and never
 * runs beside a first lesson's job still at work, or on a lesson that has not arrived (still syncing, or a split idea's
 * borrowed one); and that one upkeep runs per idea at a time: asked for again while it runs, the same one is returned
 * (raised to the learner's if `urgent`), and asked for after it decided not to top up, it goes once more when it is
 * over.
 *
 * What a caller may rely on: nothing here throws (the record is as it was when a step fails, and the next upkeep tries
 * again); `run`'s promise covers the once-more run; `owed` reads the state alone, so settling a Space that owes nothing
 * is cheap; the check is started after the bank's work, never waited for.
 */
import type { IdeaId, KeyPointId, SpaceId } from "../ids";
import { bankShort, needsWhole, refillAsk, refillNeed, runningOut, spentTransfers } from "../learning/bank";
import type { Rules } from "../learning/rules";
import type { ModelWork } from "../models/model-work";
import { ideaIn, type IdeaView, type KeyPointView } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { RefillInput, RefillPoint, Teaching } from "../teaching";
import { createBackoff } from "./backoff";
import { contextsOf, factsOf, pointsOf, textOf, turn, type Work } from "./lesson-calls";

/**
 * A withdrawn question waiting for upkeep to write its replacement: its key point, its prompt and what the learner
 * said.
 */
export interface Withdrawn {
  readonly keyPoint: KeyPointId;
  readonly prompt: string;
  readonly note: string | null;
}

export interface Upkeep {
  /**
   * Upkeep of the idea's bank, then its check (`urgent`: the learner asked for more, so it is theirs and tops the bank
   * up whether or not it is running out). Resolves when it is over, a once-more run included.
   */
  run(space: SpaceId, idea: IdeaId, urgent?: boolean): Promise<void>;
  /**
   * A withdrawn question's replacement, asked of upkeep so the bank keeps its size. Resolves when that upkeep is over.
   */
  replace(space: SpaceId, idea: IdeaId, withdrawn: Withdrawn): Promise<void>;
  /**
   * Whether upkeep has bank work to do for the idea now: a top-up due, a spent transfer case, a withdrawn question to
   * replace.
   */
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
  /**
   * Upkeep's calls in the waiting line: whether they are asked for, whether they were stopped, and each call's stop.
   */
  workOf(
    space: SpaceId,
    idea: IdeaId,
    asked: () => boolean,
    stopped: () => boolean,
    onCall: (stop: () => void) => void,
  ): Work;
  /** Whether the idea is on screen. */
  onScreen(idea: IdeaId): boolean;
  /**
   * Whether a first lesson's job is still at work on the idea (being kept, or writing its first bank): upkeep follows
   * it.
   */
  writingFirst(idea: IdeaId): boolean;
  /** Starts the lesson's check, quietly. */
  check(space: SpaceId, handle: SpaceHandle, idea: IdeaId): void;
}

/** Upkeep under way for an idea. */
interface Entry {
  done: Promise<void>;
  /** The learner asked for it: it may turn so while it waits or runs, never back. */
  urgent: boolean;
  space: SpaceId;
  stopped: boolean;
  stop: () => void;
  /**
   * Whether it has decided to top the bank up (null until it has decided): an ask that comes after a "no" is not lost.
   */
  toppingUp: boolean | null;
  /** Asked for again after it decided not to top up: once more when it is over (urgent if any such ask was). */
  again: { urgent: boolean } | null;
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
  /**
   * Why an idea's bank is short, as upkeep would ask for it: the same reason after a run means the run did not help.
   */
  const reasonOf = (idea: IdeaView): string =>
    JSON.stringify([needsWhole(idea), idea.keyPoints.map((k) => refillNeed(k, deps.now(), deps.rules()))]);
  /** Whether upkeep may ask a model to top the idea's bank up now: not while the same shortfall waits out its pause. */
  const mayTopUp = (idea: IdeaView): boolean => upkeepRetry.ready(idea.id) || pausedFor.get(idea.id) !== reasonOf(idea);
  /**
   * Whether the idea's bank is topped up ahead now: the learner is on it and it lacks its whole-idea question, or
   * practice on a key point is about to run out.
   */
  const dueTopUp = (idea: IdeaView): boolean =>
    deps.onScreen(idea.id) && (needsWhole(idea) || idea.keyPoints.some((k) => runningOut(k, deps.now(), deps.rules())));

  function run(space: SpaceId, ideaId: IdeaId, urgent = false): Promise<void> {
    const running = upkeep.get(ideaId);
    if (running) {
      if (urgent && !running.urgent) {
        running.urgent = true;
        deps.modelWork.refresh();
      }
      if (running.toppingUp === false && !running.stopped)
        running.again = { urgent: urgent || (running.again?.urgent ?? false) };
      return running.done;
    }
    const entry: Entry = {
      done: Promise.resolve(),
      urgent,
      space,
      stopped: false,
      stop: () => {},
      toppingUp: null,
      again: null,
    };
    const calls = deps.workOf(
      space,
      ideaId,
      () => entry.urgent,
      () => entry.stopped,
      (stop) => (entry.stop = stop),
    );
    const release = deps.modelWork.reserve(calls);
    const work = (async () => {
      // Urgency is read after the settings: upkeep raised while they were read goes on.
      if (!(await deps.aheadOn()) && !entry.urgent) {
        entry.toppingUp = false;
        return;
      }
      // A first lesson's job is still at work: upkeep follows it, never beside it. A rewrite under way leaves upkeep of
      // the lesson it replaces alone, as before.
      if (deps.writingFirst(ideaId)) return;
      const handle = deps.handleOf(space);
      if (!handle) return;
      try {
        const first = ideaIn(await handle.state(), ideaId);
        if (!first?.lesson || first.frozen) return;
        const read = await textOf(handle, ideaId);
        // The lesson the idea shows has not arrived yet (its file is still syncing): what is written now would be tied
        // to an older lesson. An idea made by a split shows the lesson it was split from until it has its own: nothing
        // is tied to that one.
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
        const contexts = contextsOf(idea);
        const points = pointsOf(idea);
        // Taken now, handed back below if the replacement is not saved: a withdrawn question is only forgotten once its
        // replacement is written.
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
        // Topped up only when the learner asked for more, or is on the idea and its practice is about to run out (read
        // now, after the spent cases went); a shortfall that the last run left as it was waits out its pause. A
        // withdrawn question is replaced all the same.
        const topUp = (entry.urgent || dueTopUp(idea)) && mayTopUp(idea);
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
            const mine = mineOf(p.id);
            const short = topUp ? refillNeed(viewOf(p.id), now, rules) : null;
            // A withdrawn question is replaced by one, whatever the bank still holds: the bank keeps its size for the
            // key point.
            return mine.length > 0
              ? { practice: Math.max(short?.practice ?? 0, mine.length), transfer: short?.transfer ?? false }
              : short;
          },
        );
        const replaced = refill.points.map((a) => ({ a, mine: mineOf(a.point.id) }));
        const asks: RefillPoint[] = replaced.map(({ a, mine }) =>
          mine.length > 0 ? { ...a, replaces: mine.map((w) => ({ prompt: w.prompt, note: w.note })) } : a,
        );
        if (asks.length > 0) {
          // Every key point that needs questions, in one call: a call costs about the same however few it asks for.
          const ask: RefillInput = { ...facts, points: asks, others: refill.others, contexts };
          try {
            const got = await turn(calls, () => deps.teaching.refill(ask, calls));
            if (got.value.questions.length > 0)
              await handle.teaching.addQuestions(got.value.questions, { lesson: read.lesson.id, cards }, got.by);
            // Each practice question the reply wrote for a key point replaces one of its withdrawn questions (a
            // transfer case or a whole-idea question replaces none); those it did not replace are kept for the next
            // upkeep.
            replaced.forEach(({ a, mine }) => {
              const wrote = got.value.questions.filter(
                (q) => q.keyPoints.length === 1 && q.keyPoints[0] === a.point.id && q.type !== "transfer",
              ).length;
              for (const w of mine.slice(0, wrote)) replaceRetry.clear(w);
              handBack(mine.slice(wrote));
            });
          } catch {
            // A refill that cannot be made now is asked for again at the next upkeep, and so are the questions it was
            // to replace.
            for (const { mine } of replaced) handBack(mine);
          }
        }
        if (topUp && needsWhole(idea)) {
          try {
            const got = await turn(calls, () =>
              deps.teaching.whole({ ...facts, points, have: { prompts: [], contexts } }, calls),
            );
            if (got.value.questions.length > 0)
              await handle.teaching.addQuestions(got.value.questions, { lesson: read.lesson.id, cards }, got.by);
          } catch {
            // Asked for again at the next upkeep.
          }
        }
        if (topUp) {
          // Still short after asking: the same shortfall waits a pause that doubles (a model that fails, or writes what
          // does not count).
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
        // The check is prepared ahead and may wait long (with Prepare ahead off, until it is turned on): it goes on by
        // itself, so upkeep is over without it, and the learner's next ask (Keep practising) is never held behind it.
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
      .then(() => (entry.again && !entry.stopped ? run(space, ideaId, entry.again.urgent) : undefined));
    upkeep.set(ideaId, entry);
    return entry.done;
  }

  return {
    run,
    async replace(space, idea, withdrawn) {
      replacing.set(idea, [...(replacing.get(idea) ?? []), withdrawn]);
      // Upkeep already under way may have read the list before this one was added: wait for it, then go once more if
      // anything is left. Upkeep that failed has reported itself; this only waits for it to end.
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
