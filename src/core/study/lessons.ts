/**
 * The lesson cache: which ideas have a lesson and a question bank, and when
 * they are written. One store of "work in progress" that the workspace holds
 * and the screens draw (`lessonState(idea)`).
 *
 * Hides: that an idea's lesson, its must-haves and wrong answers, its checklist
 * and its first bank are one piece of work (the lesson is written, then the
 * first bank from the lesson, then what is short is topped up at once); that a
 * first lesson is kept as soon as it passes, with its cards' quick checks, and
 * its first bank added when it is written, so the learner reads and answers
 * the lesson while the bank is written (a bank that fails then leaves the bank
 * short, for upkeep to fill, never the lesson unkept), while a lesson written
 * again is kept with its bank, all or none, so the one it replaces stays whole
 * until then (a failure or a stop leaves the record as it was); that the first
 * bank is only what a first practice
 * needs (the rules' `firstBank` per key point and the whole-idea question), so
 * the learner's wait is one short reply, and the rest of the bank (up to the
 * size its key point's weight gives, `bankSizeOf`, and the transfer cases) is upkeep's, written ahead
 * when practice on the idea the learner is on is about to run out
 * (`runningOut` in learning/), or when they ask for more (Keep practising, I
 * already know this), never in Practice's way, and in one call for all the
 * idea's short key points; that a lesson that passed is kept in memory when its bank fails,
 * so Retry asks for the bank alone; that an idea without a lesson is written
 * when opened (streamed, ahead of everything else) and the next New ideas are
 * prepared ahead, in the order learning/ says they are met (`ideasFrom`)
 * from where the learner is (an idea opened, a Space opened), only the rules'
 * `prepareAhead` of them, and only in the Space on screen; that a
 * prepared lesson is only written, never opened or read, so it counts for
 * nothing until the learner reads it; that each piece of work is asked for
 * (the learner opened the lesson, Retry, Keep practising, I already know
 * this) or prepared ahead (everything else), decided when it is made and
 * never by where the learner goes, except that work prepared ahead which
 * the learner then asks for becomes theirs (never the other way); that work
 * asked for always finishes, wherever the learner goes and whatever Prepare
 * ahead says, and only Stop or its Space going ends it; that where the
 * learner is only orders the waiting line (the idea on screen, then the
 * Space on screen, then elsewhere); that an idea is written once however often it is asked for
 * (two windows asking write one lesson: the write itself is refused if the idea
 * has a lesson by then); that an idea which cannot be taught as one is split in
 * the record, but only when its first lesson is written, never in a
 * regeneration; the independent check of facts and procedures (once per
 * lesson; a failure freezes the idea and one regeneration follows); the
 * upkeep of banks (a spent transfer case is retired, the idea's key
 * points topped up to the bank's size and a missing whole-idea question added,
 * but only as said above: an idea prepared ahead keeps its first bank until the
 * learner practises it); that a question reported as wrong is replaced by the same upkeep, one
 * question for its key point, told what the learner said (`answerReport`
 * decides what answers a report); that no work is prepared ahead for a Space
 * the learner has not opened since the app started (what an earlier run left
 * owed there waits until they do);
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
 * upkeep still fills a short bank); that work prepared ahead that failed is not tried again at once but
 * after a pause that doubles up to a cap, and upkeep that left a bank short for the same reason waits
 * the same way (a new reason, such as an answer, does not wait); and that the day's rewrites and the
 * failed checks are kept in the device folder, so a restart lifts neither cap.
 *
 * What a caller may rely on: no method throws; a failure is in the idea's state
 * (`error`, with the model's code so a screen can link to Settings › Model when
 * no model is chosen) and the record is as it was; `stop` is safe at any moment
 * and nothing is written after it; asking for an idea already being written
 * joins that work; `ensure` and `regenerate` finish when the lesson is written
 * (or has failed), never waiting for its check, a regeneration that follows it,
 * or upkeep: those go on quietly (`idle` waits for them, for tests).
 */
import { kindOf } from "../learning/kinds";
import type { IdeaId, KeyPointId, SpaceId } from "../ids";
import { ModelError, NEAR, toModelError, type Models, type Work as Calls } from "../models/models";
import { RecordError } from "../record/context";
import { bankShort, firstNeed, firstSizeOf, haveOf, needsWhole, refillNeed, runningOut, spentTransfers, weightOf } from "../learning/bank";
import { ideasFrom, type Place } from "../learning";
import { DAY_MS } from "../learning/schedule";
import type { Rules } from "../learning/rules";
import type { ModelErrorCode, ModelStatus } from "../port";
import { ideaIn, type IdeaView, type SpaceState } from "../record/replay";
import type { LearningRecord } from "../record/record";
import type { SpaceHandle, TeachingQuestion } from "../record/space";
import type { LessonId, ModelRef, Question } from "../types";
import { MAX_COMPLAINTS } from "../teaching";
import type { BankPoint, Complaint, LessonPreview, LessonText, LessonWritten, RefillInput, RefillPoint, Teaching as Teacher } from "../teaching";

interface LessonError {
  readonly code: ModelErrorCode | "RECORD";
  readonly message: string;
}

/**
 * Where an idea's lesson stands: "writing" (the model is at work; `preview` is what the lesson has said so far, `step` which
 * part), "ready" (it is in the record; `checking` while the independent check runs; `step` "questions" while a first lesson's
 * first bank is still being written, the lesson and its quick checks there to be read and answered meanwhile), or "failed"
 * (why, and Retry is `ensure`).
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

/** Whether the job is at work: writing the lesson, or (a first lesson, kept) writing its first bank. */
const busy = (state: LessonState | null): boolean => state?.phase === "writing" || state?.step === "questions";

