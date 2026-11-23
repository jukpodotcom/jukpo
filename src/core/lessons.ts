/**
 * The lesson cache: which ideas have a lesson and a question bank, and when
 * they are written. One store of "work in progress" that the workspace holds
 * and the screens draw (`lessonState(idea)`).
 *
 * Hides: that an idea's lesson, its must-haves and wrong answers, its checklist
 * and its bank are one piece of work and one write (the lesson is written, then
 * the bank from the lesson, then whatever the filters left short is refilled at
 * once, and only then is anything written, all or none: a failure or a stop
 * leaves the record as it was); that an idea without a lesson is written when
 * opened (streamed, ahead of everything else) and the next New ideas are
 * prepared ahead; that at most two lessons are being written anywhere at once;
 * that an idea is written once however often it is asked for (two windows
 * asking write one lesson: the write itself is refused if the idea has a
 * lesson by then); that an idea which cannot be taught as one is split in the
 * record, not given a lesson; the independent check of facts and procedures
 * (once per lesson; a failure freezes the idea and one regeneration follows);
 * and the background upkeep of banks (a spent transfer case is retired and
 * replaced, a key point short of unseen questions is refilled).
 *
 * What a caller may rely on: no method throws; a failure is in the idea's state
 * (`error`, with the model's code so a screen can link to Settings › Model when
 * no model is chosen) and the record is as it was; `stop` is safe at any moment
 * and nothing is written after it; asking for an idea already being written
 * joins that work.
 */
import type { IdeaId, KeyPointId, SpaceId } from "./ids";
import { ModelError, toModelError, type Models } from "./models";
import { RecordError } from "./context";
import { refillNeed, spentTransfers } from "./learning/bank";
import type { Rules } from "./learning/rules";
import type { ModelErrorCode } from "./port";
import type { IdeaView, SpaceState } from "./replay";
import type { LearningRecord } from "./record";
import type { SpaceHandle, TeachingQuestion } from "./space";
import { MIN_KEPT, MIN_TYPES, type BankResult, type LessonPreview, type LessonResult, type RefillInput, type Teaching as Teacher } from "./teaching";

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
  readonly checking: boolean;
  readonly error: LessonError | null;
}

export interface Lessons {
  /** An idea's lesson work, or null if none has been started or it was stopped. */
  lessonState(idea: IdeaId): LessonState | null;
  /** Writes the idea's lesson and bank if it has none (the learner opened it: ahead of background work). Retry after a failure. */
  ensure(space: SpaceId, idea: IdeaId): Promise<void>;
  /** Writes the lesson of the next New ideas of the Space (as many as the rules prepare ahead) that have none. */
  prepareAhead(space: SpaceId): Promise<void>;
  /** Writes the idea's lesson afresh (it was reported, or failed its check). The old one stays until the new one is written. */
  regenerate(space: SpaceId, idea: IdeaId): Promise<void>;
  /** Upkeep of the idea's bank and its check: retires spent transfer cases, refills short key points, asks for the check if none was made. */
  maintain(space: SpaceId, idea: IdeaId): Promise<void>;
  /** After a change to the Space: regenerates frozen ideas (a failed check once), prepares ahead, and maintains the opened ideas. */
  settle(space: SpaceId): Promise<void>;
  /** Ends an idea's work; nothing is written. */
  stop(idea: IdeaId): void;
  /** The Space is gone: ends the work of its ideas. */
  forgetSpace(space: SpaceId): void;
  subscribe(listener: () => void): () => void;
}

export interface LessonsDeps {
  models: Models;
  teaching: Teacher;
  record(): LearningRecord | null;
  rules(): Rules;
  /** The clock's now (ms): what "unseen in 21 days" is counted from. */
  now(): number;
  /** The record changed: read it again (and tell the UI). */
  changed(): Promise<void>;
  /** The Space's next `count` New ideas, first to prepare first. Until the levels package provides it, `nextNewIdeas` below. */
  newIdeas?(state: SpaceState, count: number): IdeaId[];
}

/** Most lessons being written at once, anywhere (a lesson and its bank are several calls). */
export const MAX_AT_ONCE = 2;

const errorOf = (e: unknown): LessonError => {
  if (e instanceof RecordError) return { code: "RECORD", message: "That idea is no longer there, so nothing was saved." };
  const m = toModelError(e);
  return { code: m.code, message: m.message };
};

const ideasOf = (state: SpaceState): IdeaView[] => state.areas.flatMap((a) => a.ideas);

