/**
 * The lesson cache: which ideas have a lesson and a question bank, and when
 * they are written. One store of "work in progress" that the workspace holds
 * and the screens draw (`lessonState(idea)`).
 *
 * Hides: that an idea's lesson, its must-haves and wrong answers, its checklist
 * and its first bank are one piece of work and one write (the lesson is written,
 * then the first bank from the lesson, then what is short is topped up at once,
 * and only then is anything written, all or none: a failure or a stop leaves
 * the record as it was); that the first bank is only what a first practice
 * needs (the rules' `firstBank` per key point and the whole-idea question), so
 * the learner's wait is one short reply, and the rest of the bank (up to
 * `bankMin`, and the transfer cases) is upkeep's, started the moment the lesson
 * is written, in the background, never in Practice's way; that a lesson that passed is kept in memory when its bank fails,
 * so Retry asks for the bank alone; that an idea without a lesson is written
 * when opened (streamed, ahead of everything else) and the next New ideas are
 * prepared ahead, in the order the learner meets them (an area's first ideas
 * once its ideas are written; after an idea opened, the ones that follow); that a
 * prepared lesson is only written, never opened or read, so it counts for
 * nothing until the learner reads it; that at most two model calls are in
 * flight anywhere (a lesson, a bank, a refill or a check each take a turn, the
 * learner's before background work, and background work never holds both, so
 * a call the learner waits for never waits behind background work alone); that an idea is written once however often it is asked for
 * (two windows asking write one lesson: the write itself is refused if the idea
 * has a lesson by then); that an idea which cannot be taught as one is split in
 * the record, but only when its first lesson is written, never in a
 * regeneration; the independent check of facts and procedures (once per
 * lesson; a failure freezes the idea and one regeneration follows); the
 * background upkeep of banks (a spent transfer case is retired and replaced, a
 * key point short of the bank's size is topped up, a whole-idea question is
 * added; for every opened idea, and an idea prepared ahead whose bank is still
 * short); that a question reported as wrong is replaced by the same upkeep, one
 * question for its key point, told what the learner said (`replaceQuestion`);
 * that a lesson written again is told what the learner reported about the one
 * before (read from the record, and the lesson it writes says which reports it
 * answers, so a report made while it was being written, or on another device,
 * is still waiting for the next one, which follows at once, and one that a
 * restart or a failure lost is written for when upkeep next runs); that a
 * learner's reports may have an idea's lesson written again only so many times
 * a day (`rewritesPerDay`), later ones waiting for a rewrite after that; that a
 * question the learner met before the lesson taught it comes back, worded
 * fairly, in the new bank; and that a withdrawn question's replacement is
 * remembered only in memory (a restart loses the learner's words for it, and
 * upkeep still fills a short bank); and that background work that failed is not tried again at once but
 * after a pause that doubles up to a cap.
 *
 * What a caller may rely on: no method throws; a failure is in the idea's state
 * (`error`, with the model's code so a screen can link to Settings › Model when
 * no model is chosen) and the record is as it was; `stop` is safe at any moment
 * and nothing is written after it; asking for an idea already being written
 * joins that work; `ensure` and `regenerate` finish when the lesson is written
 * (or has failed), never waiting for its check, a regeneration that follows it,
 * or upkeep: those go on quietly (`idle` waits for them, for tests).
 */
import { kindOf } from "./learning/kinds";
import type { AreaId, IdeaId, KeyPointId, SpaceId } from "./ids";
import { ModelError, toModelError, type Models } from "./models";
import { RecordError } from "./context";
import { firstNeed, haveOf, needsWhole, refillNeed, spentTransfers } from "./learning/bank";
import { learningOf, nextNewIdea } from "./learning";
import type { Rules } from "./learning/rules";
import type { ModelErrorCode, ModelStatus } from "./port";
import type { IdeaView, SpaceState } from "./replay";
import type { LearningRecord } from "./record";
import type { SpaceHandle, TeachingQuestion } from "./space";
import type { ModelRef } from "./types";
import { MAX_COMPLAINTS } from "./teaching";
import type { BankPoint, Complaint, LessonPreview, LessonText, LessonWritten, RefillInput, Teaching as Teacher } from "./teaching";

export interface LessonError {
  readonly code: ModelErrorCode | "RECORD";
  readonly message: string;
}

