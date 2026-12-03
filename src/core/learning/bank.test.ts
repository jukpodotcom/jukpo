import { describe, expect, it } from "vitest";
import type { AttemptView, KeyPointView } from "../record/replay";
import type { Question, TargetKind } from "../types";
import { tid } from "../testing/testkit";
import {
  bankShort,
  checksFor,
  firstSlots,
  topUpSlots,
  needsWhole,
  nextQuestion,
  refillNeed,
  runningOut,
  seenUntil,
  spentTransfers,
  stillSeen,
} from "./bank";
import { DEFAULT_RULES } from "./rules";

const DAY = 86_400_000;
const NOW = 100 * DAY;
const K = tid("k", 1);
let n = 0;
const q = (asks: Question["asks"], over: Record<string, unknown> = {}): Question =>
  ({
    id: tid("q", ++n),
    keyPoints: [K],
    asks,
    form: "typed",
    prompt: "p",
    reference: "r",
    taughtBy: { sentence: "s" },
    ...over,
  }) as Question;
const at = (question: Question, daysAgo: number, mark?: string): AttemptView =>
  ({
    id: tid("e", ++n),
    at: NOW - daysAgo * DAY,
    question: question.id,
    cancelled: false,
    outcome: null,
    grades: mark ? [{ by: { kind: "learner" }, points: { [K]: { mark } } }] : [],
  }) as unknown as AttemptView;
const point = (bank: Question[], evidence: AttemptView[] = []): KeyPointView =>
  ({
    id: K,
    text: "t",
    mustHaves: [1, 2, 3],
    wrongs: [1, 2],
    bank,
    held: [],
    evidence,
    targets: [],
    casesSeen: [],
  }) as unknown as KeyPointView;
const idea = (p: KeyPointView) => ({ keyPoints: [p] });

describe("seen", () => {
  it("lasts from an answer until exactly the rules' seenDays later, and not at that moment", () => {
    const until = seenUntil(NOW, DEFAULT_RULES);
    expect(until).toBe(NOW + DEFAULT_RULES.seenDays * DAY);
    expect(stillSeen(NOW, until - 1, DEFAULT_RULES)).toBe(true);
    expect(stillSeen(NOW, until, DEFAULT_RULES)).toBe(false);
    expect(stillSeen(null, NOW, DEFAULT_RULES)).toBe(false);
  });
});

