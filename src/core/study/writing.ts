/**
 * Writing one idea's lesson and its first bank: the work of one lesson job, from the lesson's prompt to the record.
 *
 * Hides: that the lesson (with its must-haves and wrong answers, its checklist and its cards' quick checks) and its
 * first bank are one piece of work: the lesson is written, then the first bank from it, then what the filters left
 * short is topped up at once (every short key point in one call, and the whole-idea question Explain it asks); that the
 * first bank is only what a first practice needs (the rules' `firstBank` per key point), so the learner's wait is one
 * short reply, the rest being upkeep's; that a first lesson is kept as soon as it passes, with its quick checks, and
 * its bank added when it is written, so the learner reads while the bank is written (a bank that fails leaves it short,
 * for upkeep, never the lesson unkept; one written for a lesson that another device has replaced meanwhile is not
 * added), while a lesson written again is kept with its bank, all or none, so the one it replaces stays whole until
 * then (and one too thin to study from is not kept at all); that a lesson that passed is kept in memory (`Kept`) when
 * what follows fails, so a retry for the same idea state does not pay for it again (it answers the reports its prompt
 * carried, never one made since); that a first lesson is not written if the idea has one by then; that an idea which
 * cannot be taught as one is split in the record, only when its first lesson is written; and that a lesson written
 * again is told what was reported about the one before (the reports it answers are named in the record with it, so a
 * later one waits for the next), and a question met before it was taught comes back, worded fairly, in its bank.
 *
 * What a caller may rely on: it returns "written", "split" (the record now holds the parts), or "elsewhere" (the idea's
 * lesson was not written here: it had one, or another took its place); it throws `Stopped` once the job is stopped, and
 * writes nothing to the record from then on, however late the stop came; otherwise it throws the failure that left the
 * record as it was (a first lesson already kept stays kept). Each `Milestone` is told as it is reached; what the job's
 * state makes of it is the job's.
 */
import type { IdeaId, SpaceId } from "../ids";
import { firstNeed, firstSizeOf, haveOf, refillAsk, weightOf } from "../learning/bank";
import type { Rules } from "../learning/rules";
import { ModelError } from "../models/models";
import { RecordError } from "../record/context";
import { ideaIn, type IdeaView } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { AuthoredQuestions } from "../record/space-teaching";
import {
  MAX_COMPLAINTS,
  type BankPoint,
  type Complaint,
  type LessonPreview,
  type LessonWritten,
  type RefillInput,
  type Teaching,
} from "../teaching";
import type { LessonId, ModelRef } from "../types";
import type { ModelStatus } from "../port";
import { contextsOf, factsOf, lessonText, pointsOf, Stopped, turn, type Facts, type Work } from "./lesson-calls";

/** A lesson that passed and waits for its bank, kept so a retry does not pay for it again. */
export interface Kept {
  readonly lesson: LessonWritten;
  readonly by: ModelRef;
  /**
   * The lesson the idea had when it was written, and the key points it was written for (ids and words): it is only kept
   * for the same idea state.
   */
  readonly expect: string | null;
  readonly points: string;
  /**
   * The reports its prompt carried: the ones it answers, whatever was reported since (a later one waits for the next
   * lesson).
   */
  readonly told: IdeaView["complaints"];
}
const pointsKey = (idea: IdeaView): string => JSON.stringify(idea.keyPoints.map((k) => [k.id, k.text]));

/** The lesson job, as its writing sees it. */
export interface Writer {
  readonly space: SpaceId;
  /** A lesson written again (not the idea's first). */
  readonly again: boolean;
  /** Its calls: their place in the waiting line, and each call's stop. */
  readonly work: Work;
  readonly stopped: boolean;
  /** What an earlier try kept: set and cleared here. */
  kept: Kept | null;
}

/** Where the writing is, as it goes: what its job's state (lessons.ts) is made from. */
export type Milestone =
  /** What the lesson has said so far, as it is written. */
  | { readonly kind: "preview"; readonly preview: LessonPreview }
  /** What the model is doing now, while a step waits on it. */
  | { readonly kind: "status"; readonly status: ModelStatus }
  /**
   * The lesson is written and its bank is being written; `kept`: a first lesson, in the record already, read meanwhile.
   */
  | { readonly kind: "questions"; readonly kept: boolean }
  /** What was written is being put in the record. */
  | { readonly kind: "saving" };