/**
 * Where an idea's lesson stands: "writing" (the model is at work; `preview` is what the lesson has said so far, `step` which
 * part), "ready" (it is in the record; `checking` while the independent check runs), or "failed" (why, and Retry is `ensure`).
 */
export interface LessonState {
  readonly phase: "writing" | "ready" | "failed";
  readonly step: "lesson" | "questions" | "saving" | null;
  readonly preview: LessonPreview | null;
  /** What the model is doing right now (thinking, writing, the seconds so far), while a step waits on it; null otherwise. */
  readonly status: ModelStatus | null;
  readonly checking: boolean;
  readonly error: LessonError | null;
}

/**
 * Whether the lesson may be started from its waiting screen. Only a job that has finished says so: no job yet
 * (null) is the moment between the learner's Start and the job being made, and that is still waiting, never ready.
 */
export const lessonIsReady = (state: LessonState | null): boolean => state?.phase === "ready";

export interface Lessons {
  /** An idea's lesson work, or null if none has been started or it was stopped. */
  lessonState(idea: IdeaId): LessonState | null;
  /** Writes the idea's lesson and bank if it has none (the learner opened it: ahead of background work). Retry after a failure. An idea that has one only gets its upkeep, quietly. */
  ensure(space: SpaceId, idea: IdeaId): Promise<void>;
  /** Writes the lesson of the next New ideas of the Space (as many as the rules prepare ahead) that have none. */
  prepareAhead(space: SpaceId): Promise<void>;
  /**
   * Writes, in the background, the lessons the learner is about to need, in the order they meet them: from an area whose ideas
   * were just written, its first ideas; from an idea they opened, the ones after it (area by area; the idea itself is written when
   * the learner starts it, in their turn). As many as the rules prepare ahead, counting those that have a lesson; never an idea
   * already opened.
   */
  prepareFrom(space: SpaceId, from: PrepareFrom): Promise<void>;
  /** Whether a learner's report may have the idea's lesson written again now: not, if that has been done `rewritesPerDay` times in the last day. */
  canRewrite(idea: IdeaId): boolean;
  /** Writes the idea's lesson afresh (it was reported, or failed its check), told what was reported. The old one stays until the new one is written. */
  regenerate(space: SpaceId, idea: IdeaId): Promise<void>;
  /**
   * A question of the idea was reported as wrong and withdrawn: asks, in upkeep, for one question on its key point to take its place
   * (told the prompt and what the learner said), so the bank keeps its size. Resolves when that upkeep is over; never throws.
   */
  replaceQuestion(space: SpaceId, idea: IdeaId, keyPoint: KeyPointId, withdrawn: { prompt: string; note: string | null }): Promise<void>;
  /** Upkeep of the idea's bank and its check: retires spent transfer cases, tops up short key points, adds a whole-idea question, asks for the check if none was made. */
  maintain(space: SpaceId, idea: IdeaId): Promise<void>;
  /**
   * The Space's owed lesson work, in the background: regenerates frozen ideas (a failed check once), rewrites a lesson for reports
   * no lesson has answered (the rewrite was lost to a restart, or failed), and keeps up the banks of opened ideas (and of ideas
   * prepared ahead) that need it. Cheap when nothing is owed: it reads the Space's state and asks no model. Never prepares ahead.
   */
  settle(space: SpaceId): Promise<void>;
  /** Ends an idea's work; nothing is written. */
  stop(idea: IdeaId): void;
  /** The Space is gone: ends the work of its ideas. */
  forgetSpace(space: SpaceId): void;
  /** Resolves when no quiet work (a check, the regeneration after one, upkeep) is left. */
  idle(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export interface LessonsDeps {
  models: Models;
  teaching: Teacher;
  record(): LearningRecord | null;
  rules(): Rules;
  /** The clock's now (ms): what "unseen in 21 days" and the pause after a failure are counted from. */
  now(): number;
  /** The record changed: read it again (and tell the UI). */
  changed(): Promise<void>;
}

/** Most model calls in flight at once, anywhere. Background work takes at most all but one, so a call the learner waits for never waits behind background work alone. */
export const MAX_AT_ONCE = 2;

/** Where the learner is, for what to prepare next: an area whose ideas were just written, or an idea they opened. */
export type PrepareFrom = { readonly area: AreaId } | { readonly idea: IdeaId };

/**
 * The ideas to prepare from a place, in the order the learner meets them (areas in order, ideas in order): from an area, its
 * first ideas; from an idea, those after it, then the next areas'. Only ideas not yet opened and with key points, at most
 * `count` of them, whether or not they have a lesson yet (one that has counts toward the lead).
 */
export function ideasFrom(state: SpaceState, from: PrepareFrom, count: number): IdeaId[] {
  const all = state.areas.flatMap((a) => a.ideas.map((i) => ({ area: a.id, idea: i })));
  const at = "area" in from ? all.findIndex((x) => x.area === from.area) : all.findIndex((x) => x.idea.id === from.idea) + 1;
  if (at < 0 || ("idea" in from && at === 0)) return [];
  return all.slice(at).filter((x) => !x.idea.opened && x.idea.keyPoints.length > 0).slice(0, count).map((x) => x.idea.id);
}
/** The pause before background work that failed is tried again: this long after the first failure, doubling, never more than the cap. */
export const RETRY_FIRST_MS = 30_000;
export const RETRY_CAP_MS = 3_600_000;
const pause = (failures: number): number => Math.min(RETRY_CAP_MS, RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1));

const errorOf = (e: unknown): LessonError => {
  if (e instanceof RecordError) return { code: "RECORD", message: "That idea is no longer there, so nothing was saved." };
  const m = toModelError(e);
  return { code: m.code, message: m.message };
};

const ideasOf = (state: SpaceState): IdeaView[] => state.areas.flatMap((a) => a.ideas);

/** The Space's next `count` New ideas to prepare: the levels' `nextNew`, then the one after it by the same rule, and so on. */
export function nextNewIdeas(state: SpaceState, count: number, rules: Rules, now: number): IdeaId[] {
  const standing = learningOf(state, rules, now).ideas;
  const taken = new Set<IdeaId>();
  const out: IdeaId[] = [];
  while (out.length < count) {
    const next = nextNewIdea(state, (id) => (taken.has(id) ? "learning" : (standing.get(id)?.level ?? "learning")));
    if (next === null) break;
    taken.add(next);
    out.push(next);
  }
  return out;
}

class Stopped extends Error {}

/** A lesson that passed and waits for its bank, kept so a retry does not pay for it again. */
interface Kept {
  readonly lesson: LessonWritten;
  readonly by: ModelRef;
  /** The lesson the idea had when it was written, and the key points it was written for (ids and words): it is only kept for the same idea state. */
  readonly expect: string | null;
  readonly points: string;
}
const pointsKey = (idea: IdeaView): string => JSON.stringify(idea.keyPoints.map((k) => [k.id, k.text]));

interface Job {
  state: LessonState;
  /** 0: the learner is waiting for it. 1: background. */
  priority: 0 | 1;
  stopped: boolean;
  stop: () => void;
  space: SpaceId;
  done: Promise<void>;
  kept: Kept | null;
  /** How many times in a row it failed, and when background work may try again. */
  failures: number;
  retryAt: number;
}

export function createLessons(deps: LessonsDeps): Lessons {
  const jobs = new Map<IdeaId, Job>();
  const upkeep = new Map<IdeaId, Promise<void>>();
  /** Withdrawn questions waiting for upkeep to write their replacements. */
  const replacing = new Map<IdeaId, { keyPoint: KeyPointId; prompt: string; note: string | null }[]>();
  /** When each idea's lesson was last written again (the last day's). */
  const rewrites = new Map<IdeaId, number[]>();
  const recent = (idea: IdeaId): number[] => (rewrites.get(idea) ?? []).filter((at) => deps.now() - at < 86_400_000);
  const checkFailed = new Map<IdeaId, { failures: number; retryAt: number }>();
  const quiet = new Set<Promise<void>>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  /** Runs `work` on its own, remembered so `idle` can wait for it; it never throws. */
  const detach = (work: Promise<void>): void => {
    const p: Promise<void> = work.catch(() => undefined).finally(() => quiet.delete(p));
    quiet.add(p);
  };

  // ---- the two at once: model calls, the learner's first, background work never in both slots --------------------
  let running = 0;
  let background = 0;
  const waiting: { priority: () => number; go: () => void }[] = [];
  const may = (priority: number) => running < MAX_AT_ONCE && (priority === 0 || background < MAX_AT_ONCE - 1);
  /** Starts every waiting call that may start now, the learner's first. */
  const pump = () => {
    waiting.sort((a, b) => a.priority() - b.priority());
    for (let i = 0; i < waiting.length; ) {
      const next = waiting[i]!;
      if (may(next.priority())) {
        waiting.splice(i, 1);
        next.go();
      } else i++;
    }
  };
  const acquire = (priority: () => number): Promise<() => void> =>
    new Promise((resolve) => {
      const go = () => {
        const behind = priority() !== 0;
        running++;
        if (behind) background++;
        resolve(() => {
          running--;
          if (behind) background--;
          pump();
        });
      };
      waiting.push({ priority, go });
      pump();
    });
  /** One model call, in its turn. `job` is the work it belongs to (null for upkeep, which is background). */
  async function turn<T>(job: Job | null, call: () => Promise<T>): Promise<T> {
    const release = await acquire(() => job?.priority ?? 1);
    try {
      if (job?.stopped) throw new Stopped();
      return await call();
    } finally {
      release();
    }
  }

  const setState = (job: Job, change: Partial<LessonState>) => {
    job.state = { ...job.state, ...change };
    notify();
  };

  const handleOf = (space: SpaceId): SpaceHandle | null => deps.record()?.space(space) ?? null;
  const find = (state: SpaceState, idea: IdeaId): IdeaView | undefined => ideasOf(state).find((i) => i.id === idea);

  /** The lesson as the filters read it: the opener, then each card. */
  const textOf = async (handle: SpaceHandle, idea: IdeaId) => {
    const lesson = await handle.lesson(idea);
    return lesson ? { lesson, text: { opener: lesson.opener.text, cards: lesson.cards.map((c) => c.text) } } : null;
  };

  const pointsOf = (idea: IdeaView, criteria: ReadonlyMap<KeyPointId, { mustHaves: readonly string[]; wrongs: readonly { text: string; why: string }[] }>): BankPoint[] =>
    idea.keyPoints.map((k) => ({ id: k.id, text: k.text, mustHaves: criteria.get(k.id)?.mustHaves ?? [], wrongs: criteria.get(k.id)?.wrongs ?? [] }));

  /** Every context an idea's questions have had, retired or not. */
  const contextsOf = (idea: IdeaView): string[] => [...new Set(idea.keyPoints.flatMap((k) => [...k.contextsSeen, ...k.bank.flatMap((q) => (q.context ? [q.context] : []))]))];

  // ---- topping a first bank up ------------------------------------------------------------------------------------
  /**
   * Asks for what each key point still needs for a first practice, and the whole-idea question Explain it asks, one call each in
   * the job's turn; a call that fails is left for upkeep. Adds to `questions`. Only a first bank the filters left short pays this.
   */
  async function topUp(job: Job, facts: { space: RefillInput["space"]; idea: RefillInput["idea"]; lesson: LessonText }, points: readonly BankPoint[], questions: TeachingQuestion[], contexts: readonly string[]): Promise<void> {
    const rules = deps.rules();
    const used = () => [...contexts, ...questions.flatMap((q) => (q.context ? [q.context] : []))];
    for (const point of points) {
      const need = firstNeed(point.id, questions, rules);
      if (!need) continue;
      const mine = questions.filter((q) => q.keyPoints.length === 1 && q.keyPoints[0] === point.id);
      const ask: RefillInput = {
        ...facts,
        point,
        others: points.filter((p) => p.id !== point.id).map((p) => p.text),
        need,
        have: { types: [...new Set(mine.map((q) => q.type))], prompts: mine.map((q) => q.prompt), kinds: mine.flatMap((q) => kindOf(q) ?? []), contexts: used() },
      };
      try {
        const got = await turn(job, () => {
          const more = deps.teaching.refill(ask);
          job.stop = () => more.stop();
          return more.result;
        });
        questions.push(...got.value.questions);
      } catch (e) {
        if (e instanceof Stopped || job.stopped) throw new Stopped();
      }
    }
    if (points.length > 1 && !questions.some((q) => q.keyPoints.length > 1)) {
      try {
        const got = await turn(job, () => {
          const made = deps.teaching.whole({ ...facts, points, have: { prompts: [], contexts: used() } });
          job.stop = () => made.stop();
          return made.result;
        });
        questions.push(...got.value.questions);
      } catch (e) {
        if (e instanceof Stopped || job.stopped) throw new Stopped();
      }
    }
  }

  // ---- writing a lesson --------------------------------------------------------------------------------
  async function write(job: Job, handle: SpaceHandle, ideaId: IdeaId, again: boolean): Promise<"written" | "split" | "elsewhere"> {
    const live = () => {
      if (job.stopped) throw new Stopped();
    };
    const state = await handle.state();
    const idea = find(state, ideaId);
    if (!idea || idea.keyPoints.length === 0) throw new RecordError("not-found", "no idea");
    const expect = idea.lesson?.file ?? null;
    if (!again && expect !== null) return "elsewhere";
    const rules = deps.rules();
    // The reports this lesson answers: those the prompt carries, and no others (a later one waits for the next).
    const told = again ? idea.complaints.slice(0, MAX_COMPLAINTS) : [];

    let kept = job.kept?.expect === expect && job.kept.points === pointsKey(idea) ? job.kept : null;
    if (!kept) {
      const points = idea.keyPoints.map((k) => ({ id: k.id, text: k.text }));
      const why = again ? (idea.lesson?.checked?.ok === false ? idea.lesson.checked.why : null) : null;
      // What the learner said of the lesson on show: a card is told by its words, not its id.
      const cardText = again && told.some((c) => c.card) ? new Map((await handle.lesson(ideaId))?.cards.map((c) => [c.card, c.text]) ?? []) : new Map<string, string>();
      const complaints: Complaint[] = again
        ? told.map((c) => ({ what: c.what, note: c.note, ...(c.card && cardText.has(c.card) ? { card: cardText.get(c.card)! } : {}), ...(c.question ? { question: c.question.prompt } : {}) }))
        : [];
      const { value, by } = await turn(job, () => {
        const made = deps.teaching.lesson({ space: { title: state.title, kind: state.kind }, idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis }, points, ...(again ? { again: { why, complaints } } : {}) }, (preview) => {
          if (!job.stopped) setState(job, { preview });
        }, (status) => {
          if (!job.stopped) setState(job, { status });
        });
        job.stop = () => made.stop();
        return made.result;
      });
      live();
      if (value.kind === "split") {
        // Several ideas: only a first lesson can say so (a regeneration is never offered it), when nothing has been answered.
        await handle.splitIdea(ideaId, value.parts.map((p) => ({ title: p.title, kind: p.ideaKind, afterThis: p.afterThis, keyPoints: [...p.keyPoints] })));
        return "split";
      }
      kept = { lesson: value, by, expect, points: pointsKey(idea) };
      job.kept = kept;
    }
    const lesson = kept.lesson;

    setState(job, { step: "questions", status: null });
    const criteria = new Map(lesson.criteria.map((c) => [c.keyPoint, c]));
    const facts = { space: { title: state.title, contexts: state.contexts }, idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis }, lesson: { opener: lesson.opener.text, cards: lesson.cards.map((c) => c.text) } };
    const points = pointsOf(idea, criteria);
    const used = contextsOf(idea);
    const bank = await turn(job, () => {
      const missed = told.flatMap((c) => (c.what === "notTaught" && c.question ? [c.question.prompt] : []));
      // Only what a first practice needs: the learner waits for this one. The rest of the bank is upkeep's, after it is written.
      const making = deps.teaching.bank({ ...facts, points, practice: rules.firstBank, used, ...(missed.length > 0 ? { missed } : {}) }, (status) => {
        if (!job.stopped) setState(job, { status });
      });
      job.stop = () => making.stop();
      return making.result;
    });
    live();
    const questions: TeachingQuestion[] = [...lesson.checks, ...bank.value.questions];
    await topUp(job, facts, points, questions, used);
    live();
    // Topped up as far as could be, once; upkeep brings it to the bank's size from there. Too thin to study from is not written.
    for (const p of points) {
      if (haveOf(p.id, questions, () => true, () => true).practice < rules.refillBelow) throw new ModelError("INVALID", "The model could not write enough questions for this idea. Try again.");
    }