describe("which question next", () => {
  it("never gives a question the learner said was not taught, until a lesson has answered it", () => {
    const [held, other] = [q("recall"), q("predict")];
    const p = { ...point([held, other]), held: [held.id] } as KeyPointView;
    expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES)?.id).toBe(other.id);
    expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES, { exclude: [other.id] })).toBeNull();
  });
  it("is the one whose type, then context, was used longest ago, among those unseen in 21 days", () => {
    const a = q("recall", { case: "kitchen" });
    const b = q("predict", { case: "bus" });
    const c = q("recall", { case: "bus" });
    const old = q("classify", { case: "garden" });
    // Recall was used yesterday, apply 30 days ago (so b is unseen again, as is its type's use).
    const p = point([a, b, c, old], [at(a, 1), at(b, 30), at(old, 40)]);
    // Unseen: b, c, old. Type last used: predict 30 d ago, recall 1 d ago, classify 40 d ago. Least recent type:
    // classify.
    expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES)?.id).toBe(old.id);
    expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES, { exclude: [old.id] })?.id).toBe(b.id);
  });

  it("breaks a tie of type by the case used longest ago, then by bank order", () => {
    const a = q("recall", { case: "kitchen" });
    const b = q("recall", { case: "bus" });
    const used = q("predict", { case: "kitchen" });
    const used2 = q("predict", { case: "bus" });
    const p = point([a, b, used, used2], [at(used, 25), at(used2, 40)]);
    // Types: recall never used. Both recall: kitchen was used 25 d ago via `used`, bus 40 d ago: bus first.
    expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES)?.id).toBe(b.id);
    expect(nextQuestion(idea(point([a, q("recall", { case: "kitchen" })])), [K], NOW, DEFAULT_RULES)?.id).toBe(a.id);
  });

  it(
    "among questions of one type, prefers a way of asking not used lately: a sort after a run " + "of plain choices",
    () => {
      const choose = (ctx: string) => q("recall", { form: "tap", shape: "choose", options: [], key: [], context: ctx });
      const used = choose("kitchen");
      const plain = choose("bus");
      const sort = q("recall", { form: "tap", shape: "sort", options: [], key: [], context: "garden" });
      // All three are recall and unseen again; the choice was asked last, so the sort comes first although the plain
      // choice is earlier in the bank.
      const p = point([plain, sort, used], [at(used, 30)]);
      expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES)?.id).toBe(sort.id);
      // With the sort asked more recently than the choice, the choice is next.
      const p2 = point([plain, sort, used], [at(used, 40), at(sort, 30)]);
      expect(nextQuestion(idea(p2), [K], NOW, DEFAULT_RULES)?.id).toBe(plain.id);
    },
  );

  it("never prefers a way of asking by a question that is held, even when that way is the one not used lately", () => {
    const used = q("recall", { form: "tap", shape: "choose", options: [], key: [], context: "kitchen" });
    const plain = q("recall", { form: "tap", shape: "choose", options: [], key: [], context: "bus" });
    const sort = q("recall", { form: "tap", shape: "sort", options: [], key: [], context: "garden" });
    const p = { ...point([plain, sort, used], [at(used, 30)]), held: [sort.id] } as KeyPointView;
    expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES)?.id).toBe(plain.id);
  });

  it(
    "never gives a transfer case or a retired one from an ordinary pick; owed a typed answer, " +
      "a typed one when there is one",
    () => {
      const tap = q("recall", { form: "tap", shape: "choose", options: [], key: [] });
      const typed = q("predict");
      const transfer = q("transfer");
      const p = point([transfer, tap, typed]);
      expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES)?.id).toBe(tap.id);
      expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES, { owed: "typed" })?.id).toBe(typed.id);
      expect(nextQuestion(idea(point([transfer, tap])), [K], NOW, DEFAULT_RULES, { owed: "typed" })?.id).toBe(tap.id);
      expect(nextQuestion(idea(point([transfer])), [K], NOW, DEFAULT_RULES)).toBeNull();
    },
  );

  it("gives the one answered longest ago when none is unseen; a skipped one is not seen", () => {
    const a = q("recall");
    const b = q("predict");
    expect(nextQuestion(idea(point([a, b], [at(a, 2), at(b, 5)])), [K], NOW, DEFAULT_RULES)?.id).toBe(b.id);
    const cancelled = { ...at(a, 1), cancelled: true } as AttemptView;
    expect(nextQuestion(idea(point([a], [cancelled])), [K], NOW, DEFAULT_RULES)?.id).toBe(a.id);
  });

  it(
    "with none unseen, prefers the typed one answered longest ago, since a seen tap can only " +
      "be practice; a tap only with no typed one",
    () => {
      const tap = q("recall", { form: "tap", shape: "choose", options: [], key: [] });
      const typed = q("predict");
      expect(nextQuestion(idea(point([tap, typed], [at(tap, 9), at(typed, 2)])), [K], NOW, DEFAULT_RULES)?.id).toBe(
        typed.id,
      );
      const tap2 = q("predict", { form: "tap", shape: "choose", options: [], key: [] });
      expect(nextQuestion(idea(point([tap, tap2], [at(tap, 9), at(tap2, 2)])), [K], NOW, DEFAULT_RULES)?.id).toBe(
        tap.id,
      );
    },
  );

  it("gives an unseen transfer case when one is owed, only if it was never used; else ordinary practice", () => {
    const t1 = q("transfer");
    const t2 = q("transfer");
    const plain = q("recall");
    expect(nextQuestion(idea(point([t1, t2], [at(t1, 50)])), [K], NOW, DEFAULT_RULES, { owed: "transfer" })?.id).toBe(
      t2.id,
    );
    expect(nextQuestion(idea(point([t1], [at(t1, 50)])), [K], NOW, DEFAULT_RULES, { owed: "transfer" })).toBeNull();
    expect(
      nextQuestion(idea(point([t1, plain], [at(t1, 50)])), [K], NOW, DEFAULT_RULES, { owed: "transfer" })?.id,
    ).toBe(plain.id);
  });

  it("gives nothing for a key point with no active questions (no question yet), not an error", () => {
    // After a merge into an idea that shows another lesson, the moved points' tagged questions are inactive until it is
    // regenerated.
    const empty = point([]);
    expect(nextQuestion(idea(empty), [K], NOW, DEFAULT_RULES)).toBeNull();
    expect(nextQuestion(idea(empty), [K], NOW, DEFAULT_RULES, { owed: "typed" })).toBeNull();
    expect(nextQuestion(idea(empty), [K], NOW, DEFAULT_RULES, { owed: "transfer" })).toBeNull();
    expect(nextQuestion(idea(empty), [tid("k", 9)], NOW, DEFAULT_RULES)).toBeNull();
  });

  it("gives a whole-idea question when two or more key points are asked together", () => {
    const k2 = tid("k", 2);
    const whole = q("predict", { keyPoints: [K, k2] });
    const one = q("recall");
    const p1 = point([one, whole]);
    const p2 = { ...point([whole]), id: k2 };
    const together = { keyPoints: [p1, p2] };
    expect(nextQuestion(together, [K, k2], NOW, DEFAULT_RULES)?.id).toBe(whole.id);
    expect(nextQuestion(together, [K], NOW, DEFAULT_RULES)?.id).toBe(one.id);
    // Seen recently: back to a single-point question.
    const seen = { keyPoints: [point([one, whole], [at(whole, 3)]), p2] };
    expect(nextQuestion(seen, [K, k2], NOW, DEFAULT_RULES)?.id).toBe(one.id);
  });
});