interface WritingDeps {
  teaching: Teaching;
  rules(): Rules;
  /** The record changed: read it again. */
  changed(): Promise<void>;
  /** Told each milestone as the writing reaches it. */
  show(milestone: Milestone): void;
}

/**
 * Asks for what the key points still need for a first practice, all in one call, and the whole-idea question Explain it
 * asks, in the job's turn; a call that fails is left for upkeep. Adds a batch to `batches` for each reply. Only a first
 * bank the filters left short pays this.
 */
async function topUp(
  deps: WritingDeps,
  job: Writer,
  facts: Facts,
  points: readonly BankPoint[],
  batches: AuthoredQuestions[],
  contexts: readonly string[],
): Promise<void> {
  const rules = deps.rules();
  const all = () => batches.flatMap((b) => b.questions);
  const used = () => [...contexts, ...all().flatMap((q) => (q.context ? [q.context] : []))];
  const questions = all();
  const short = refillAsk(
    points,
    (p) => questions.filter((q) => q.keyPoints.length === 1 && q.keyPoints[0] === p.id),
    (p) => firstNeed(p.id, weightOf(p), questions, rules),
  );
  if (short.points.length > 0) {
    const ask: RefillInput = { ...facts, ...short, contexts: used() };
    try {
      const got = await turn(job.work, () => deps.teaching.refill(ask, job.work));
      batches.push({ questions: got.value.questions, by: got.by });
    } catch (e) {
      if (e instanceof Stopped || job.stopped) throw new Stopped();
    }
  }
  if (points.length > 1 && !all().some((q) => q.keyPoints.length > 1)) {
    try {
      const got = await turn(job.work, () =>
        deps.teaching.whole({ ...facts, points, have: { prompts: [], contexts: used() } }, job.work),
      );
      batches.push({ questions: got.value.questions, by: got.by });
    } catch (e) {
      if (e instanceof Stopped || job.stopped) throw new Stopped();
    }
  }
}

