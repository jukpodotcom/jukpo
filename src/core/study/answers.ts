/**
 * Answers: recording one answer with the device's claim of whether it counts, and reading back what a typed answer (or
 * a pick's reason) came to.
 *
 * Hides how the claim is made: the same rule replay applies (learning/cold.ts) run on each key point's place on the gap
 * table as the record stands, plus what only this device knows and the caller says in `practice` (notes were open, it
 * is a re-ask, it was asked in or right after the lesson). The claim is not final: replay works out again every reason
 * the record knows and keeps only the device's own, so two devices cannot both be right about the same day. What the
 * caller gets back is what to tell the learner now.
 *
 * What a caller may rely on: `answer` writes exactly one attempt event, and returns its id with the claim and, for
 * practice, the reason when the rule has one. `counts` is "cold" when at least one of the question's key points would
 * take it as cold evidence. `feedback` is the answer as the record has it now, so drawing it again after the model's
 * late grade shows that grade, and `pending` until a model has read it; `unmarked` is a typed answer of this device's
 * practice that no model has read and the learner has not marked (they left before the grader gave up), so that it is
 * offered for marking and not stranded.
 *
 * Also hidden: how an answer's grades come to its feedback (the learner's mark beside the model's, the model's quote
 * checked against the learner's words, the mark replay settled on, the must-haves not ticked, the cards that teach each
 * point) and that a pick given with a reason waits for the model, though code has settled the pick.
 */
import type { EventId, KeyPointId, MustHaveId, SittingId } from "../ids";
import { ideaIn, type IdeaView, type SpaceState } from "../record/replay";
import type { AttemptAnswer, AttemptCounts, Grade, LessonRead, Mark, Question, TypedQuestion } from "../types";
import type { SpaceHandle } from "../record/space";
import { isAnswerTo, seenUntil } from "../learning/bank";
import { judge, type ColdWhy } from "../learning/cold";
import type { Rules } from "../learning/rules";
import { disputable, modelReading, waitsForModel } from "../learning/evidence";
import { overallWord, type OverallWord } from "../learning/marks";

interface AnswerBase {
  readonly guessing?: boolean;
  /** What only this device knows makes the answer practice. */
  readonly practice?: "notesOpen" | "reAsk" | "inLesson";
  readonly grades: Grade[];
}
export type AnswerOptions =
  | (AnswerBase & { readonly via: "lesson" | "free"; readonly sitting?: SittingId })
  | (AnswerBase & { readonly via: "sitting"; readonly sitting?: SittingId })
  /** An "I already know this" run is the answers that share its id: without one it can never pass. */
  | (AnswerBase & { readonly via: "knowIt"; readonly sitting: SittingId });

export interface Answered {
  readonly attempt: EventId;
  readonly counts: AttemptCounts;
  readonly why: ColdWhy | null;
}

/**
 * How the record classes an answer: a grader reads a typed answer; a code checks every other (a fill too), so it counts
 * as a tap does.
 */
const evidenceForm = (question: Question): "tap" | "typed" => (question.form === "typed" ? "typed" : "tap");

/**
 * What a question would count for if answered now, and when it would count again: the tag before an answer, and the
 * claim in it.
 */
interface Claim extends Answered {
  /** For practice: when the rule would take a cold answer again (ms), when it can say. */
  readonly again: number | null;
}

