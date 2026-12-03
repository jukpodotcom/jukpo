/**
 * What a Space is taught with: each idea's lessons, the big picture and the question bank. Hides that generated
 * content is written once under its hash before the event that names it, and which of the Space's folders a lesson
 * is read back from.
 */
import { RecordError } from "./context";
import {
  lessonFolder,
  lessonMarkdown,
  overviewFolder,
  parseLesson,
  readContent,
  writeContent,
} from "../content/content";
import { nth } from "./nth";
import type {
  CardId,
  ChecklistId,
  EventId,
  IdeaId,
  KeyPointId,
  MustHaveId,
  QuestionId,
  TargetId,
  WrongId,
} from "../ids";
import { validateFillQuestion } from "../learning/fill";
import { validateTapQuestion } from "../learning/taps";
import { spread } from "./positions";
import { fileOf, lessonId, type LessonId } from "./lesson-id";
import { ideaIn, keyPointIn, lessonHomes, type LessonRef } from "./replay";
import { sameKey } from "./names";
import type { Hash } from "./sha256";
import type { LessonDraft, LessonRead, ModelRef, FillGap, NewQuestion, Question, TapShape, TargetKind } from "../types";
import { after } from "./sibling-places";
import type { SpaceAccess, Mk, Plan } from "./space-access";

/** A wrong answer of a key point, named by its place among that key point's (the n-th, counting from 0). */
export interface WrongRef {
  readonly keyPoint: KeyPointId;
  readonly index: number;
}
interface TeachingBase {
  readonly keyPoints: readonly KeyPointId[];
  readonly asks: Question["asks"];
  /** The target it was written for, by its place among its one key point's targets (from 0). */
  readonly target?: number;
  readonly case?: string;
  /** `card` is the number of a lesson card (from 0). */
  readonly taughtBy: { readonly card?: number; readonly sentence: string };
  /** Set when it is that card's one-tap check. */
  readonly card?: number;
}
/**
 * A question before it has ids: its cards and wrong answers are named by place, and a tap question's key is the indexes
 * of its right options.
 */
export type TeachingQuestion =
  | (TeachingBase & {
      readonly form: "tap";
      readonly shape: TapShape;
      readonly prompt: string;
      readonly options: readonly {
        readonly text: string;
        readonly wrong?: WrongRef;
        readonly feedback?: string;
        readonly side?: "left" | "right";
      }[];
      readonly key: readonly number[];
      readonly diagram?: string;
      readonly reason?: string;
    })
  | (TeachingBase & {
      readonly form: "typed";
      readonly prompt: string;
      readonly reference: string;
      readonly language?: string;
    })
  | (TeachingBase & { readonly form: "fill"; readonly prompt: string; readonly gaps: FillGap[] });

/**
 * A target before it has ids: the must-haves it shows and the wrong answer it guards are named by their place among
 * its key point's (from 0), and `taughtBy.card` by the number of a lesson card.
 */
export interface TeachingTarget {
  readonly kind: TargetKind;
  readonly claim: string;
  readonly shows: readonly number[];
  readonly guards?: number;
  readonly taughtBy: { readonly card?: number; readonly sentence: string };
}

/** Finds the ids a question names by place: a key point's wrong answer, or its n-th target. */
interface Named {
  wrong(ref: WrongRef): WrongId | undefined;
  target(keyPoint: KeyPointId, index: number): TargetId | undefined;
}

/** Questions as one model wrote them: each is recorded with `by` as its author. */
export interface AuthoredQuestions {
  readonly questions: readonly TeachingQuestion[];
  readonly by: ModelRef;
}

/** What a lesson is written with (see `setTeaching`). */
export interface Teaching {
  /** The lesson's cards, each with the key points it teaches; `by` is the model that wrote the lesson. */
  readonly lesson: LessonDraft;
  readonly criteria: readonly {
    readonly keyPoint: KeyPointId;
    readonly mustHaves: readonly string[];
    readonly wrongs: readonly { readonly text: string; readonly why: string }[];
    /** In order from what must be known first. */
    readonly targets: readonly TeachingTarget[];
  }[];
  readonly checklist: readonly string[];
  /** The questions, in batches by the model that wrote them. */
  readonly questions: readonly AuthoredQuestions[];
  /** The reports of the learner this lesson was written to answer (replay stops offering those to a rewrite). */
  readonly told?: readonly EventId[];
}

