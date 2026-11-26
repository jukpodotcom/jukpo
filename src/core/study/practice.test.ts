import { describe, expect, it } from "vitest";
import type { EventId, IdeaId, KeyPointId, QuestionId } from "../ids";
import type { IdeaStanding, Level, PointStanding } from "../learning";
import type { Outcome } from "../learning/evidence";
import { DEFAULT_RULES } from "../learning/rules";
import type { AttemptView, KeyPointView } from "../record/replay";
import { tid } from "../testing/testkit";
import type { Mark, Question } from "../types";
import { ask, keepOn, knowNext, knowRun, marked, NEW_TALLY, runResult, tally, type PracticeAt } from "./practice";

const DAY = 86_400_000;
const NOW = 100 * DAY;
const I = tid("i", 1);
const [K1, K2] = [tid("k", 1), tid("k", 2)];
let n = 0;

const q = (point: KeyPointId, over: Partial<Question> = {}): Question =>
  ({ id: tid("q", ++n), keyPoints: [point], type: "recall", form: "typed", prompt: "p", reference: "r", taughtBy: { sentence: "s" }, ...over }) as Question;
const attempt = (question: Question, over: { mark?: Mark; pending?: boolean; cancelled?: boolean; daysAgo?: number } = {}): AttemptView =>
  ({
    id: tid("e", ++n), at: NOW - (over.daysAgo ?? 1) * DAY, question: question.id, cancelled: over.cancelled ?? false,
    outcome: over.mark ? ({ mark: over.mark, pending: over.pending ?? false } as Outcome) : null,
  }) as unknown as AttemptView;
const point = (id: KeyPointId, bank: Question[], evidence: AttemptView[] = []): KeyPointView =>
  ({ id, text: "t", mustHaves: [], wrongs: [], bank, held: [], evidence, contextsSeen: [] }) as unknown as KeyPointView;
const standing = (level: Level, points: Partial<PointStanding>[] = []): IdeaStanding =>
  ({ level, points: points.map((p) => ({ needsTyped: false, needsTransfer: false, ...p })) }) as unknown as IdeaStanding;

/** What practice is told, for one idea of these key points; `ready` points in order, most at risk first. */
const at = (points: KeyPointView[], over: { ready?: KeyPointId[]; standing?: IdeaStanding; asked?: QuestionId[]; sit?: PracticeAt["sit"] } = {}): PracticeAt => ({
  view: { id: I, keyPoints: points },
  learning: { ideas: new Map<IdeaId, IdeaStanding>([[I, over.standing ?? standing("learning")]]), ready: (over.ready ?? []).map((p, i) => ({ point: p, idea: I, rank: 10 - i })) },
  rules: DEFAULT_RULES,
  now: NOW,
  asked: new Set(over.asked ?? []),
  sit: over.sit ?? null,
});

describe("which points are asked", () => {
  const asks = (a: PracticeAt) => {
    const next = ask(a);
    return next.to === "question" ? next.question.id : null;
  };

  it("a sitting's own points; else the idea's ready ones, most at risk first; else every point", () => {
    const [a, b] = [q(K1), q(K2)];
    const points = [point(K1, [a]), point(K2, [b])];
    expect(asks(at(points, { ready: [K2], sit: { points: [K1] } }))).toBe(a.id);
    expect(asks(at(points, { ready: [K2] }))).toBe(b.id);
    expect(asks(at(points))).toBe(a.id);
  });

  it("the most at risk point, when ready, asks for a typed answer or its transfer case; a point not ready asks for neither", () => {
    const [tap, typed] = [q(K1, { form: "tap" } as Partial<Question>), q(K1)];
    const typing = standing("learned", [{ id: K1, needsTyped: true }]);
    expect(asks(at([point(K1, [tap, typed])], { ready: [K1], standing: typing }))).toBe(typed.id);
    expect(asks(at([point(K1, [tap, typed])], { standing: typing }))).toBe(tap.id);
    const [plain, transfer] = [q(K1), q(K1, { type: "transfer" })];
    const owed = standing("learned", [{ id: K1, needsTransfer: true }]);
    expect(asks(at([point(K1, [plain, transfer])], { ready: [K1], standing: owed }))).toBe(transfer.id);
    expect(asks(at([point(K1, [plain, transfer])], { standing: owed }))).toBe(plain.id);
  });
});