export interface Lessons {
  /** An idea's lesson work, or null if none has been started or it was stopped. */
  lessonState(idea: IdeaId): LessonState | null;
  /**
   * Writes the idea's lesson and bank if it has none: the learner asked for it (Start, Retry), so it finishes wherever they go, and
   * a lesson being prepared ahead for the idea becomes theirs, as does a kept lesson's first bank still being written (returned at
   * once). An idea that has one, and no job at work, only gets its upkeep, quietly.
   */
  ensure(space: SpaceId, idea: IdeaId): Promise<void>;
  /**
   * Prepares ahead the lessons the learner is about to need, in the order they meet them (`ideasFrom`): from an idea
   * they opened, the ones after it (the idea itself is written when the learner starts it, in their turn); with no place (the Space
   * opened), from the Space's next New idea. Only the first `prepareAhead` of those (an idea cooling down after a failure takes no
   * place), and of them only the ones with no lesson; only for the Space on screen (`show`): a Space the learner is not working in
   * is never prepared ahead.
   */
  prepare(space: SpaceId, from?: Place): Promise<void>;
  /** The idea on screen (null for none): its work goes first in the waiting line. Who asked for work does not change with it. */
  focus(idea: IdeaId | null): void;
  /**
   * The Space on screen (null for none): its work goes before every other Space's in the waiting line, and only it is prepared
   * ahead. A Space once shown is opened for the rest of the session: only opened Spaces are settled.
   */
  show(space: SpaceId | null): void;
  /** Writes the idea's lesson afresh (a split or a merge changed the idea, or its check failed), told what was reported. The old one stays until the new one is written. */
  regenerate(space: SpaceId, idea: IdeaId): Promise<void>;
  /**
   * A learner's report on the idea is in the record: starts the work that answers it, prepared ahead, and says which. A question
   * reported as wrong and withdrawn is replaced by one on its key point, told its prompt and what the learner said, so the bank keeps
   * its size (a whole-idea or transfer question is left to upkeep: "none"); anything else (a card, the lesson, a question it did not
   * teach) has the lesson written again, unless that has been done `rewritesPerDay` times in the last day ("capped": the report
   * waits in the record for a later rewrite). The day's rewrites are counted again when the rewrite starts (Prepare ahead may hold it
   * till later): refused then, the report waits in the record the same way. Returns at once; `idle` waits for the work.
   */
  answerReport(space: SpaceId, idea: IdeaId, report: LessonReport): ReportAnswer;
  /**
   * Upkeep of the idea's bank and its check: retires spent transfer cases, writes withdrawn questions' replacements, asks for the
   * check if none was made, and tops the bank up: when the idea is on screen and a key point is running out (`runningOut`), every
   * key point short of the bank's size, in one call (and a whole-idea question if it has none). `urgent`: the learner asked for more
   * (it is asked for, and upkeep already under way becomes so), so the bank is topped up whether or not it is running out. Upkeep that left
   * the bank short (the model failed, or wrote what did not count) waits a pause that doubles before it tries the same again.
   */
  maintain(space: SpaceId, idea: IdeaId, urgent?: boolean): Promise<void>;
  /**
   * The Space's owed lesson work, prepared ahead: regenerates frozen ideas (a failed check once), rewrites a lesson for reports
   * no lesson has answered (the rewrite was lost to a restart, or failed), and does the upkeep its ideas owe (above). Cheap when
   * nothing is owed: it reads the Space's state and asks no model. Never prepares ahead. Nothing for a Space not opened this session.
   */
  settle(space: SpaceId): Promise<void>;
  /** Ends an idea's lesson work (the learner pressed Stop); nothing is written. */
  stop(idea: IdeaId): void;
  /** The Space is gone: ends the work of its ideas. */
  forgetSpace(space: SpaceId): void;
  /** Resolves when no quiet work (a check, the regeneration after one, upkeep) is left. */
  idle(): Promise<void>;
  /** How many model calls wait for a turn now (read-only: what the model work feed shows as queued). */
  queued(): number;
  /** Calls `listener` whenever that number may have changed. Returns the unsubscribe. */
  onQueue(listener: () => void): () => void;
  subscribe(listener: () => void): () => void;
}

/** A learner's report, as the work answering it needs it: what was said, of what, and for a question, which and whether it was withdrawn. */
export interface LessonReport {
  readonly what: "error" | "notTaught";
  readonly on: "question" | "card" | "lesson";
  /** The question reported, when `on` is "question". */
  readonly question?: Pick<Question, "keyPoints" | "type" | "prompt">;
  /** The record withdrew the question (reported as wrong). */
  readonly retired: boolean;
  /** What the learner said, cleaned; null for nothing. */
  readonly note: string | null;
}

/** The work a report started: a question to take a withdrawn one's place, the lesson written again, none (past the day's rewrites: "capped"), or none needed. */
export type ReportAnswer = "replace" | "rewrite" | "capped" | "none";

interface LessonsDeps {
  models: Models;
  teaching: Teacher;
  record(): LearningRecord | null;
  rules(): Rules;
  /** The clock's now (ms): what "unseen in 21 days" and the pause after a failure are counted from. */
  now(): number;
  /** Where the day's rewrites and the failed checks are kept across a restart (a device file); none: only in memory. */
  memory?: { read(): Promise<string | null>; write(text: string): Promise<void> };
  /** The record changed: read it again (and tell the UI). */
  changed(): Promise<void>;
}

/** The pause before work prepared ahead that failed is tried again: this long after the first failure, doubling, never more than the cap. */
export const RETRY_FIRST_MS = 30_000;
const RETRY_CAP_MS = 3_600_000;
const pause = (failures: number): number => Math.min(RETRY_CAP_MS, RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1));

const errorOf = (e: unknown): LessonError => {
  if (e instanceof RecordError) return { code: "RECORD", message: "That idea is no longer there, so nothing was saved." };
  const m = toModelError(e);
  return { code: m.code, message: m.message };
};

const ideasOf = (state: SpaceState): IdeaView[] => state.areas.flatMap((a) => a.ideas);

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

/** Work that asks for model calls: who asked and how near it is (the scheduler's), and whether it was stopped. */
interface Work extends Calls {
  readonly stopped: () => boolean;
  /** Told of each call as it is made, so the work's owner can end it. */
  readonly onCall?: (stop: () => void) => void;
}