/**
 * A question with its ids. `cards` are the lesson's cards in order; `named` finds the id of a named wrong answer or
 * target (a name that finds none is left out). A tap question's key is its right options' ids, in the order given.
 */
function makeQuestion(mk: Mk, q: TeachingQuestion, cards: readonly CardId[], named: Named): Question {
  const wrongOf = named.wrong;
  const target = q.target === undefined || !q.keyPoints[0] ? undefined : named.target(q.keyPoints[0], q.target);
  const card = (n: number | undefined): CardId | undefined => (n === undefined ? undefined : cards[n]);
  const taughtCard = card(q.taughtBy.card);
  const own = card(q.card);
  const base = {
    id: mk("q"),
    keyPoints: [...q.keyPoints],
    asks: q.asks,
    ...(target ? { target } : {}),
    ...(q.case !== undefined ? { case: q.case } : {}),
    taughtBy: { ...(taughtCard ? { card: taughtCard } : {}), sentence: q.taughtBy.sentence },
    ...(own ? { card: own } : {}),
  };
  if (q.form === "typed")
    return {
      ...base,
      form: "typed",
      prompt: q.prompt,
      reference: q.reference,
      ...(q.language !== undefined ? { language: q.language } : {}),
    };
  if (q.form === "fill") {
    const problem = validateFillQuestion(q);
    if (problem !== null) throw new RecordError("invalid", problem);
    return { ...base, form: "fill", prompt: q.prompt, gaps: q.gaps };
  }
  const options = q.options.map((o) => {
    const misconception = o.wrong ? wrongOf(o.wrong) : undefined;
    return {
      id: mk("o"),
      text: o.text,
      ...(misconception ? { misconception } : {}),
      ...(o.feedback !== undefined ? { feedback: o.feedback } : {}),
      ...(o.side ? { side: o.side } : {}),
    };
  });
  const tap = {
    ...base,
    form: "tap" as const,
    shape: q.shape,
    prompt: q.prompt,
    options,
    key: q.key.flatMap((i) => (options[i] ? [options[i].id] : [])),
    ...(q.diagram !== undefined ? { diagram: q.diagram } : {}),
    ...(q.reason !== undefined ? { reason: q.reason } : {}),
  };
  // A tap question whose key does not fit its shape cannot be answered: nothing of the change is written.
  const problem = validateTapQuestion(tap);
  if (problem !== null) throw new RecordError("invalid", problem);
  return tap;
}

/** A Space's lessons, big picture and questions. */
export interface SpaceTeaching {
  /** Writes the lesson's file once under its hash, then says so; returns the lesson. */
  setLesson(idea: IdeaId, lesson: LessonDraft): Promise<LessonId>;
  /**
   * The idea's lesson: the newest whose file is here, with whether a newer one is still syncing. Null if there is none.
   */
  lesson(idea: IdeaId): Promise<LessonRead | null>;
  /** Writes the big picture once under its hash and says so. */
  setOverview(markdown: string, by: ModelRef): Promise<Hash>;
  /**
   * `setOverview`, unless the Space already has a big picture: then nothing is written and this answers null (checked
   * inside the record's queue, so two windows write one).
   */
  setOverviewIfNone(markdown: string, by: ModelRef): Promise<Hash | null>;
  overview(): Promise<string | null>;
  addQuestion(question: NewQuestion, by: ModelRef): Promise<QuestionId>;
  retireQuestion(question: QuestionId, why: "spent" | "disputed" | "reported" | "flagged"): Promise<void>;

  /**
   * Writes a lesson with everything written beside it as one change, all of it or none: the lesson's file first, then
   * one append of `lesson.set`, the must-haves and wrong answers named in `criteria`, the checklist (an
   * item already there with the same words stays, with its tick) and the questions. These carry the lesson's hash, so
   * they are active only while the idea shows this lesson: a regeneration deletes and retires nothing. Cards and wrong
   * answers are named by place and get their ids here. With `expect` (the idea's lesson now, or null) it writes nothing
   * and answers null if the idea's lesson is not that one any more, so two windows preparing one idea write one lesson.
   */
  setTeaching(idea: IdeaId, teaching: Teaching, opts?: { expect?: LessonId | null }): Promise<LessonId | null>;
  /**
   * Adds questions (a refill) as one change, for `lesson` of the idea: `cards` are its cards in order, which a
   * question's card numbers index; a wrong answer is the key point's n-th as listed in `state()`.
   */
  addQuestions(
    questions: readonly TeachingQuestion[],
    lesson: { lesson: LessonId; cards: readonly CardId[] },
    by: ModelRef,
  ): Promise<QuestionId[]>;
}