describe("what is asked next, and when a round ends", () => {
  it("asks what this session has not asked first; past the bank it goes round again, the one asked longest ago first, never the one just asked", () => {
    const [a, b, c] = [q(K1), q(K1, { type: "apply" }), q(K1, { type: "tellApart" })];
    const points = [point(K1, [a, b])];
    const first = ask(at(points));
    expect(first).toMatchObject({ to: "question", again: false });
    const asked = first.to === "question" ? first.question.id : null!;
    const second = ask(at(points, { asked: [asked] }));
    expect(second.to === "question" && second.question.id).not.toBe(asked);
    // The bank all asked: round again, never ending; the one asked longest ago (a), not the one just asked (b).
    expect(ask(at(points, { asked: [a.id, b.id] }))).toEqual({ to: "question", question: a, again: true });
    expect(ask(at(points, { asked: [b.id, a.id] }))).toEqual({ to: "question", question: b, again: true });
    // A question the top-up brings comes before any asked again.
    expect(ask(at([point(K1, [a, b, c])], { asked: [a.id, b.id] }))).toEqual({ to: "question", question: c, again: false });
    // One question only: it is asked again.
    expect(ask(at([point(K1, [a])], { asked: [a.id] }))).toEqual({ to: "question", question: a, again: true });
    // No question at all: nothing, asked or not.
    expect(ask(at([point(K1, [])]))).toEqual({ to: "nothing" });
    expect(ask(at([point(K1, [])], { asked: [a.id] }))).toEqual({ to: "nothing" });
  });

  it("a sitting's re-ask is not the question the point was last answered with, though no other was asked", () => {
    const [a, b] = [q(K1), q(K1)];
    const points = [point(K1, [a, b], [attempt(a, { daysAgo: 40 }), attempt(b, { daysAgo: 30 }), attempt(a, { daysAgo: 30, cancelled: true })])];
    const reAsk = ask(at(points, { sit: { points: [K1], practice: "reAsk" } }));
    expect(reAsk.to === "question" && reAsk.question.id).toBe(a.id);
    // Without the re-ask, both are unseen again and the bank's order decides.
    const plain = ask(at(points, { sit: { points: [K1] } }));
    expect(plain.to === "question" && plain.question.id).toBe(a.id);
    const fresher = ask(at([point(K1, [a, b], [attempt(b, { daysAgo: 40 }), attempt(a, { daysAgo: 30 })])], { sit: { points: [K1], practice: "reAsk" } }));
    expect(fresher.to === "question" && fresher.question.id).toBe(b.id);
  });

  it("offers the lesson after the rules' misses in a row; a right answer starts the count again, and Keep practising waits for as many more", () => {
    let t = NEW_TALLY;
    const R = DEFAULT_RULES;
    for (let i = 0; i < R.lessonOfferMisses - 1; i++) t = tally(t, false, R);
    expect(t.offer).toBe(false);
    expect(tally(tally(t, true, R), false, R).offer).toBe(false);
    t = tally(t, false, R);
    expect(t).toEqual({ answered: R.lessonOfferMisses, right: 0, misses: R.lessonOfferMisses, offer: true });
    t = keepOn(t);
    expect(t.offer).toBe(false);
    for (let i = 0; i < R.lessonOfferMisses - 1; i++) t = tally(t, false, R);
    expect(t.offer).toBe(false);
    expect(tally(t, false, R).offer).toBe(true);
  });

  it("a typed answer not read yet is answered and neither right nor a miss; its grade, when it lands, is marked into the row as if known then", () => {
    const R = DEFAULT_RULES;
    // Not known: the row is as it was, the answer counted.
    let t = tally(tally(NEW_TALLY, false, R), null, R);
    expect(t).toEqual({ answered: 2, right: 0, misses: 1, offer: false });
    // Known to be a miss: the second in a row, which offers the lesson.
    t = marked(t, false, R);
    expect(t).toEqual({ answered: 2, right: 0, misses: 2, offer: true });
    // Known to be right: the row starts again, and the answer is a right one.
    expect(marked(tally(tally(NEW_TALLY, false, R), null, R), true, R)).toEqual({ answered: 2, right: 1, misses: 0, offer: false });
  });
});