describe("which target is asked next", () => {
  const G = [tid("g", 1), tid("g", 2), tid("g", 3)];
  const aimed = (bank: Question[], evidence: AttemptView[] = []): KeyPointView =>
    ({
      ...point(bank, evidence),
      targets: G.map((id) => ({ id, kind: "term", claim: "c", shows: [], guards: null, taughtBy: { sentence: "s" } })),
    }) as KeyPointView;
  const on = (t: number, asks: Question["asks"] = "recall") => q(asks, { target: G[t] });
  const right = (question: Question, daysAgo: number): AttemptView =>
    ({ ...at(question, daysAgo), outcome: { mark: "gotIt", confirmed: true } }) as unknown as AttemptView;
  const wrong = (question: Question, daysAgo: number): AttemptView =>
    ({ ...at(question, daysAgo), outcome: { mark: "notYet", confirmed: true } }) as unknown as AttemptView;

  it("is the first target not yet passed: answered right on the first, the key point is next asked its second", () => {
    const [a1, a2, b1, c1] = [on(0), on(0, "classify"), on(1), on(2)];
    const bank = [c1, b1, a1, a2];
    expect(nextQuestion(idea(aimed(bank)), [K], NOW, DEFAULT_RULES)?.id).toBe(a1.id);
    // Answered wrong: still the first target, its other question.
    expect(nextQuestion(idea(aimed(bank, [wrong(a1, 30)])), [K], NOW, DEFAULT_RULES)?.id).toBe(a2.id);
    expect(nextQuestion(idea(aimed(bank, [right(a1, 30)])), [K], NOW, DEFAULT_RULES)?.id).toBe(b1.id);
  });

  it("with every target passed, is the one passed longest ago", () => {
    const [a1, b1, c1] = [on(0), on(1), on(2)];
    const later = [on(0, "classify"), on(1, "classify"), on(2, "classify")];
    const p = aimed([a1, b1, c1, ...later], [right(a1, 30), right(b1, 40), right(c1, 35)]);
    expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES)?.id).toBe(later[1]!.id);
  });

  it("sorts and never filters: a later target's question is asked when the first has none unseen", () => {
    const [a1, b1] = [on(0), on(1)];
    expect(nextQuestion(idea(aimed([a1, b1], [at(a1, 1)])), [K], NOW, DEFAULT_RULES)?.id).toBe(b1.id);
  });
});