export async function writeLesson(
  deps: WritingDeps,
  job: Writer,
  handle: SpaceHandle,
  ideaId: IdeaId,
): Promise<"written" | "split" | "elsewhere"> {
  const { again } = job;
  const live = () => {
    if (job.stopped) throw new Stopped();
  };
  /**
   * Every record write is made through this: none once the job is stopped (`Stopped` instead), however late the stop
   * came.
   */
  const write = async <T>(made: () => Promise<T>): Promise<T> => {
    live();
    return made();
  };
  const state = await handle.state();
  const idea = ideaIn(state, ideaId);
  if (!idea || idea.keyPoints.length === 0) throw new RecordError("not-found", "no idea");
  const expect = idea.lesson?.id ?? null;
  if (!again && expect !== null) return "elsewhere";
  const rules = deps.rules();

  let kept = job.kept?.expect === expect && job.kept.points === pointsKey(idea) ? job.kept : null;
  if (!kept) {
    // The reports this lesson answers: those the prompt carries, and no others (a later one waits for the next).
    const told = again ? idea.complaints.slice(0, MAX_COMPLAINTS) : [];
    const points = idea.keyPoints.map((k) => ({ id: k.id, text: k.text }));
    const why = again ? (idea.lesson?.checked?.ok === false ? idea.lesson.checked.why : null) : null;
    // What the learner said of the lesson on show: a card is told by its words, not its id.
    const cardText =
      again && told.some((c) => c.card)
        ? new Map((await handle.teaching.lesson(ideaId))?.cards.map((c) => [c.card, c.text]) ?? [])
        : new Map<string, string>();
    const complaints: Complaint[] = again
      ? told.map((c) => {
          const card = c.card ? cardText.get(c.card) : undefined;
          return {
            what: c.what,
            note: c.note,
            ...(card !== undefined ? { card } : {}),
            ...(c.question ? { question: c.question.prompt } : {}),
          };
        })
      : [];
    const { value, by } = await turn(job.work, () =>
      deps.teaching.lesson(
        {
          space: { title: state.title, kind: state.kind },
          idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis },
          points,
          about: { space: job.space, idea: ideaId },
          rules,
          ...(again ? { again: { why, complaints } } : {}),
        },
        (preview) => {
          if (!job.stopped) deps.show({ kind: "preview", preview });
        },
        (status) => {
          if (!job.stopped) deps.show({ kind: "status", status });
        },
        job.work,
      ),
    );
    live();
    if (value.kind === "split") {
      // Several ideas: only a first lesson can say so (a regeneration is never offered it), when nothing has been
      // answered.
      await write(() =>
        handle.outline.splitIdea(
          ideaId,
          value.parts.map((p) => ({
            title: p.title,
            kind: p.ideaKind,
            afterThis: p.afterThis,
            keyPoints: [...p.keyPoints],
          })),
        ),
      );
      return "split";
    }
    kept = { lesson: value, by, expect, points: pointsKey(idea), told };
    job.kept = kept;
  }
  const { lesson, told } = kept;
  const teaching = (questions: readonly AuthoredQuestions[]) =>
    write(() =>
      handle.teaching.setTeaching(
        ideaId,
        {
          lesson: { opener: lesson.opener, cards: lesson.cards, by: kept.by },
          criteria: lesson.criteria,
          checklist: lesson.checklist,
          questions,
          ...(told.length > 0 ? { told: told.map((c) => c.id) } : {}),
        },
        { expect },
      ),
    );
  // The lesson's quick checks are its model's; each batch of the bank is the model's that wrote it.
  const checks: AuthoredQuestions = { questions: lesson.checks, by: kept.by };

  // A first lesson is kept now, with its cards' quick checks (the lesson's model wrote them): the learner reads and
  // answers while its bank is written. A lesson written again is kept with its bank, all at once, so the bank it
  // replaces stays whole until then.
  let lessonKept: LessonId | null = null;
  if (!again) {
    deps.show({ kind: "saving" });
    lessonKept = await teaching([checks]);
    job.kept = null;
    if (lessonKept === null) return "elsewhere";
    // Said before the record is read again, so nothing that reading wakes (upkeep, a settle) finds the idea between
    // jobs.
    deps.show({ kind: "questions", kept: true });
    await deps.changed();
    live();
  } else deps.show({ kind: "questions", kept: false });

  const facts = factsOf(state, idea, lessonText(lesson), job.space);
  const points = pointsOf(idea, lesson.criteria);
  const used = contextsOf(idea);
  const batches: AuthoredQuestions[] = [checks];
  try {
    const missed = told.flatMap((c) => (c.what === "notTaught" && c.question ? [c.question.prompt] : []));
    const bank = await turn(job.work, () =>
      // Only what a first practice needs: the learner may wait for this one. The rest of the bank is upkeep's, after it
      // is written.
      deps.teaching.bank(
        {
          ...facts,
          points: points.map((p) => ({ ...p, practice: firstSizeOf(weightOf(p), rules) })),
          used,
          ...(missed.length > 0 ? { missed } : {}),
        },
        (status) => {
          if (!job.stopped) deps.show({ kind: "status", status });
        },
        job.work,
      ),
    );
    live();
    batches.push(...bank.batches);
  } catch (e) {
    // A first lesson is kept already: a bank that failed leaves it short, and upkeep writes what it lacks.
    if (e instanceof Stopped || job.stopped || again) throw e;
  }
  await topUp(deps, job, facts, points, batches, used);
  live();

  if (lessonKept !== null) {
    // What the first lesson's bank came to, added to it batch by batch: the cards it names are the kept lesson's.
    const bank = batches.slice(1).filter((b) => b.questions.length > 0);
    const now = ideaIn(await handle.state(), ideaId)?.lesson;
    // Another lesson took its place meanwhile (another device): this bank was written for the one before, so it is not
    // added.
    try {
      if (now?.id === lessonKept)
        for (const b of bank)
          await write(() =>
            handle.teaching.addQuestions(
              b.questions,
              { lesson: lessonKept, cards: now.cards.map((c) => c.card) },
              b.by,
            ),
          );
    } catch (e) {
      if (e instanceof Stopped) throw e;
      // The lesson is kept: a bank that could not be added leaves it short, and upkeep writes what it lacks.
    }
    return "written";
  }

  // Topped up as far as could be, once; upkeep brings it to the bank's size from there. A rewrite too thin to study
  // from is not written (thinner than the refill threshold, or than the first bank itself if the rules ask for a
  // smaller one).
  const questions = batches.flatMap((b) => b.questions);
  for (const p of points) {
    if (
      haveOf(
        p.id,
        questions,
        () => true,
        () => true,
      ).practice < Math.min(rules.refillBelow, rules.firstBank)
    )
      throw new ModelError("INVALID", "The model could not write enough questions for this idea. Try again.");
  }
  deps.show({ kind: "saving" });
  const written = await teaching(batches);
  job.kept = null;
  return written === null ? "elsewhere" : "written";
}