export function claim(
  state: SpaceState,
  rules: Rules,
  now: number,
  idea: IdeaView["id"],
  question: Question,
  options: Pick<AnswerBase, "guessing" | "practice">,
): Omit<Claim, "attempt"> {
  const view = ideaIn(state, idea);
  const frozen = view?.frozen ?? false;
  const points = new Set<KeyPointId>(question.keyPoints);
  let counts: AttemptCounts = "practice";
  let why: ColdWhy | null = null;
  let again: number | null = null;
  for (const k of view?.keyPoints ?? []) {
    if (!points.has(k.id)) continue;
    const seen = k.evidence
      .filter((a) => isAnswerTo(a, question.id))
      .reduce<number | null>((at, a) => (at === null ? a.at : Math.max(at, a.at)), null);
    const verdict = judge(
      {
        at: now,
        form: evidenceForm(question),
        claimed: options.practice ? "practice" : "cold",
        ...(options.practice ? { claimedWhy: options.practice } : {}),
        cancelled: false,
        frozen,
        guessing: options.guessing === true,
        seenAt: seen,
        speaksTo: true,
      },
      k.track,
      rules,
    );
    if (verdict.counts === "cold") {
      counts = "cold";
      why = null;
      again = null;
      break;
    }
    if (why === null) {
      why = verdict.why ?? null;
      again =
        why === "notFirstToday" && k.track.lastColdAt !== null
          ? k.track.lastColdAt + rules.coldWindowHours * 3_600_000
          : why === "seenRecently" && seen !== null
            ? seenUntil(seen, rules)
            : null;
    }
  }
  return { counts, why: counts === "practice" ? why : null, again: counts === "practice" ? again : null };
}

export async function answer(
  space: Pick<SpaceHandle, "evidence">,
  state: SpaceState,
  rules: Rules,
  now: number,
  idea: IdeaView["id"],
  question: Question,
  given: AttemptAnswer,
  options: AnswerOptions,
): Promise<Answered> {
  const { counts, why } = claim(state, rules, now, idea, question, options);
  const attempt = await space.evidence.recordAttempt({
    idea,
    keyPoints: question.keyPoints,
    question: question.id,
    prompt: question.prompt,
    form: evidenceForm(question),
    answer: given,
    ...(options.guessing ? { guessing: true } : {}),
    counts,
    ...(counts === "practice" && why ? { why } : {}),
    via: options.via,
    ...(options.sitting ? { sitting: options.sitting } : {}),
    grades: options.grades,
  });
  return { attempt, counts, why };
}

/** One key point of a typed answer, as its feedback shows it. */
export interface PointResult {
  readonly id: KeyPointId;
  readonly text: string;
  readonly learner: Mark | null;
  /**
   * The model's reading: its mark, the learner's words that earned it, what was missing and what to look at (`missing`
   * reads an older `error` too).
   */
  readonly model: {
    readonly mark: Mark | "untested";
    readonly quote?: string;
    readonly error?: string;
    readonly missing?: string;
    readonly tip?: string;
  } | null;
  /**
   * What the grader's reading counts as, the quote check applied (a Mostly with words not the learner's is Partly);
   * null until a model has marked the point.
   */
  readonly grader: Mark | null;
  readonly quoteOk: boolean;
  readonly confirmed: boolean;
  /**
   * The learner said "I did say that" of this key point's part of the answer, and the record has not settled it since
   * (a disputed point is never graded again, so it stays noted): what the feedback shows as noted, so it is the same on
   * any screen that draws the answer. `feedback` always says; only a hand-made result (a stand-in host) may leave it
   * out, meaning not disputed.
   */
  readonly disputed?: boolean;
  /**
   * "I did say that" is offered (the core's `disputable`): something is held against the learner, or their mark and the
   * grader's disagree; never once disputed.
   */
  readonly disputable: boolean;
  readonly mark: Mark | null;
  readonly missed: string[];
  readonly reteach: string[];
}

/** A key point as self-marking draws it. */
export interface MarkPoint {
  readonly id: KeyPointId;
  readonly text: string;
  readonly mustHaves: { readonly id: MustHaveId; readonly text: string }[];
}

/**
 * What a whole answer came to, from its word: "right" (Right or Mostly correct), "partly" (Somewhat correct) or "wrong"
 * (Incorrect). The one reading of the word as a verdict, for what the answer counts as and the tone it is drawn in.
 */
type Verdict = "right" | "partly" | "wrong";
export const VERDICT: Readonly<Record<OverallWord, Verdict>> = {
  Right: "right",
  "Mostly correct": "right",
  "Somewhat correct": "partly",
  Incorrect: "wrong",
};

/**
 * What an answer came to: each key point, whether the model is still to read it, its one sentence on the whole, and the
 * overall word and its verdict.
 */