    setState(job, { step: "saving", status: null });
    const written = await handle.setTeaching(ideaId, { lesson: { opener: lesson.opener, cards: lesson.cards, by: kept.by }, criteria: lesson.criteria, checklist: lesson.checklist, questions, questionsBy: bank.by, ...(told.length > 0 ? { told: told.map((c) => c.id) } : {}) }, { expect });
    job.kept = null;
    return written === null ? "elsewhere" : "written";
  }

  /** Checks under way: the lesson's job and its upkeep both ask, and one call answers both (the second is told it did not fail). */
  const checking = new Set<IdeaId>();

  /** The independent check of the idea's current lesson, if it is a fact or a procedure and has none. Returns whether it failed. */
  async function check(handle: SpaceHandle, ideaId: IdeaId, job: Job | null): Promise<boolean> {
    if (checking.has(ideaId)) return false;
    checking.add(ideaId);
    try {
      return await checkOnce(handle, ideaId, job);
    } finally {
      checking.delete(ideaId);
    }
  }

  async function checkOnce(handle: SpaceHandle, ideaId: IdeaId, job: Job | null): Promise<boolean> {
    const state = await handle.state();
    const idea = find(state, ideaId);
    if (!idea?.lesson || idea.lesson.checked || (idea.kind !== "fact" && idea.kind !== "procedure")) return false;
    const earlier = checkFailed.get(ideaId);
    if (earlier && deps.now() < earlier.retryAt) return false;
    const read = await textOf(handle, ideaId);
    if (!read || read.lesson.file !== idea.lesson.file) return false;
    if (job) setState(job, { checking: true });
    try {
      const { value, by } = await turn(job, () => {
        const asked = deps.teaching.check({ idea: { title: idea.title, kind: idea.kind }, points: idea.keyPoints.map((k) => ({ id: k.id, text: k.text })), lesson: [read.text.opener, ...read.text.cards].join("\n\n") }, idea.lesson!.by);
        if (job) job.stop = () => asked.stop();
        return asked.result;
      });
      if (job?.stopped) return false;
      await handle.recordCheck({ idea: ideaId, lesson: idea.lesson.file, by, ok: value.verdict.ok, independent: value.independent, ...(value.verdict.keyPoints.length > 0 ? { keyPoints: [...value.verdict.keyPoints] } : {}), ...(value.verdict.why ? { why: value.verdict.why } : {}) });
      checkFailed.delete(ideaId);
      await deps.changed();
      return !value.verdict.ok;
    } catch {
      // A check that could not be made is not written; it is asked for again after a pause.
      const failures = (earlier?.failures ?? 0) + 1;
      checkFailed.set(ideaId, { failures, retryAt: deps.now() + pause(failures) });
      return false;
    } finally {
      if (job) setState(job, { checking: false });
    }
  }

  /** Whether a failed check may be answered with a regeneration: only if the lesson before it did not also fail. */
  const mayRegenerate = (idea: IdeaView): boolean => idea.lesson?.checked?.ok !== false || idea.earlierLessons[0]?.checked?.ok !== false;

  const canRewrite = (idea: IdeaId): boolean => recent(idea).length < deps.rules().rewritesPerDay;

  // ---- the jobs ---------------------------------------------------------------------------------------------------
  function start(space: SpaceId, idea: IdeaId, again: boolean, priority: 0 | 1): Promise<void> {
    const had = jobs.get(idea);
    if (had && had.state.phase === "writing") {
      if (priority < had.priority) had.priority = priority;
      return had.done;
    }
    // Background work that failed waits out its pause; the learner asking (Retry) never does.
    if (had && had.state.phase === "failed" && priority === 1 && deps.now() < had.retryAt) return Promise.resolve();
    const handle = handleOf(space);
    if (!handle) return Promise.resolve();
    if (again) rewrites.set(idea, [...recent(idea), deps.now()]);
    const failed = had?.state.phase === "failed" ? had : null;
    const job: Job = { state: { phase: "writing", step: "lesson", preview: null, status: null, checking: false, error: null }, priority, stopped: false, stop: () => {}, space, done: Promise.resolve(), kept: failed?.kept ?? null, failures: failed?.failures ?? 0, retryAt: 0 };
    jobs.set(idea, job);
    notify();
    job.done = (async () => {
      try {
        const outcome = await write(job, handle, idea, again);
        if (job.stopped) throw new Stopped();
        job.failures = 0;
        if (outcome === "split") {
          jobs.delete(idea);
          await deps.changed();
          notify();
          return;
        }
        // The record is read again before "ready" is said, so Start the lesson, pressed at once, finds the lesson there.
        if (outcome === "written") await deps.changed();
        setState(job, { phase: "ready", step: null, preview: null, status: null });
        // Reports made while it was being written are not answered by it: the next lesson follows (as far as the day's rewrites allow).
        if (outcome === "written") {
          const after = find(await handle.state(), idea);
          if (after && after.complaints.length > 0 && canRewrite(idea)) detach(start(space, idea, true, 1));
        }
        // The check goes on quietly; a failure freezes the idea, and one regeneration follows.
        detach(
          (async () => {
            if (!(await check(handle, idea, job))) return;
            const now = find(await handle.state(), idea);
            if (now && !again && mayRegenerate(now)) await start(space, idea, true, 1);
          })(),
        );
        // Beside it, the rest of the bank: what was written is a first practice's worth, and upkeep brings it to the bank's size.
        if (outcome === "written") detach(maintainIdea(space, idea));
      } catch (e) {
        if (e instanceof Stopped || job.stopped) {
          if (jobs.get(idea) === job) jobs.delete(idea);
          notify();
          return;
        }
        job.failures++;
        job.retryAt = deps.now() + pause(job.failures);
        setState(job, { phase: "failed", step: null, preview: null, status: null, error: errorOf(e) });
      }
    })();
    return job.done;
  }

  /** Whether an idea's bank is short of its size (a lesson prepared ahead and not yet opened, whose upkeep was cut off). */
  const short = (idea: IdeaView): boolean => needsWhole(idea) || idea.keyPoints.some((k) => refillNeed(k, deps.now(), deps.rules()) !== null);

  /**
   * Whether upkeep has anything to do for an idea, read from the state alone (no file is read): a short bank, a spent transfer
   * case, a withdrawn question to replace, or a check never made that may be asked for now. Settling a Space with none is cheap.
   */
  const owed = (idea: IdeaView): boolean =>
    short(idea) ||
    idea.keyPoints.some((k) => spentTransfers(k).length > 0) ||
    (replacing.get(idea.id)?.length ?? 0) > 0 ||
    (!!idea.lesson && !idea.lesson.checked && (idea.kind === "fact" || idea.kind === "procedure") && deps.now() >= (checkFailed.get(idea.id)?.retryAt ?? 0));

  const lessonOf = async (space: SpaceId, idea: IdeaId) => {
    const handle = handleOf(space);
    return handle ? find(await handle.state(), idea) : undefined;
  };

  /** Spent transfer cases retired, short key points topped up, a whole-idea question added, and the check asked for if it was never made. One at a time per idea. */
  function maintainIdea(space: SpaceId, ideaId: IdeaId): Promise<void> {
    const running = upkeep.get(ideaId);
    if (running) return running;
    const work = (async () => {
      const handle = handleOf(space);
      if (!handle) return;
      try {
        const first = find(await handle.state(), ideaId);
        if (!first?.lesson || first.frozen) return;
        const read = await textOf(handle, ideaId);
        // The lesson the idea shows has not arrived yet (its file is still syncing): what is written now would be tied to an older lesson.
        if (!read || read.lesson.syncing || read.lesson.file !== first.lesson.file) return;
        for (const p of first.keyPoints) for (const q of spentTransfers(p)) await handle.retireQuestion(q, "spent");
        const state = await handle.state();
        const idea = find(state, ideaId)!;
        const rules = deps.rules();
        const now = deps.now();
        const cards = read.lesson.cards.map((c) => c.card);
        const facts = { space: { title: state.title, contexts: state.contexts }, idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis }, lesson: read.text };
        const contexts = contextsOf(idea);
        const points = pointsOf(idea, new Map(idea.keyPoints.map((k) => [k.id, { mustHaves: k.mustHaves.map((m) => m.text), wrongs: k.wrongs.map((w) => ({ text: w.text, why: w.why })) }])));
        const withdrawn = replacing.get(ideaId)?.splice(0) ?? [];
        for (const p of idea.keyPoints) {
          const mine = withdrawn.filter((w) => w.keyPoint === p.id);
          const short = refillNeed(p, now, rules);
          // A withdrawn question is replaced by one, whatever the bank still holds: the bank keeps its size for the key point.
          const need = mine.length > 0 ? { practice: Math.max(short?.practice ?? 0, mine.length), transfer: short?.transfer ?? false } : short;
          if (!need) continue;
          const ask: RefillInput = {
            ...facts,
            point: points.find((x) => x.id === p.id)!,
            others: idea.keyPoints.filter((k) => k.id !== p.id).map((k) => k.text),
            need,
            have: { types: [...new Set(p.bank.map((q) => q.type))], prompts: p.bank.map((q) => q.prompt), kinds: p.bank.flatMap((q) => kindOf(q) ?? []), contexts },
            ...(mine[0] ? { replaces: { prompt: mine[0].prompt, note: mine[0].note } } : {}),
          };
          try {
            const got = await turn(null, () => deps.teaching.refill(ask).result);
            if (got.value.questions.length > 0) await handle.addQuestions(got.value.questions, { file: read.lesson.file, cards }, got.by);
          } catch {
            // A refill that cannot be made now is asked for again at the next upkeep.
          }
        }
        if (needsWhole(idea)) {
          try {
            const got = await turn(null, () => deps.teaching.whole({ ...facts, points, have: { prompts: [], contexts } }).result);
            await handle.addQuestions(got.value.questions, { file: read.lesson.file, cards }, got.by);
          } catch {
            // Asked for again at the next upkeep.
          }
        }
        if (await check(handle, ideaId, null)) {
          const after = find(await handle.state(), ideaId);
          if (after && mayRegenerate(after)) await start(space, ideaId, true, 1);
        }
        await deps.changed();
      } catch {
        // Upkeep is quiet: the record is as it was, and it is tried again.
      }
    })();
    upkeep.set(ideaId, work);
    return work.finally(() => upkeep.delete(ideaId));
  }

  return {
    lessonState: (idea) => jobs.get(idea)?.state ?? null,
    async ensure(space, idea) {
      const view = await lessonOf(space, idea);
      if (!view || view.keyPoints.length === 0) return;
      if (view.lesson) {
        // It has one: upkeep goes on quietly, never in the learner's way (a failed job is cleared so Retry shows the lesson that is there).
        if (jobs.get(idea)?.state.phase !== "writing") jobs.delete(idea);
        notify();
        detach(maintainIdea(space, idea));
        return;
      }
      await start(space, idea, false, 0);
    },
    async prepareAhead(space) {
      const handle = handleOf(space);
      if (!handle) return;
      const state = await handle.state();
      const pick = nextNewIdeas(state, deps.rules().prepareAhead, deps.rules(), deps.now());
      await Promise.all(pick.filter((i) => find(state, i)?.lesson === null && (find(state, i)?.keyPoints.length ?? 0) > 0).map((i) => start(space, i, false, 1)));
    },
    async prepareFrom(space, from) {
      const handle = handleOf(space);
      if (!handle) return;
      const state = await handle.state();
      const pick = ideasFrom(state, from, deps.rules().prepareAhead);
      await Promise.all(pick.filter((i) => find(state, i)?.lesson === null).map((i) => start(space, i, false, 1)));
    },
    async regenerate(space, idea) {
      const view = await lessonOf(space, idea);
      if (view && view.keyPoints.length > 0) await start(space, idea, true, 0);
    },
    canRewrite,
    maintain: (space, idea) => maintainIdea(space, idea),
    async replaceQuestion(space, idea, keyPoint, withdrawn) {
      replacing.set(idea, [...(replacing.get(idea) ?? []), { keyPoint, ...withdrawn }]);
      // Upkeep already under way may have read the list before this one was added: wait for it, then go once more if anything is left.
      await upkeep.get(idea)?.catch(() => undefined);
      if ((replacing.get(idea)?.length ?? 0) > 0) await maintainIdea(space, idea).catch(() => undefined);
    },
    async settle(space) {
      const handle = handleOf(space);
      if (!handle) return;
      const state = await handle.state();
      const work: Promise<void>[] = [];
      for (const idea of ideasOf(state)) {
        if (!idea.lesson || jobs.get(idea.id)?.state.phase === "writing") continue;
        if (idea.frozen) {
          if (mayRegenerate(idea) && (canRewrite(idea.id) || idea.lesson.checked?.ok === false)) work.push(start(space, idea.id, true, 1));
        } else if (idea.complaints.length > 0 && canRewrite(idea.id)) {
          // Something the learner said was missing, and no lesson has answered it (the rewrite was lost or failed).
          work.push(start(space, idea.id, true, 1));
        } else if ((idea.opened || short(idea)) && owed(idea)) work.push(maintainIdea(space, idea.id));
      }
      await Promise.all(work);
    },
    stop(idea) {
      const job = jobs.get(idea);
      if (!job) return;
      job.stopped = true;
      job.stop();
      jobs.delete(idea);
      notify();
    },
    forgetSpace(space) {
      for (const [idea, job] of [...jobs]) if (job.space === space) this.stop(idea);
    },
    async idle() {
      while (quiet.size > 0 || upkeep.size > 0) await Promise.all([...quiet, ...upkeep.values()]);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