interface Job {
  idea: IdeaId;
  state: LessonState;
  /** The learner asked for it (Start, Retry); false: prepared ahead. Turns true if they ask for it meanwhile, never back. */
  asked: boolean;
  /** A lesson written again (not the idea's first). */
  again: boolean;
  /** Its calls' place in the queue. */
  work: Work;
  stopped: boolean;
  stop: () => void;
  space: SpaceId;
  done: Promise<void>;
  kept: Kept | null;
  /** How many times in a row it failed, and when work prepared ahead may try again. */
  failures: number;
  retryAt: number;
}

/** Upkeep under way for an idea. */
interface UpkeepEntry {
  done: Promise<void>;
  urgent: boolean;
  space: SpaceId;
  stopped: boolean;
  stop: () => void;
  /** Whether it has decided to top the bank up (null until it has decided): an ask that comes after a "no" is not lost. */
  toppingUp: boolean | null;
  /** Asked for again after it decided not to top up: once more when it is over (urgent if any such ask was). */
  again: { urgent: boolean } | null;
}

export function createLessons(deps: LessonsDeps): Lessons {
  const jobs = new Map<IdeaId, Job>();
  /** Upkeep under way, one per idea: when it is over, and whether the learner asked for it (`urgent`: it may turn so while it waits or runs, never back). */
  const upkeep = new Map<IdeaId, UpkeepEntry>();
  /** Withdrawn questions waiting for upkeep to write their replacements. */
  const replacing = new Map<IdeaId, { keyPoint: KeyPointId; prompt: string; note: string | null; failures: number; retryAt: number }[]>();
  /** When each idea's lesson was last written again (the last day's). */
  const rewrites = new Map<IdeaId, number[]>();
  const recent = (idea: IdeaId): number[] => (rewrites.get(idea) ?? []).filter((at) => deps.now() - at < DAY_MS);
  const checkFailed = new Map<IdeaId, { failures: number; retryAt: number }>();
  /** Upkeep that left an idea's bank short, and why: the same reason waits for `retryAt`; a new one (an answer, a report) does not. */
  const upkeepPaused = new Map<IdeaId, { tries: number; retryAt: number; reason: string }>();
  // The day's rewrites and the failed checks outlive a restart, so neither cap is lifted by one (read once, written on each change).
  const loaded: Promise<void> = (async () => {
    try {
      const kept = JSON.parse((await deps.memory?.read()) ?? "{}") as { rewrites?: Record<string, number[]>; checks?: Record<string, { failures: number; retryAt: number }> };
      for (const [idea, at] of Object.entries(kept.rewrites ?? {})) if (Array.isArray(at) && at.every((n) => typeof n === "number")) rewrites.set(idea as IdeaId, at);
      for (const [idea, c] of Object.entries(kept.checks ?? {})) if (typeof c?.failures === "number" && typeof c.retryAt === "number") checkFailed.set(idea as IdeaId, { failures: c.failures, retryAt: c.retryAt });
    } catch {
      // Nothing kept, or not readable: memory starts empty.
    }
  })();
  const remember = (): void => {
    if (!deps.memory) return;
    const rewritesNow = Object.fromEntries([...rewrites.keys()].map((i) => [i, recent(i)] as const).filter(([, at]) => at.length > 0));
    // The memory of rewrites and failures is a cache: lost, it only lets a rewrite come sooner.
    void deps.memory.write(JSON.stringify({ rewrites: rewritesNow, checks: Object.fromEntries(checkFailed) })).catch(() => undefined);
  };
  /** Rewrites owed while Prepare ahead was off, by idea: settling their Space writes them. */
  const owedRewrites = new Map<IdeaId, SpaceId>();
  const quiet = new Set<Promise<void>>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  /** Whether Prepare ahead is on: the one reading of the setting, which work prepared ahead waits for (asked-for work never does). */
  const aheadOn = async (): Promise<boolean> => (await deps.models.workSettings()).prepareAhead;

  /** Runs `work` on its own, remembered so `idle` can wait for it; it never throws. */
  const detach = (work: Promise<void>): void => {
    const p: Promise<void> = work.catch(() => undefined).finally(() => quiet.delete(p));
    quiet.add(p);
  };

  // ---- lesson work at the model scheduler -------------------------------------------------------------------------
  /**
   * The idea and the Space on screen; undefined until told (then every idea and every Space is on screen). They only say how near
   * work is (`distance`: the idea on screen, the Space on screen, elsewhere), which orders the waiting line; who asked for work is
   * the work's own, fixed when it is made.
   */
  let focused: IdeaId | null | undefined;
  let shown: SpaceId | null | undefined;
  /** The Spaces shown since the app started: the only ones whose owed work is done (until told, every Space is). */
  const opened = new Set<SpaceId>();
  const onScreen = (idea: IdeaId) => focused === undefined || focused === idea;
  const spaceShown = (space: SpaceId) => shown === undefined || shown === space;
  const openedHere = (space: SpaceId) => shown === undefined || opened.has(space);
  const distance = (space: SpaceId, idea: IdeaId) => (!spaceShown(space) ? NEAR.elsewhere : onScreen(idea) ? NEAR.idea : NEAR.space);
  const pump = () => deps.models.refreshWork();
  const workOf = (space: SpaceId, idea: IdeaId, asked: () => boolean, stopped: () => boolean = () => false, onCall?: (stop: () => void) => void): Work => ({ asked, distance: () => distance(space, idea), stopped, ...(onCall ? { onCall } : {}) });
  async function turn<T>(work: Work, call: () => { result: Promise<T>; stop(): void }): Promise<T> {
    if (work.stopped()) throw new Stopped();
    const made = call();
    work.onCall?.(() => made.stop());
    return made.result;
  }

  const setState = (job: Job, change: Partial<LessonState>) => {
    job.state = { ...job.state, ...change };
    notify();
  };

  const handleOf = (space: SpaceId): SpaceHandle | null => deps.record()?.space(space) ?? null;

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
   * Asks for what the key points still need for a first practice, all in one call, and the whole-idea question Explain it asks,
   * in the job's turn; a call that fails is left for upkeep. Adds to `questions`. Only a first bank the filters left short pays this.
   */
  async function topUp(job: Job, facts: { space: RefillInput["space"]; idea: RefillInput["idea"]; lesson: LessonText; about?: RefillInput["about"] }, points: readonly BankPoint[], questions: TeachingQuestion[], contexts: readonly string[]): Promise<void> {
    const rules = deps.rules();
    const used = () => [...contexts, ...questions.flatMap((q) => (q.context ? [q.context] : []))];
    const short: RefillPoint[] = points.flatMap((point) => {
      const need = firstNeed(point.id, weightOf(point), questions, rules);
      if (!need) return [];
      const mine = questions.filter((q) => q.keyPoints.length === 1 && q.keyPoints[0] === point.id);
      return [{ point, need, have: { types: [...new Set(mine.map((q) => q.type))], prompts: mine.map((q) => q.prompt), kinds: mine.flatMap((q) => kindOf(q) ?? []) } }];
    });
    if (short.length > 0) {
      const ask: RefillInput = { ...facts, points: short, others: points.filter((p) => !short.some((s) => s.point.id === p.id)).map((p) => p.text), contexts: used() };
      try {
        const got = await turn(job.work, () => {
          const more = deps.teaching.refill(ask, job.work);
          job.stop = () => more.stop();
          return more;
        });
        questions.push(...got.value.questions);
      } catch (e) {
        if (e instanceof Stopped || job.stopped) throw new Stopped();
      }
    }
    if (points.length > 1 && !questions.some((q) => q.keyPoints.length > 1)) {
      try {
        const got = await turn(job.work, () => {
          const made = deps.teaching.whole({ ...facts, points, have: { prompts: [], contexts: used() } }, job.work);
          job.stop = () => made.stop();
          return made;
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
    const idea = ideaIn(state, ideaId);
    if (!idea || idea.keyPoints.length === 0) throw new RecordError("not-found", "no idea");
    const expect = idea.lesson?.id ?? null;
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
      const { value, by } = await turn(job.work, () => {
        const made = deps.teaching.lesson({ space: { title: state.title, kind: state.kind }, idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis }, points, about: { space: job.space, idea: ideaId }, rules, ...(again ? { again: { why, complaints } } : {}) }, (preview) => {
          if (!job.stopped) setState(job, { preview });
        }, (status) => {
          if (!job.stopped) setState(job, { status });
        }, job.work);
        job.stop = () => made.stop();
        return made;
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
    const teaching = (questions: readonly TeachingQuestion[], questionsBy: ModelRef) =>
      handle.setTeaching(ideaId, { lesson: { opener: lesson.opener, cards: lesson.cards, by: kept.by }, criteria: lesson.criteria, checklist: lesson.checklist, questions, questionsBy, ...(told.length > 0 ? { told: told.map((c) => c.id) } : {}) }, { expect });

    // A first lesson is kept now, with its cards' quick checks (the lesson's model wrote them): the learner reads and answers
    // while its bank is written. A lesson written again is kept with its bank, all at once, so the bank it replaces stays whole until then.
    let lessonKept: LessonId | null = null;
    if (!again) {
      setState(job, { step: "saving", status: null });
      lessonKept = await teaching(lesson.checks, kept.by);
      job.kept = null;
      if (lessonKept === null) return "elsewhere";
      // Said before the record is read again, so nothing that reading wakes (upkeep, a settle) finds the idea between jobs.
      setState(job, { phase: "ready", step: "questions", preview: null, status: null });
      await deps.changed();
      live();
    } else setState(job, { step: "questions", status: null });

    const criteria = new Map(lesson.criteria.map((c) => [c.keyPoint, c]));
    const facts = { space: { title: state.title, contexts: state.contexts }, idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis }, lesson: { opener: lesson.opener.text, cards: lesson.cards.map((c) => c.text) }, about: { space: job.space, idea: ideaId } };
    const points = pointsOf(idea, criteria);
    const used = contextsOf(idea);
    const questions: TeachingQuestion[] = [...lesson.checks];
    let bankBy: ModelRef | null = null;
    try {
      const bank = await turn(job.work, () => {
        const missed = told.flatMap((c) => (c.what === "notTaught" && c.question ? [c.question.prompt] : []));
        // Only what a first practice needs: the learner may wait for this one. The rest of the bank is upkeep's, after it is written.
        const making = deps.teaching.bank({ ...facts, points: points.map((p) => ({ ...p, practice: firstSizeOf(weightOf(p), rules) })), used, ...(missed.length > 0 ? { missed } : {}) }, (status) => {
          if (!job.stopped) setState(job, { status });
        }, job.work);
        job.stop = () => making.stop();
        return making;
      });
      live();
      bankBy = bank.by;
      questions.push(...bank.value.questions);
    } catch (e) {
      // A first lesson is kept already: a bank that failed leaves it short, and upkeep writes what it lacks.
      if (e instanceof Stopped || job.stopped || again) throw e;
    }
    await topUp(job, facts, points, questions, used);
    live();

    if (lessonKept !== null) {
      // What the first lesson's bank came to, added to it: the cards it names are the kept lesson's.
      const bank = questions.slice(lesson.checks.length);
      const now = ideaIn(await handle.state(), ideaId)?.lesson;
      // Another lesson took its place meanwhile (another device): this bank was written for the one before, so it is not added.
      try {
        if (bank.length > 0 && now?.id === lessonKept) await handle.addQuestions(bank, { lesson: lessonKept, cards: now.cards.map((c) => c.card) }, bankBy ?? kept.by);
      } catch {
        // The lesson is kept: a bank that could not be added leaves it short, and upkeep writes what it lacks.
      }
      return "written";
    }

    // Topped up as far as could be, once; upkeep brings it to the bank's size from there. A rewrite too thin to study from is not
    // written (thinner than the refill threshold, or than the first bank itself if the rules ask for a smaller one).
    for (const p of points) {
      if (haveOf(p.id, questions, () => true, () => true).practice < Math.min(rules.refillBelow, rules.firstBank)) throw new ModelError("INVALID", "The model could not write enough questions for this idea. Try again.");
    }
    setState(job, { step: "saving", status: null });
    const written = await teaching(questions, bankBy ?? kept.by);
    job.kept = null;
    return written === null ? "elsewhere" : "written";
  }

  /**
   * Checks under way, by idea: the lesson's job and its upkeep both ask, and one call answers both (the second is told it did not
   * fail). Each keeps its Space and its stop, so its Space going ends it, whoever asked.
   */
  const checking = new Map<IdeaId, { space: SpaceId; stopped: boolean; stop: () => void }>();

  /** The independent check of the idea's current lesson, if it is a fact or a procedure and has none. Returns whether it failed. */
  async function check(space: SpaceId, handle: SpaceHandle, ideaId: IdeaId, job: Job | null): Promise<boolean> {
    if (!(await aheadOn())) return false;
    if (checking.has(ideaId)) return false;
    const under = { space, stopped: false, stop: () => {} };
    checking.set(ideaId, under);
    try {
      return await checkOnce(space, handle, ideaId, job, under);
    } finally {
      checking.delete(ideaId);
    }
  }

  async function checkOnce(space: SpaceId, handle: SpaceHandle, ideaId: IdeaId, job: Job | null, under: { stopped: boolean; stop: () => void }): Promise<boolean> {
    const state = await handle.state();
    const idea = ideaIn(state, ideaId);
    if (!idea?.lesson || idea.lesson.checked || (idea.kind !== "fact" && idea.kind !== "procedure")) return false;
    const earlier = checkFailed.get(ideaId);
    if (earlier && deps.now() < earlier.retryAt) return false;
    const read = await textOf(handle, ideaId);
    if (!read || read.lesson.id !== idea.lesson.id) return false;
    if (job) setState(job, { checking: true });
    try {
      // The check is never asked for: it waits for Prepare ahead (`check`), whoever asked for the lesson.
      const checkWork = workOf(space, ideaId, () => false, () => under.stopped || !!job?.stopped, (stop) => (under.stop = stop));
      const { value, by } = await turn(checkWork, () => {
        const asked = deps.teaching.check({ idea: { title: idea.title, kind: idea.kind }, about: { space: handle.id, idea: ideaId }, points: idea.keyPoints.map((k) => ({ id: k.id, text: k.text })), lesson: [read.text.opener, ...read.text.cards].join("\n\n") }, idea.lesson!.by, checkWork);
        if (job) job.stop = () => asked.stop();
        return asked;
      });
      if (job?.stopped || under.stopped) return false;
      await handle.recordCheck({ idea: ideaId, lesson: idea.lesson.id, by, ok: value.verdict.ok, independent: value.independent, ...(value.verdict.keyPoints.length > 0 ? { keyPoints: [...value.verdict.keyPoints] } : {}), ...(value.verdict.why ? { why: value.verdict.why } : {}) });
      if (checkFailed.delete(ideaId)) remember();
      await deps.changed();
      return !value.verdict.ok;
    } catch {
      // Ended (its Space went): nothing is written, and nothing waits.
      if (under.stopped || job?.stopped) return false;
      // A check that could not be made is not written; it is asked for again after a pause.
      const failures = (earlier?.failures ?? 0) + 1;
      checkFailed.set(ideaId, { failures, retryAt: deps.now() + pause(failures) });
      remember();
      return false;
    } finally {
      if (job) setState(job, { checking: false });
    }
  }

  /** Whether a failed check may be answered with a regeneration: only if the lesson before it did not also fail. */
  const mayRegenerate = (idea: IdeaView): boolean => idea.lesson?.checked?.ok !== false || idea.earlierLessons[0]?.checked?.ok !== false;

  /**
   * Why a lesson is written, and what follows from it: the one policy every start goes by.
   * - `asked`: the learner asked for it, so it runs whatever Prepare ahead says, its calls go first, and a failure's pause does
   *   not hold it; otherwise it is prepared ahead and waits for Prepare ahead.
   * - `again`: the idea has a lesson and this replaces it, counted among the day's rewrites (`rewritesPerDay`).
   * - `capped`: refused once the day's rewrites are used up.
   * - `owed`: refused while Prepare ahead is off, it is kept and written when its Space is next settled. Reports need no such
   *   memory: they wait in the record, where settling finds them and counts the day's rewrites again.
   */
  const WHY = {
    /** The learner opened the lesson (Start, Retry). */
    opened: { asked: true, again: false, capped: false, owed: false },
    /** One of the next New ideas, prepared ahead (`prepare`). */
    ahead: { asked: false, again: false, capped: false, owed: false },
    /** Reports no lesson has answered yet: just made (`answerReport`), made while the last one was written, or lost to a restart or a failure. */
    reports: { asked: false, again: true, capped: true, owed: false },
    /** Its check failed: the one regeneration that follows, whatever the day's rewrites. */
    check: { asked: false, again: true, capped: false, owed: false },
    /** `regenerate`: a split or a merge changed the idea. */
    regenerate: { asked: false, again: true, capped: false, owed: true },
  } as const;
  type Why = keyof typeof WHY;
  /** Whether the day's rewrites refuse a lesson written for `why` now. */
  const refused = (idea: IdeaId, why: Why): boolean => WHY[why].capped && recent(idea).length >= deps.rules().rewritesPerDay;

  /**
   * A withdrawn question's replacement, asked of upkeep (told the prompt and what the learner said), so the bank keeps its size.
   * Resolves when that upkeep is over; never throws.
   */
  /** The withdrawn questions whose replacement may be asked for now (one that failed waits out a pause that doubles). */
  const dueReplacements = (idea: IdeaId) => (replacing.get(idea) ?? []).filter((w) => deps.now() >= w.retryAt);
  async function replaceQuestion(space: SpaceId, idea: IdeaId, keyPoint: KeyPointId, withdrawn: { prompt: string; note: string | null }): Promise<void> {
    replacing.set(idea, [...(replacing.get(idea) ?? []), { keyPoint, ...withdrawn, failures: 0, retryAt: 0 }]);
    // Upkeep already under way may have read the list before this one was added: wait for it, then go once more if anything is left.
    // Upkeep that failed has reported itself; this only waits for it to end.
    await upkeep.get(idea)?.done.catch(() => undefined);
    if (dueReplacements(idea).length > 0) await maintainIdea(space, idea).catch(() => undefined);
  }

  // ---- the jobs ---------------------------------------------------------------------------------------------------
  /** A lesson that failed and waits out its pause: preparing ahead leaves it alone (`start` would do nothing), so it takes no place among those prepared. */
  const coolingDown = (idea: IdeaId): boolean => {
    const had = jobs.get(idea);
    return !!had && had.state.phase === "failed" && deps.now() < had.retryAt;
  };
  /** The learner asked for a job prepared ahead: it is theirs from now on, never back; its calls waiting go first. */
  const promote = (job: Job): void => {
    if (job.asked) return;
    job.asked = true;
    pump();
  };
  /** Writes the idea's lesson for `why` (the policy is `WHY`'s); joins the work if it is being written already. */
  async function start(space: SpaceId, idea: IdeaId, why: Why): Promise<void> {
    const { asked, again, owed } = WHY[why];
    if (refused(idea, why)) return;
    if (!asked && !(await aheadOn())) {
      if (owed) owedRewrites.set(idea, space);
      return;
    }
    if (owed) owedRewrites.delete(idea);
    const had = jobs.get(idea);
    if (had && busy(had.state)) {
      // Asked for while it was being prepared ahead: it becomes the learner's, as it is (nothing is started again).
      if (asked) promote(had);
      return had.done;
    }
    // Work prepared ahead that failed waits out its pause; the learner asking (Retry) never does.
    if (had && had.state.phase === "failed" && !asked && deps.now() < had.retryAt) return;
    const handle = handleOf(space);
    if (!handle) return;
    if (again) {
      rewrites.set(idea, [...recent(idea), deps.now()]);
      remember();
    }
    const failed = had?.state.phase === "failed" ? had : null;
    const job: Job = { idea, state: { phase: "writing", step: "lesson", preview: null, status: null, checking: false, error: null }, asked, again, stopped: false, stop: () => {}, space, done: Promise.resolve(), kept: failed?.kept ?? null, failures: failed?.failures ?? 0, retryAt: 0,
      work: workOf(space, idea, () => job.asked, () => job.stopped),
    };
    jobs.set(idea, job);
    const release = deps.models.reserveWork(job.work);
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
          const after = ideaIn(await handle.state(), idea);
          if (after && after.complaints.length > 0) detach(start(space, idea, "reports"));
        }
        // The check goes on quietly; a failure freezes the idea, and one regeneration follows.
        detach(
          (async () => {
            if (!(await check(space, handle, idea, job))) return;
            const now = ideaIn(await handle.state(), idea);
            if (now && !again && mayRegenerate(now)) await start(space, idea, "check");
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
      } finally {
        release();
      }
    })();
    return job.done;
  }

  /** Why an idea's bank is short, as upkeep would ask for it: the same reason after a run means the run did not help. */
  const reasonOf = (idea: IdeaView): string => JSON.stringify([needsWhole(idea), idea.keyPoints.map((k) => refillNeed(k, deps.now(), deps.rules()))]);
  /** Whether upkeep may ask a model to top the idea's bank up now: not while the same shortfall waits out its pause. */
  const mayTopUp = (idea: IdeaView): boolean => {
    const paused = upkeepPaused.get(idea.id);
    return !paused || paused.reason !== reasonOf(idea) || deps.now() >= paused.retryAt;
  };

  /** Whether an idea's bank is short of its size. */
  const short = (idea: IdeaView): boolean => bankShort(idea, deps.now(), deps.rules());

  /** Whether the idea's bank is topped up ahead now: the learner is on it and it lacks its whole-idea question, or practice on a key point is about to run out. */
  const dueTopUp = (idea: IdeaView): boolean => onScreen(idea.id) && (needsWhole(idea) || idea.keyPoints.some((k) => runningOut(k, deps.now(), deps.rules())));

  /**
   * Whether upkeep has anything to do for an idea, read from the state alone (no file is read): a top-up due, a spent transfer
   * case, a withdrawn question to replace, or a check never made that may be asked for now. Settling a Space with none is cheap.
   */
  const owed = (idea: IdeaView): boolean =>
    (dueTopUp(idea) && mayTopUp(idea)) ||
    idea.keyPoints.some((k) => spentTransfers(k).length > 0) ||
    dueReplacements(idea.id).length > 0 ||
    (!!idea.lesson && !idea.lesson.checked && (idea.kind === "fact" || idea.kind === "procedure") && deps.now() >= (checkFailed.get(idea.id)?.retryAt ?? 0));

  const lessonOf = async (space: SpaceId, idea: IdeaId) => {
    const handle = handleOf(space);
    return handle ? ideaIn(await handle.state(), idea) : undefined;
  };

  /** Writes the idea's lesson again for `why`, if the idea is still there with key points to teach (a split or a merge may have changed it). */
  async function rewrite(space: SpaceId, idea: IdeaId, why: Why): Promise<void> {
    const view = await lessonOf(space, idea);
    if (!view || view.keyPoints.length === 0) return;
    await start(space, idea, why);
  }

  /**
   * Spent transfer cases retired, withdrawn questions replaced, the bank topped up when it is due (or the learner asked: `urgent`), and
   * the check asked for if it was never made. Every key point's questions come in one call. One at a time per idea: asked for again while it runs, the same upkeep is returned, and it becomes the learner's if `urgent` (its
   * calls waiting go first, and run with Prepare ahead off), never a second one beside it. Asked for again after it decided not
   * to top the bank up (practice ran low, or the learner asked for more, while it ran), it goes once more when it is over (asks made
   * meanwhile coalesce into that one), and the promise returned covers that too.
   */
  function maintainIdea(space: SpaceId, ideaId: IdeaId, urgent = false): Promise<void> {
    const running = upkeep.get(ideaId);
    if (running) {
      if (urgent && !running.urgent) {
        running.urgent = true;
        pump();
      }
      if (running.toppingUp === false && !running.stopped) running.again = { urgent: urgent || (running.again?.urgent ?? false) };
      return running.done;
    }
    const entry: UpkeepEntry = { done: Promise.resolve(), urgent, space, stopped: false, stop: () => {}, toppingUp: null, again: null };
    const calls = workOf(space, ideaId, () => entry.urgent, () => entry.stopped, (stop) => (entry.stop = stop));
    const release = deps.models.reserveWork(calls);
    const work = (async () => {
      // Urgency is read after the settings: upkeep raised while they were read goes on.
      if (!(await aheadOn()) && !entry.urgent) {
        entry.toppingUp = false;
        return;
      }
      // A first lesson's job is still at work (being kept, or writing its first bank): upkeep follows it, never beside it.
      // A rewrite under way leaves upkeep of the lesson it replaces alone, as before.
      const job = jobs.get(ideaId);
      if (job && !job.again && busy(job.state)) return;
      const handle = handleOf(space);
      if (!handle) return;
      try {
        const first = ideaIn(await handle.state(), ideaId);
        if (!first?.lesson || first.frozen) return;
        const read = await textOf(handle, ideaId);
        // The lesson the idea shows has not arrived yet (its file is still syncing): what is written now would be tied to an older lesson.
        // An idea made by a split shows the lesson it was split from until it has its own: nothing is tied to that one.
        if (!read || read.lesson.syncing || read.lesson.stale || read.lesson.id !== first.lesson.id) return;
        for (const p of first.keyPoints) for (const q of spentTransfers(p)) await handle.retireQuestion(q, "spent");
        const state = await handle.state();
        const idea = ideaIn(state, ideaId)!;
        const rules = deps.rules();
        const now = deps.now();
        const cards = read.lesson.cards.map((c) => c.card);
        const facts = { space: { title: state.title, contexts: state.contexts }, idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis }, lesson: read.text, about: { space, idea: ideaId } };
        const contexts = contextsOf(idea);
        const points = pointsOf(idea, new Map(idea.keyPoints.map((k) => [k.id, { mustHaves: k.mustHaves.map((m) => m.text), wrongs: k.wrongs.map((w) => ({ text: w.text, why: w.why })) }])));
        // Taken now, handed back below if the replacement is not saved: a withdrawn question is only forgotten once its replacement is written.
        const withdrawn = dueReplacements(ideaId);
        replacing.set(ideaId, (replacing.get(ideaId) ?? []).filter((w) => !withdrawn.includes(w)));
        const handBack = (mine: typeof withdrawn): void => {
          for (const w of mine) replacing.set(ideaId, [...(replacing.get(ideaId) ?? []), { ...w, failures: w.failures + 1, retryAt: deps.now() + pause(w.failures + 1) }]);
        };
        // Topped up only when the learner asked for more, or is on the idea and its practice is about to run out (read now, after
        // the spent cases went); a shortfall that the last run left as it was waits out its pause. A withdrawn question is replaced all the same.
        const topUp = (entry.urgent || dueTopUp(idea)) && mayTopUp(idea);
        entry.toppingUp = topUp;
        const asks: RefillPoint[] = [];
        const replaced: (typeof withdrawn)[] = [];
        for (const p of idea.keyPoints) {
          const mine = withdrawn.filter((w) => w.keyPoint === p.id);
          const short = topUp ? refillNeed(p, now, rules) : null;
          // A withdrawn question is replaced by one, whatever the bank still holds: the bank keeps its size for the key point.
          const need = mine.length > 0 ? { practice: Math.max(short?.practice ?? 0, mine.length), transfer: short?.transfer ?? false } : short;
          if (!need) continue;
          asks.push({
            point: points.find((x) => x.id === p.id)!,
            need,
            have: { types: [...new Set(p.bank.map((q) => q.type))], prompts: p.bank.map((q) => q.prompt), kinds: p.bank.flatMap((q) => kindOf(q) ?? []) },
            ...(mine[0] ? { replaces: { prompt: mine[0].prompt, note: mine[0].note } } : {}),
          });
          replaced.push(mine);
        }
        if (asks.length > 0) {
          // Every key point that needs questions, in one call: a call costs about the same however few it asks for.
          const ask: RefillInput = { ...facts, points: asks, others: idea.keyPoints.filter((k) => !asks.some((a) => a.point.id === k.id)).map((k) => k.text), contexts };
          try {
            const got = await turn(calls, () => deps.teaching.refill(ask, calls));
            if (got.value.questions.length > 0) await handle.addQuestions(got.value.questions, { lesson: read.lesson.id, cards }, got.by);
            // A key point the reply wrote nothing for keeps its withdrawn questions for the next upkeep.
            asks.forEach((a, i) => {
              if (!got.value.questions.some((q) => q.keyPoints[0] === a.point.id)) handBack(replaced[i]!);
            });
          } catch {
            // A refill that cannot be made now is asked for again at the next upkeep, and so are the questions it was to replace.
            for (const mine of replaced) handBack(mine);
          }
        }
        if (topUp && needsWhole(idea)) {
          try {
            const got = await turn(calls, () => deps.teaching.whole({ ...facts, points, have: { prompts: [], contexts } }, calls));
            if (got.value.questions.length > 0) await handle.addQuestions(got.value.questions, { lesson: read.lesson.id, cards }, got.by);
          } catch {
            // Asked for again at the next upkeep.
          }
        }
        if (topUp) {
          // Still short after asking: the same shortfall waits a pause that doubles (a model that fails, or writes what does not count).
          const now = ideaIn(await handle.state(), ideaId);
          if (now && short(now)) {
            const tries = (upkeepPaused.get(ideaId)?.tries ?? 0) + 1;
            upkeepPaused.set(ideaId, { tries, retryAt: deps.now() + pause(tries), reason: reasonOf(now) });
          } else upkeepPaused.delete(ideaId);
        }
        release();
        // The check is prepared ahead and may wait long (with Prepare ahead off, until it is turned on): it goes on by itself, so
        // upkeep is over without it, and the learner's next ask (Keep practising) is never held behind it.
        if (!entry.stopped) {
          detach(
            (async () => {
              if (!(await check(space, handle, ideaId, null))) return;
              const after = ideaIn(await handle.state(), ideaId);
              if (after && mayRegenerate(after)) await start(space, ideaId, "check");
            })(),
          );
        }
        await deps.changed();
      } catch {
        // Upkeep is quiet: the record is as it was, and it is tried again.
      }
    })();
    entry.done = work
      .finally(() => { release(); upkeep.delete(ideaId); })
      .then(() => (entry.again && !entry.stopped ? maintainIdea(space, ideaId, entry.again.urgent) : undefined));
    upkeep.set(ideaId, entry);
    return entry.done;
  }

  const lessons: Lessons = {
    lessonState: (idea) => jobs.get(idea)?.state ?? null,
    async ensure(space, idea) {
      const view = await lessonOf(space, idea);
      if (!view || view.keyPoints.length === 0) return;
      if (view.lesson) {
        const job = jobs.get(idea);
        // A first lesson kept while its first bank is written: that job is the learner's now (with Prepare ahead off, its bank
        // starts only so), and upkeep follows it. A lesson being written again is not: the learner reads the one there.
        if (job && !job.again && job.state.step === "questions") return promote(job);
        // It has one: upkeep goes on quietly, never in the learner's way (a failed job is cleared so Retry shows the lesson that is there).
        if (!busy(job?.state ?? null)) jobs.delete(idea);
        notify();
        detach(maintainIdea(space, idea));
        return;
      }
      await start(space, idea, "opened");
    },
    async prepare(space, from) {
      // Only in the Space the learner is working in: one they left, or never opened, is not prepared ahead.
      if (!spaceShown(space)) return;
      const handle = handleOf(space);
      if (!handle) return;
      const state = await handle.state();
      // The next ideas from where the learner is, as many as the rules prepare ahead (one cooling down after a failure takes no
      // place); of those, the ones with no lesson and none being written. An idea further on waits until the learner is nearer.
      const next = ideasFrom(state, from ?? null, deps.rules(), deps.now()).filter((id) => !coolingDown(id)).slice(0, deps.rules().prepareAhead);
      const pick = next.filter((id) => ideaIn(state, id)?.lesson === null && jobs.get(id)?.state.phase !== "writing");
      await Promise.all(pick.map((i) => start(space, i, "ahead")));
    },
    focus(idea) {
      focused = idea;
      pump();
    },
    show(space) {
      shown = space;
      if (space) opened.add(space);
      void Promise.resolve().then(pump);
    },
    regenerate: (space, idea) => rewrite(space, idea, "regenerate"),
    maintain: (space, idea, urgent) => maintainIdea(space, idea, urgent ?? false),
    answerReport(space, idea, report) {
      if (report.on === "question" && report.what === "error") {
        // A practice question of one key point is replaced; a whole-idea or transfer one is left to upkeep.
        const q = report.question;
        if (!report.retired || !q || q.keyPoints.length !== 1 || q.type === "transfer") return "none";
        detach(replaceQuestion(space, idea, q.keyPoints[0]!, { prompt: q.prompt, note: report.note }));
        return "replace";
      }
      // A card, the lesson, or a question it did not teach: the lesson is written again, as far as the day's rewrites allow.
      if (refused(idea, "reports")) return "capped";
      detach(rewrite(space, idea, "reports"));
      return "rewrite";
    },
    async settle(space) {
      if (!openedHere(space) || !(await aheadOn())) return;
      await loaded;
      const handle = handleOf(space);
      if (!handle) return;
      const state = await handle.state();
      const work: Promise<void>[] = [];
      for (const [idea, owner] of [...owedRewrites]) {
        if (owner !== space) continue;
        owedRewrites.delete(idea);
        work.push(lessons.regenerate(space, idea));
      }
      for (const idea of ideasOf(state)) {
        if (!idea.lesson || busy(jobs.get(idea.id)?.state ?? null)) continue;
        if (idea.frozen) {
          // Frozen by its failed check: the one regeneration that follows it; by a report: as far as the day's rewrites allow.
          if (mayRegenerate(idea)) work.push(start(space, idea.id, idea.lesson.checked?.ok === false ? "check" : "reports"));
        } else if (idea.complaints.length > 0 && !refused(idea.id, "reports")) {
          // Something the learner said was missing, and no lesson has answered it (the rewrite was lost or failed).
          work.push(start(space, idea.id, "reports"));
        } else if (owed(idea)) work.push(maintainIdea(space, idea.id));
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
      // Upkeep goes on beside a lesson, detached, and so does a check: they are ended too.
      for (const entry of upkeep.values()) {
        if (entry.space !== space) continue;
        entry.stopped = true;
        entry.stop();
      }
      for (const under of checking.values()) {
        if (under.space !== space) continue;
        under.stopped = true;
        under.stop();
      }
    },
    async idle() {
      while (quiet.size > 0 || upkeep.size > 0) await Promise.all([...quiet, ...[...upkeep.values()].map((u) => u.done)]);
    },
    queued: deps.models.queuedWork,
    onQueue: deps.models.onWorkQueue,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  // Prepare ahead turned on (or the first word of the settings): what was skipped while it was off is settled in every Space
  // opened this session, the one on screen first. Any other change to the settings only looks again at the one on screen.
  let wasOn: boolean | undefined;
  deps.models.onWorkSettings((settings) => {
    const turnedOn = settings.prepareAhead && wasOn !== true;
    wasOn = settings.prepareAhead;
    if (!settings.prepareAhead) return;
    if (shown) {
      detach(lessons.prepare(shown, focused ? { idea: focused } : undefined));
      detach(lessons.settle(shown));
    }
    if (!turnedOn) return;
    detach(
      (async () => {
        for (const entry of (await deps.record()?.spaces()) ?? []) if (entry.status === "live" && entry.id !== shown && opened.has(entry.id)) detach(lessons.settle(entry.id));
      })(),
    );
  });
  return lessons;
}