interface Feedback {
  readonly typed: PointResult[];
  readonly pending: boolean;
  readonly summary: string | null;
  readonly word: OverallWord | null;
  readonly verdict: Verdict | null;
}

const learnerMark = (g: readonly Grade[], k: KeyPointId): Mark | null => {
  const mark = g.find((x) => x.by.kind === "learner")?.points[k]?.mark;
  return mark && mark !== "untested" ? mark : null;
};

/** The key points of a typed question, as self-marking draws them. */
export const markPointsOf = (view: IdeaView, question: Question): MarkPoint[] =>
  view.keyPoints
    .filter((k) => question.keyPoints.includes(k.id))
    .map((k) => ({ id: k.id, text: k.text, mustHaves: k.mustHaves }));

/** The answer `attempt` to `question`, as the record has it now; `cards`: the lesson's, for what to read again. */
export function feedback(view: IdeaView, question: Question, attempt: EventId, cards: LessonRead["cards"]): Feedback {
  const typed: PointResult[] = [];
  let pending = false;
  let summary: string | null = null;
  for (const k of view.keyPoints) {
    if (!question.keyPoints.includes(k.id)) continue;
    const e = k.evidence.find((a) => a.id === attempt);
    if (!e) continue;
    const learner = learnerMark(e.grades, k.id);
    // The model's reading that stands (a later grade replaces an earlier: `modelReading`), else its word that the
    // answer left the point out.
    const reading = modelReading(e, k.id);
    const shown = reading?.grade ?? e.grades.findLast((x) => x.by.kind === "model" && x.points[k.id] !== undefined);
    const m = shown?.points[k.id];
    summary ??= shown?.summary ?? null;
    const model = m
      ? {
          mark: m.mark,
          ...(m.quote ? { quote: m.quote } : {}),
          ...(m.error ? { error: m.error } : {}),
          ...(m.missing ? { missing: m.missing } : {}),
          ...(m.tip ? { tip: m.tip } : {}),
        }
      : null;
    // Typed words (or a reason given with a pick, though code has settled the pick) wait for the model until it has
    // read them.
    if (waitsForModel(e)) pending = true;
    const ticked = new Set(e.grades.find((x) => x.by.kind === "learner")?.points[k.id]?.ticked ?? []);
    typed.push({
      id: k.id,
      text: k.text,
      learner,
      model,
      grader: reading?.mark ?? null,
      quoteOk: reading?.quoteOk ?? false,
      confirmed: e.outcome?.confirmed ?? false,
      disputed: e.disputed,
      disputable: disputable(e, k.id),
      mark: e.outcome?.mark ?? learner,
      missed: k.mustHaves.filter((h) => !ticked.has(h.id)).map((h) => h.text),
      reteach: cards.filter((c) => c.keyPoints.includes(k.id)).map((c) => c.text),
    });
  }
  const word = overallWord(typed.map((p) => p.mark ?? p.learner ?? "untested"));
  return { typed, pending, summary, word, verdict: word && VERDICT[word] };
}

/**
 * A typed answer this device gave in free practice that no model has read and the learner has not marked (they left the
 * question before the grader gave up, so the marks were never offered), with what it was claimed to count for; null if
 * none. Key points are looked at in order, and within the first that has one, its newest such answer is taken.
 */
export function unmarked(
  view: IdeaView,
  device: string,
): {
  readonly question: TypedQuestion;
  readonly attempt: EventId;
  readonly sent: string;
  readonly counts: AttemptCounts;
  readonly why: ColdWhy | null;
} | null {
  for (const k of view.keyPoints)
    for (const e of [...k.evidence].reverse()) {
      if (
        e.form !== "typed" ||
        e.via !== "free" ||
        e.dev !== device ||
        e.cancelled ||
        !("text" in e.answer) ||
        !waitsForModel(e) ||
        e.grades.some((g) => g.by.kind === "learner")
      )
        continue;
      const q = k.bank.find((b) => b.id === e.question);
      if (!q || q.form !== "typed") continue;
      return { question: q, attempt: e.id, sent: e.answer.text, counts: e.counts, why: e.why };
    }
  return null;
}