/** The first New idea whose builds-on ideas are all opened, else the first New; then the New ones after it in the Space's order. */
export function nextNewIdeas(state: SpaceState, count: number): IdeaId[] {
  const all = ideasOf(state);
  const opened = new Set(all.filter((i) => i.opened || i.mastered).map((i) => i.id));
  const fresh = all.filter((i) => !opened.has(i.id) && i.keyPoints.length > 0);
  const first = fresh.find((i) => i.buildsOn.every((b) => opened.has(b))) ?? fresh[0];
  if (!first) return [];
  return [first, ...fresh.filter((i) => i !== first)].slice(0, count).map((i) => i.id);
}

class Stopped extends Error {}

interface Job {
  state: LessonState;
  /** 0: the learner is waiting for it. 1: background. */
  priority: 0 | 1;
  stopped: boolean;
  stop: () => void;
  space: SpaceId;
  done: Promise<void>;
}

export function createLessons(deps: LessonsDeps): Lessons {
  const jobs = new Map<IdeaId, Job>();
  const upkeep = new Map<IdeaId, Promise<void>>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  // ---- the two at once ---------------------------------------------------------------------------
  let running = 0;
  const waiting: { priority: () => number; go: () => void }[] = [];
  const acquire = (priority: () => number): Promise<() => void> =>
    new Promise((resolve) => {
      const release = () => {
        running--;
        const next = waiting.sort((a, b) => a.priority() - b.priority()).shift();
        if (next) next.go();
      };
      const go = () => {
        running++;
        resolve(release);
      };
      if (running < MAX_AT_ONCE) go();
      else waiting.push({ priority, go });
    });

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

  // ---- writing a lesson --------------------------------------------------------------------------------
  async function write(job: Job, handle: SpaceHandle, ideaId: IdeaId, again: boolean): Promise<"written" | "split" | "elsewhere"> {
    const ensureLive = () => {
      if (job.stopped) throw new Stopped();
    };
    const state = await handle.state();
    const idea = find(state, ideaId);
    if (!idea || idea.keyPoints.length === 0) throw new RecordError("not-found", "no idea");
    const expect = idea.lesson?.file ?? null;
    if (!again && expect !== null) return "elsewhere";
    const release = await acquire(() => job.priority);
    try {
      ensureLive();
      const rules = deps.rules();
      const points = idea.keyPoints.map((k) => ({ id: k.id, text: k.text }));
      const why = again ? (idea.lesson?.checked?.ok === false ? idea.lesson.checked.why : null) : null;
      const made = deps.teaching.lesson({ space: { title: state.title, kind: state.kind }, idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis }, points, ...(again ? { again: { why } } : {}) }, (preview) => {
        if (!job.stopped) setState(job, { preview });
      });
      job.stop = () => made.stop();
      const { value: lesson, by } = await made.result;
      ensureLive();
      const result: LessonResult = lesson;
      if (result.kind === "split") {
        // Several ideas: nothing has been answered, so nothing is lost. The new ideas get their own lessons when opened.
        await handle.splitIdea(ideaId, result.parts.map((p) => ({ title: p.title, kind: p.ideaKind, afterThis: p.afterThis, keyPoints: [...p.keyPoints] })));
        return "split";
      }

      setState(job, { step: "questions" });
      const criteria = result.criteria;
      const lessonText = { opener: result.opener.text, cards: result.cards.map((c) => c.text) };
      const facts = { space: { title: state.title, contexts: state.contexts }, idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis }, lesson: lessonText };
      const bankPoints = idea.keyPoints.map((k) => {
        const c = criteria.find((x) => x.keyPoint === k.id)!;
        return { id: k.id, text: k.text, mustHaves: c.mustHaves, wrongs: c.wrongs };
      });
      const bankMaking = deps.teaching.bank({ ...facts, points: bankPoints, practice: rules.bankMin });
      job.stop = () => bankMaking.stop();
      const bank = await bankMaking.result;
      ensureLive();
      const questions: TeachingQuestion[] = [...result.checks, ...bank.value.questions];
      // What the filters left short is refilled at once.
      const refillBy = await refillShort(job, facts, bankPoints, bank.value, questions, ensureLive);
      ensureLive();
      for (const p of idea.keyPoints) {
        const have = questions.filter((q) => q.keyPoints.length === 1 && q.keyPoints[0] === p.id && q.type !== "transfer" && q.card === undefined);
        if (have.length < rules.refillBelow) throw new ModelError("INVALID", "The model could not write enough questions for this idea. Try again.");
      }

      setState(job, { step: "saving" });
      const written = await handle.setTeaching(
        ideaId,
        { lesson: { opener: result.opener, cards: result.cards, by }, criteria, checklist: result.checklist, questions, questionsBy: refillBy ?? bank.by },
        { expect },
      );
      return written === null ? "elsewhere" : "written";
    } finally {
      release();
    }
  }

  /** Asks for more questions for each key point the bank left short, and adds them to `questions`. Returns the last model that wrote, if any. */
  async function refillShort(job: Job, facts: Pick<RefillInput, "space" | "idea" | "lesson">, points: BankPointList, bank: BankResult, questions: TeachingQuestion[], ensureLive: () => void) {
    let by = null as Awaited<ReturnType<Teacher["refill"]>["result"]>["by"] | null;
    for (const short of bank.short) {
      const point = points.find((p) => p.id === short.keyPoint)!;
      const mine = questions.filter((q) => q.keyPoints.length === 1 && q.keyPoints[0] === point.id && q.type !== "transfer" && q.card === undefined);
      const types = new Set(mine.map((q) => q.type));
      const practice = Math.max(deps.rules().bankMin - mine.length, MIN_TYPES - types.size, mine.length < MIN_KEPT ? 1 : 0);
      if (practice <= 0 && short.transfer) continue;
      const ask: RefillInput = {
        ...facts,
        point,
        others: points.filter((p) => p.id !== point.id).map((p) => p.text),
        need: { practice: Math.max(practice, 0), transfer: !short.transfer },
        have: { types: [...types], prompts: questions.filter((q) => q.keyPoints.includes(point.id)).map((q) => q.prompt), contexts: questions.flatMap((q) => (q.context ? [q.context] : [])) },
      };
      const more = deps.teaching.refill(ask);
      job.stop = () => more.stop();
      try {
        const got = await more.result;
        ensureLive();
        questions.push(...got.value.questions);
        by = got.by;
      } catch (e) {
        // A refill that fails leaves the key point short; the idea is only refused below if it is too short to use.
        if (job.stopped || toModelError(e).code === "STOPPED") throw new Stopped();
      }
    }
    return by;
  }
  type BankPointList = readonly { id: KeyPointId; text: string; mustHaves: readonly string[]; wrongs: readonly { text: string; why: string }[] }[];

  /** The independent check of the idea's current lesson, if it is a fact or a procedure and has none. Returns whether it failed. */
  async function check(handle: SpaceHandle, ideaId: IdeaId, job: Job | null): Promise<boolean> {
    const state = await handle.state();
    const idea = find(state, ideaId);
    if (!idea?.lesson || idea.lesson.checked || (idea.kind !== "fact" && idea.kind !== "procedure")) return false;
    const read = await textOf(handle, ideaId);
    if (!read || read.lesson.file !== idea.lesson.file) return false;
    if (job) setState(job, { checking: true });
    try {
      const asked = deps.teaching.check({ idea: { title: idea.title, kind: idea.kind }, points: idea.keyPoints.map((k) => ({ id: k.id, text: k.text })), lesson: [read.text.opener, ...read.text.cards].join("\n\n") }, idea.lesson.by);
      if (job) job.stop = () => asked.stop();
      const { value, by } = await asked.result;
      if (job?.stopped) return false;
      await handle.recordCheck({ idea: ideaId, lesson: idea.lesson.file, by, ok: value.verdict.ok, independent: value.independent, ...(value.verdict.keyPoints.length > 0 ? { keyPoints: [...value.verdict.keyPoints] } : {}), ...(value.verdict.why ? { why: value.verdict.why } : {}) });
      await deps.changed();
      return !value.verdict.ok;
    } catch {
      // A check that could not be made is not written; the next upkeep asks again.
      return false;
    } finally {
      if (job) setState(job, { checking: false });
    }
  }

  /** Whether a failed check may be answered with a regeneration: only if the lesson before it did not also fail. */
  const mayRegenerate = (idea: IdeaView): boolean => idea.lesson?.checked?.ok !== false || idea.earlierLessons[0]?.checked?.ok !== false;

  // ---- the jobs ---------------------------------------------------------------------------------------------------
  function start(space: SpaceId, idea: IdeaId, again: boolean, priority: 0 | 1): Promise<void> {
    const had = jobs.get(idea);
    if (had && had.state.phase === "writing") {
      if (priority < had.priority) had.priority = priority;
      return had.done;
    }
    const handle = handleOf(space);
    if (!handle) return Promise.resolve();
    const job: Job = { state: { phase: "writing", step: "lesson", preview: null, checking: false, error: null }, priority, stopped: false, stop: () => {}, space, done: Promise.resolve() };
    jobs.set(idea, job);
    notify();
    job.done = (async () => {
      try {
        const outcome = await write(job, handle, idea, again);
        if (job.stopped) throw new Stopped();
        if (outcome === "split") {
          jobs.delete(idea);
          await deps.changed();
          notify();
          return;
        }
        setState(job, { phase: "ready", step: null, preview: null });
        if (outcome === "written") await deps.changed();
        // The check goes on quietly; a failure freezes the idea, and one regeneration follows.
        if (await check(handle, idea, job)) {
          const now = find(await handle.state(), idea);
          if (now && !again && mayRegenerate(now)) await start(space, idea, true, 1);
        }
      } catch (e) {
        if (e instanceof Stopped || job.stopped) {
          if (jobs.get(idea) === job) jobs.delete(idea);
          notify();
          return;
        }
        setState(job, { phase: "failed", step: null, preview: null, error: errorOf(e) });
      }
    })();
    return job.done;
  }

  const lessonOf = async (space: SpaceId, idea: IdeaId) => {
    const handle = handleOf(space);
    return handle ? find(await handle.state(), idea) : undefined;
  };

  return {
    lessonState: (idea) => jobs.get(idea)?.state ?? null,
    async ensure(space, idea) {
      const view = await lessonOf(space, idea);
      if (!view || view.keyPoints.length === 0) return;
      if (view.lesson) {
        // It has one: upkeep only (a failed job is cleared so Retry shows the lesson that is there).
        if (jobs.get(idea)?.state.phase !== "writing") jobs.delete(idea);
        notify();
        return maintainIdea(space, idea);
      }
      await start(space, idea, false, 0);
    },
    async prepareAhead(space) {
      const handle = handleOf(space);
      if (!handle) return;
      const state = await handle.state();
      const pick = (deps.newIdeas ?? nextNewIdeas)(state, deps.rules().prepareAhead);
      await Promise.all(pick.filter((i) => find(state, i)?.lesson === null).map((i) => start(space, i, false, 1)));
    },
    async regenerate(space, idea) {
      const view = await lessonOf(space, idea);
      if (view && view.keyPoints.length > 0) await start(space, idea, true, 0);
    },
    maintain: (space, idea) => maintainIdea(space, idea),
    async settle(space) {
      const handle = handleOf(space);
      if (!handle) return;
      const state = await handle.state();
      const work: Promise<void>[] = [];
      for (const idea of ideasOf(state)) {
        if (!idea.lesson || jobs.get(idea.id)?.state.phase === "writing") continue;
        if (idea.frozen) {
          if (mayRegenerate(idea)) work.push(start(space, idea.id, true, 1));
        } else if (idea.opened) work.push(maintainIdea(space, idea.id));
      }
      work.push(this.prepareAhead(space));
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
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  /** Spent transfer cases retired, short key points refilled, and the check asked for if it was never made. One at a time per idea. */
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
        if (!read) return;
        for (const p of first.keyPoints) for (const q of spentTransfers(p)) await handle.retireQuestion(q, "spent");
        const idea = find(await handle.state(), ideaId)!;
        const state = await handle.state();
        const rules = deps.rules();
        const now = deps.now();
        const cards = read.lesson.cards.map((c) => c.card);
        const facts = { space: { title: state.title, contexts: state.contexts }, idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis }, lesson: read.text };
        const contexts = idea.keyPoints.flatMap((k) => k.bank.flatMap((q) => (q.context ? [q.context] : [])));
        for (const p of idea.keyPoints) {
          const need = refillNeed(p, now, rules);
          if (!need) continue;
          const ask: RefillInput = {
            ...facts,
            point: { id: p.id, text: p.text, mustHaves: p.mustHaves.map((m) => m.text), wrongs: p.wrongs.map((w) => ({ text: w.text, why: w.why })) },
            others: idea.keyPoints.filter((k) => k.id !== p.id).map((k) => k.text),
            need,
            have: { types: [...new Set(p.bank.map((q) => q.type))], prompts: p.bank.map((q) => q.prompt), contexts },
          };
          const release = await acquire(() => 1);
          try {
            const more = deps.teaching.refill(ask);
            const got = await more.result;
            if (got.value.questions.length > 0) await handle.addQuestions(got.value.questions, { file: read.lesson.file, cards }, got.by);
          } catch {
            // A refill that cannot be made now is asked for again at the next upkeep.
          } finally {
            release();
          }
        }
        if (await check(handle, ideaId, null)) {
          const now2 = find(await handle.state(), ideaId);
          if (now2 && mayRegenerate(now2)) await start(space, ideaId, true, 1);
        }
        await deps.changed();
      } catch {
        // Upkeep is quiet: the record is as it was, and it is tried again.
      }
    })();
    upkeep.set(ideaId, work);
    return work.finally(() => upkeep.delete(ideaId));
  }
}