describe("what a key point's bank needs, target by target", () => {
  const G = [tid("g", 1), tid("g", 2), tid("g", 3)];
  const targets = (...kinds: TargetKind[]) =>
    kinds.map((kind, i) => ({ id: G[i]!, kind, claim: "c", shows: [], guards: null, taughtBy: { sentence: "s" } }));
  const on = (t: number, asks: Question["asks"], over: Record<string, unknown> = {}) =>
    q(asks, { target: G[t], ...over });
  const aimed = (kinds: TargetKind[], bank: Question[], evidence: AttemptView[] = []): KeyPointView =>
    ({ ...point(bank, evidence), targets: targets(...kinds) }) as KeyPointView;
  const passed = (question: Question, daysAgo: number): AttemptView =>
    ({ ...at(question, daysAgo), outcome: { mark: "gotIt", confirmed: true } }) as unknown as AttemptView;

  it("asks for a reached target with no question, of its kind's best type, and a transfer case", () => {
    expect(refillNeed(aimed(["term"], []), NOW, DEFAULT_RULES)).toEqual({
      slots: [{ target: 0, asks: "recall" }],
      transfer: true,
    });
  });

  it("writes ahead for the target after the last one reached, and reaches it with a confirmed success", () => {
    const first = on(0, "explain");
    const kinds: TargetKind[] = ["mechanism", "distinction", "tradeoff"];
    // Nothing passed yet: the first target is reached and the second written ahead, the third not yet.
    expect(refillNeed(aimed(kinds, [first, q("transfer")], [at(first, 1)]), NOW, DEFAULT_RULES)?.slots).toEqual([
      { target: 0, asks: "predict" },
      { target: 1, asks: "classify" },
    ]);
    const second = on(1, "classify");
    const p = aimed(kinds, [first, second, q("transfer")], [passed(first, 2), passed(second, 1)]);
    expect(refillNeed(p, NOW, DEFAULT_RULES)?.slots).toEqual([
      { target: 0, asks: "predict" },
      { target: 1, asks: "critique" },
      { target: 2, asks: "decide" },
    ]);
  });

  it("is not short of a target with an unseen question, nor of one at the cap whose questions were all seen", () => {
    const fresh = [on(0, "recall"), on(1, "classify"), q("transfer")];
    expect(refillNeed(aimed(["term", "distinction"], fresh), NOW, DEFAULT_RULES)).toBeNull();
    const full = [on(0, "recall"), on(0, "classify"), on(0, "teach")];
    const p = aimed(
      ["term"],
      [...full, q("transfer")],
      full.map((x) => at(x, 1)),
    );
    expect(refillNeed(p, NOW, DEFAULT_RULES)).toBeNull();
    expect(runningOut(p, NOW, DEFAULT_RULES)).toBe(false);
    // Seen more than 21 days ago they are unseen again.
    expect(
      refillNeed(
        aimed(
          ["term"],
          [...full, q("transfer")],
          full.map((x) => at(x, 22)),
        ),
        NOW,
        DEFAULT_RULES,
      ),
    ).toBeNull();
  });

  it("does not count a card's check or a held question as unseen: practice never asks them", () => {
    const check = on(0, "recall", { card: "c_1" });
    const held = on(0, "classify");
    const p = { ...aimed(["term"], [check, held, q("transfer")]), held: [held.id] } as KeyPointView;
    expect(refillNeed(p, NOW, DEFAULT_RULES)?.slots).toEqual([{ target: 0, asks: "recall" }]);
  });

  it("runs out when a target in reach needs a question, or once practised when no transfer case is unused", () => {
    const first = on(0, "recall");
    expect(runningOut(aimed(["term"], [first]), NOW, DEFAULT_RULES)).toBe(false);
    expect(runningOut(aimed(["term"], [first], [at(first, 0)]), NOW, DEFAULT_RULES)).toBe(true);
    const t = q("transfer");
    const p = aimed(["term"], [first, on(0, "classify"), t], [at(first, 0)]);
    expect(runningOut(p, NOW, DEFAULT_RULES)).toBe(false);
    expect(runningOut({ ...p, evidence: [...p.evidence, at(t, 0, "gotIt")] }, NOW, DEFAULT_RULES)).toBe(true);
  });

  it("tops a first bank up only for a key point with no question on its first target", () => {
    expect(
      topUpSlots(
        [
          { kind: "term", asked: [] },
          { kind: "code", asked: [] },
        ],
        DEFAULT_RULES,
      ),
    ).toEqual([{ target: 0, asks: "recall" }]);
    expect(
      topUpSlots(
        [
          { kind: "term", asked: ["recall"] },
          { kind: "code", asked: [] },
        ],
        DEFAULT_RULES,
      ),
    ).toEqual([]);
  });

  it("asks a first bank for the first `firstBank` targets that have no question, and a spare on the first", () => {
    const kinds = ["term", "mechanism", "procedure"] as const;
    expect(
      firstSlots(
        kinds.map((kind) => ({ kind, asked: [] })),
        DEFAULT_RULES,
      ),
    ).toEqual([
      { target: 0, asks: "recall" },
      { target: 1, asks: "explain" },
      // A spare on the first target, of its next type.
      { target: 0, asks: "classify" },
    ]);
    expect(
      firstSlots(
        [
          { kind: "term", asked: ["recall"] },
          { kind: "code", asked: [] },
        ],
        DEFAULT_RULES,
      ),
    ).toEqual([{ target: 1, asks: "write" }]);
  });

  it(
    "spends a transfer case whose lowest mark was Partly or Not yet, and keeps one that passed " + "or was not graded",
    () => {
      const failed = q("transfer");
      const partly = q("transfer");
      const passed = q("transfer");
      const ungraded = q("transfer");
      const p = point(
        [failed, partly, passed, ungraded],
        [at(failed, 1, "notYet"), at(partly, 1, "partly"), at(passed, 1, "gotIt"), at(ungraded, 1)],
      );
      expect(spentTransfers(p)).toEqual([failed.id, partly.id]);
    },
  );
});