export function openTeaching(s: SpaceAccess): SpaceTeaching {
  const { id, ctx, home, homes, mk, read, change, need, emit } = s;
  const writeOverview = async (markdown: string, by: ModelRef): Promise<Plan<Hash>> => {
    const file = await writeContent(ctx.port, overviewFolder(home), markdown);
    return { drafts: [{ kind: "overview.set", space: id, file, by }], result: file };
  };
  return {
    setLesson: (idea, lesson) => {
      const cards = lesson.cards.map((c) => ({ ...c, card: mk("c") }));
      const markdown = lessonMarkdown({ opener: lesson.opener, cards });
      return change(async (_state, fold) => {
        need(fold, idea, ...lesson.cards.flatMap((c) => c.keyPoints));
        // The file first, then the event naming it: a crash between leaves an unused file.
        const file = await writeContent(ctx.port, lessonFolder(home, idea), markdown);
        return {
          drafts: [
            {
              kind: "lesson.set",
              idea,
              file,
              opener: lesson.opener.kind,
              cards: cards.map((c) => ({ card: c.card, keyPoints: [...c.keyPoints] })),
              by: lesson.by,
            },
          ],
          result: lessonId(file),
        };
      });
    },
    setTeaching: (idea, teaching, { expect } = {}) => {
      // The cards' ids are made once: a plan decided again (another device wrote while the file was written) finds the
      // same file.
      const cards = teaching.lesson.cards.map((c) => ({ ...c, card: mk("c") }));
      return change<LessonId | null>(async (state, fold) => {
        const view = ideaIn(state, idea);
        need(
          fold,
          idea,
          ...teaching.lesson.cards.flatMap((c) => c.keyPoints),
          ...teaching.criteria.map((c) => c.keyPoint),
        );
        if (expect !== undefined && (view?.lesson?.id ?? null) !== expect) return { drafts: [], result: null };
        // The file first, then the event naming it: a crash between leaves an unused file.
        const file = await writeContent(
          ctx.port,
          lessonFolder(home, idea),
          lessonMarkdown({ opener: teaching.lesson.opener, cards }),
        );
        // Everything is written with the lesson it belongs to, in one event (all or none, events.ts), and nothing older
        // is deleted or retired: the old lesson's must-haves, wrong answers and questions stay for the answers that
        // name them, and are simply no longer active.
        const wrongIds = new Map<KeyPointId, WrongId[]>();
        const mustHaveIds = new Map<KeyPointId, MustHaveId[]>();
        const mustHaves = teaching.criteria.flatMap((c) => {
          const slots = spread(c.mustHaves.length);
          const made = c.mustHaves.map((text, i) => ({
            mustHave: mk("m"),
            keyPoint: c.keyPoint,
            pos: nth(slots, i),
            text,
          }));
          mustHaveIds.set(
            c.keyPoint,
            made.map((m) => m.mustHave),
          );
          return made;
        });
        const wrongs = teaching.criteria.flatMap((c) => {
          const slots = spread(c.wrongs.length);
          const made = c.wrongs.map((w, i) => ({
            wrong: mk("w"),
            keyPoint: c.keyPoint,
            pos: nth(slots, i),
            text: w.text,
            why: w.why,
          }));
          wrongIds.set(
            c.keyPoint,
            made.map((w) => w.wrong),
          );
          return made;
        });
        const targetPlaces = new Map<string, number>();
        const targets = teaching.criteria.flatMap((c) => {
          const slots = spread(c.targets.length);
          const shown = mustHaveIds.get(c.keyPoint) ?? [];
          return c.targets.map((t, i) => {
            const card = t.taughtBy.card === undefined ? undefined : cards[t.taughtBy.card]?.card;
            const guards = t.guards === undefined ? undefined : wrongIds.get(c.keyPoint)?.[t.guards];
            const target = mk("g");
            targetPlaces.set(target, i);
            return {
              target,
              keyPoint: c.keyPoint,
              pos: nth(slots, i),
              content: t.kind,
              claim: t.claim,
              taughtBy: { ...(card ? { card } : {}), sentence: t.taughtBy.sentence },
              shows: t.shows.flatMap((n) => shown[n] ?? []),
              ...(guards ? { guards } : {}),
            };
          });
        });
        const keep = new Set(teaching.checklist.map(sameKey));
        const have = new Set<string>();
        const removed: ChecklistId[] = [];
        for (const item of view?.checklist ?? []) {
          if (keep.has(sameKey(item.text)) && !have.has(sameKey(item.text))) have.add(sameKey(item.text));
          else removed.push(item.id);
        }
        const fresh = teaching.checklist.filter((text) => !have.has(sameKey(text)));
        const itemSlots = after(
          fold,
          (view?.checklist ?? []).filter((c) => have.has(sameKey(c.text))).map((c) => c.id),
          fresh.length,
        );
        const added = fresh.map((text, i) => ({ item: mk("x"), pos: nth(itemSlots, i), text }));
        const questions = teaching.questions.flatMap((batch) =>
          batch.questions.map((q) => {
            need(fold, ...q.keyPoints);
            return {
              question: makeQuestion(
                mk,
                q,
                cards.map((c) => c.card),
                {
                  wrong: (r) => wrongIds.get(r.keyPoint)?.[r.index],
                  target: (k, n) => targets.find((t) => t.keyPoint === k && targetPlaces.get(t.target) === n)?.target,
                },
              ),
              by: batch.by,
            };
          }),
        );
        return {
          drafts: [
            {
              kind: "teaching.set",
              idea,
              file,
              opener: teaching.lesson.opener.kind,
              cards: cards.map((c) => ({ card: c.card, keyPoints: [...c.keyPoints] })),
              by: teaching.lesson.by,
              ...(teaching.told && teaching.told.length > 0 ? { told: [...teaching.told] } : {}),
              mustHaves,
              wrongs,
              targets,
              checklist: { removed, added },
              questions,
            },
          ],
          result: lessonId(file),
        };
      });
    },
    addQuestions: (questions, { lesson, cards }, by) =>
      change((state, fold) => {
        need(fold, ...questions.flatMap((q) => q.keyPoints));
        const made = questions.map((q) =>
          makeQuestion(mk, q, cards, {
            wrong: (r) => keyPointIn(state, r.keyPoint)?.wrongs[r.index]?.id,
            target: (k, n) => keyPointIn(state, k)?.targets[n]?.id,
          }),
        );
        return {
          drafts: made.map((question) => ({ kind: "question.add" as const, question, by, lesson: fileOf(lesson) })),
          result: made.map((q) => q.id),
        };
      }),
    lesson: (idea) =>
      read(async (state) => {
        const found = ideaIn(state, idea);
        const candidates: LessonRef[] = found ? [...(found.lesson ? [found.lesson] : []), ...found.earlierLessons] : [];
        for (const [index, ref] of candidates.entries()) {
          // A lesson of this state always has a folder: a miss is a bug here, never a reason to look in the requested
          // idea's.
          const kept = lessonHomes(state, ref.id);
          if (kept.length === 0) throw new RecordError("not-found", "a lesson the Space shows has no folder");
          const markdown = await readContent(
            ctx.port,
            homes().flatMap((h) => kept.map((i) => lessonFolder(h, i))),
            fileOf(ref.id),
          );
          if (markdown === null) continue;
          const parsed = parseLesson(markdown);
          return {
            id: ref.id,
            markdown,
            opener: parsed?.opener ?? { kind: ref.opener, text: "" },
            cards: ref.cards.map((c) => ({
              card: c.card,
              keyPoints: c.keyPoints,
              text: parsed?.cards.find((p) => p.card === c.card)?.text ?? "",
            })),
            stale: ref.stale,
            syncing: index > 0,
          };
        }
        return null;
      }),
    setOverview: (markdown, by) => change(() => writeOverview(markdown, by)),
    setOverviewIfNone: (markdown, by) =>
      change((state) => (state.overview ? { drafts: [], result: null } : writeOverview(markdown, by))),
    overview: () =>
      read(async (state) =>
        state.overview ? readContent(ctx.port, homes().map(overviewFolder), state.overview.file) : null,
      ),
    addQuestion: (question, by) => {
      const qid = mk("q");
      let full: Question;
      if (question.form === "tap") {
        const { key, ...rest } = question;
        const options = question.options.map((o) => ({ ...o, id: mk("o") }));
        full = { ...rest, id: qid, options, key: key.flatMap((i) => (options[i] ? [options[i].id] : [])) };
      } else full = { ...question, id: qid };
      return change(() => ({ drafts: [{ kind: "question.add", question: full, by }], result: qid }));
    },
    retireQuestion: (question, why) => emit([], () => [{ kind: "question.retire", question, why }]),
  };
}