describe("what practice can ask", () => {
  it("never a card's check: the bank's one practice question is chosen instead", () => {
    const [check, practice] = [q(K1, { card: tid("c", 1) } as Partial<Question>), q(K1)];
    expect(ask(at([point(K1, [check])]))).toEqual({ to: "nothing" });
    expect(ask(at([point(K1, [check, practice])]))).toMatchObject({ to: "question", question: { id: practice.id } });
  });
});

describe("I already know this", () => {
  it("a question for each key point, then one unseen transfer case; with none written, it waits", () => {
    const [a, b, t] = [q(K1), q(K2), q(K2, { type: "transfer" })];
    const run = knowRun({ keyPoints: [point(K1, [a]), point(K2, [b, t])] }, DEFAULT_RULES, NOW);
    expect(run).toEqual({ to: "run", questions: [a, b, t] });
    // A transfer case already answered is not unseen.
    expect(knowRun({ keyPoints: [point(K1, [a]), point(K2, [b, t], [attempt(t)])] }, DEFAULT_RULES, NOW)).toEqual({ to: "wait" });
  });

  it("only a question its key point never answered, however long ago: a run's answer to one answered before could not pass it", () => {
    const [old, other, t] = [q(K1), q(K1), q(K1, { type: "transfer" })];
    const answeredLongAgo = [attempt(old, { daysAgo: 25 })];
    // Past `seenDays` the question is fresh to practice, but not to a run: the unanswered one is chosen.
    expect(knowRun({ keyPoints: [point(K1, [old, other, t], answeredLongAgo)] }, DEFAULT_RULES, NOW)).toEqual({ to: "run", questions: [other, t] });
    // With no other, the run waits for the rest of the bank rather than offering a run that cannot be passed.
    expect(knowRun({ keyPoints: [point(K1, [old, t], answeredLongAgo)] }, DEFAULT_RULES, NOW)).toEqual({ to: "wait" });
    // A cancelled answer never happened: its question is still unanswered.
    expect(knowRun({ keyPoints: [point(K1, [old, t], [attempt(old, { daysAgo: 25, cancelled: true })])] }, DEFAULT_RULES, NOW)).toEqual({ to: "run", questions: [old, t] });
  });

  it("goes through its questions in order, then ends", () => {
    const qs = [q(K1), q(K2)];
    expect(knowNext(qs, 0)).toEqual({ to: "question", index: 1, question: qs[1] });
    expect(knowNext(qs, 1)).toEqual({ to: "end" });
  });

  it("passes when the idea is Holding or Mastered; is still read while an answer waits; else opens at the first point missed", () => {
    const [a, b] = [q(K1), q(K2)];
    const right = attempt(a, { mark: "gotIt" });
    const wrong = attempt(b, { mark: "notYet" });
    const waiting = attempt(b, { mark: "notYet", pending: true });
    const learning = (level: Level) => ({ ideas: new Map([[I, standing(level)]]) });
    const view = (evidence: AttemptView[]) => ({ id: I, keyPoints: [point(K1, [a], evidence.filter((e) => e.question === a.id)), point(K2, [b], evidence.filter((e) => e.question === b.id))] });
    const ids = (...e: AttemptView[]): EventId[] => e.map((x) => x.id);
    expect(runResult(view([right, wrong]), learning("holding"), ids(right, wrong))).toEqual({ result: "passed" });
    expect(runResult(view([right, wrong]), learning("mastered"), ids(right, wrong))).toEqual({ result: "passed" });
    expect(runResult(view([right, waiting]), learning("learned"), ids(right, waiting))).toEqual({ result: "reading" });
    expect(runResult(view([right, wrong]), learning("learned"), ids(right, wrong))).toEqual({ result: "missed", missed: K2 });
    // Missed with nothing marked wrong (no outcome yet): the first key point.
    expect(runResult(view([]), learning("learning"), [])).toEqual({ result: "missed", missed: K1 });
  });
});