describe("checks and whole-idea questions", () => {
  it("sizes a key point's checks by its weight, within the rules' range", () => {
    expect([2, 3, 4, 6, 7].map((w) => checksFor(w, DEFAULT_RULES))).toEqual([1, 1, 2, 2, 3]);
    expect(checksFor(30, DEFAULT_RULES)).toBe(3);
    expect(checksFor(0, DEFAULT_RULES)).toBe(1);
  });
  it("wants a whole-idea question when the idea has two or more key points and none", () => {
    const k2 = tid("k", 2);
    const whole = q("predict", { keyPoints: [K, k2] });
    const a = point([q("recall")]);
    const b = { ...point([]), id: k2 };
    expect(needsWhole({ keyPoints: [a, b] })).toBe(true);
    expect(needsWhole({ keyPoints: [point([whole]), { ...b, bank: [whole] }] })).toBe(false);
    expect(needsWhole({ keyPoints: [a] })).toBe(false);
  });
  it("is short of a whole-idea question even with every key point's bank at the cap and all seen", () => {
    const k2 = tid("k", 2);
    const full = (id: typeof K) => {
      const bank = Array.from({ length: 3 }, (_, i) =>
        q((["recall", "predict", "classify"] as const)[i % 3]!, { keyPoints: [id] }),
      );
      return {
        ...point(
          [...bank, q("transfer", { keyPoints: [id] })],
          bank.map((x) => at(x, 1)),
        ),
        id,
      };
    };
    const two = { keyPoints: [full(K), full(k2)] };
    expect(two.keyPoints.some((k) => refillNeed(k, NOW, DEFAULT_RULES) !== null)).toBe(false);
    expect(needsWhole(two)).toBe(true);
    expect(bankShort(two, NOW, DEFAULT_RULES)).toBe(true);
    expect(bankShort({ keyPoints: [full(K)] }, NOW, DEFAULT_RULES)).toBe(false);
  });
});
