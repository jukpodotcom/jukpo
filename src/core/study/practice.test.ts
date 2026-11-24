import { describe, expect, it } from "vitest";
import type { EventId, IdeaId, KeyPointId, QuestionId } from "../ids";
import type { IdeaStanding, Level, PointStanding } from "../learning";
import type { Outcome } from "../learning/evidence";
import { DEFAULT_RULES } from "../learning/rules";
import type { AttemptView, KeyPointView } from "../record/replay";
import { tid } from "../testing/testkit";
import type { Mark, Question } from "../types";
import { ask, fresh, knowNext, knowRun, NEW_TALLY, runResult, tally, type PracticeAt } from "./practice";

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
  it("never a question this session asked; nothing to ask before anything was asked is `nothing`, after it the round's end", () => {
    const [a, b] = [q(K1), q(K1, { type: "apply" })];
    const points = [point(K1, [a, b])];
    const first = ask(at(points));
    expect(first.to).toBe("question");
    const asked = first.to === "question" ? first.question.id : null!;
    const second = ask(at(points, { asked: [asked] }));
    expect(second.to === "question" && second.question.id).not.toBe(asked);
    expect(ask(at(points, { asked: [a.id, b.id] }))).toEqual({ to: "end", fresh: 0 });
    expect(ask(at([point(K1, [])]))).toEqual({ to: "nothing" });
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

  it("counts what the bank holds that the session has not asked, as it grows", () => {
    const bank = [q(K1), q(K1), q(K1)];
    expect(fresh(at([point(K1, bank)], { asked: [bank[0]!.id] }))).toBe(2);
    expect(fresh(at([point(K1, [...bank, q(K1)])], { asked: bank.map((x) => x.id) }))).toBe(1);
  });

  it("free study stops after the rules' misses in a row; a right answer starts the count again", () => {
    let t = NEW_TALLY;
    const R = DEFAULT_RULES;
    for (let i = 0; i < R.stopAfterMisses - 1; i++) t = tally(t, false, R);
    expect(t.stop).toBe(false);
    expect(tally(tally(t, true, R), false, R).stop).toBe(false);
    t = tally(t, false, R);
    expect(t).toEqual({ answered: R.stopAfterMisses, right: 0, misses: R.stopAfterMisses, stop: true });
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
