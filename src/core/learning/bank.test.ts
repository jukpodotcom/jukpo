import { describe, expect, it } from "vitest";
import type { AttemptView, KeyPointView } from "../record/replay";
import type { Question } from "../types";
import { tid } from "../testing/testkit";
import {
  MIN_TYPES,
  bankShort,
  bankSizeOf,
  checksFor,
  needOf,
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
    contextsSeen: [],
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
    const a = q("recall", { context: "kitchen" });
    const b = q("predict", { context: "bus" });
    const c = q("recall", { context: "bus" });
    const old = q("classify", { context: "garden" });
    // Recall was used yesterday, apply 30 days ago (so b is unseen again, as is its type's use).
    const p = point([a, b, c, old], [at(a, 1), at(b, 30), at(old, 40)]);
    // Unseen: b, c, old. Type last used: predict 30 d ago, recall 1 d ago, classify 40 d ago. Least recent type:
    // classify.
    expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES)?.id).toBe(old.id);
    expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES, { exclude: [old.id] })?.id).toBe(b.id);
  });

  it("breaks a tie of type by the context used longest ago, then by bank order", () => {
    const a = q("recall", { context: "kitchen" });
    const b = q("recall", { context: "bus" });
    const used = q("predict", { context: "kitchen" });
    const used2 = q("predict", { context: "bus" });
    const p = point([a, b, used, used2], [at(used, 25), at(used2, 40)]);
    // Types: recall never used. Both recall: kitchen was used 25 d ago via `used`, bus 40 d ago: bus first.
    expect(nextQuestion(idea(p), [K], NOW, DEFAULT_RULES)?.id).toBe(b.id);
    expect(nextQuestion(idea(point([a, q("recall", { context: "kitchen" })])), [K], NOW, DEFAULT_RULES)?.id).toBe(a.id);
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

describe("when a bank needs more", () => {
  const six = () => Array.from({ length: 6 }, (_, i) => q((["recall", "predict", "classify"] as const)[i % 3]!));
  it("is not short with 2 or more practice questions unseen in 21 days and an unused transfer case", () => {
    const bank = [...six(), q("transfer")];
    expect(
      refillNeed(
        point(
          bank,
          bank.slice(0, 4).map((x) => at(x, 3)),
        ),
        NOW,
        DEFAULT_RULES,
      ),
    ).toBeNull();
  });
  it(
    "is short with fewer than 2 unseen, asking for enough to bring them back to the bank's " +
      "size, as far as the cap allows",
    () => {
      const bank = [...six(), q("transfer")];
      const seen = bank.slice(0, 5).map((x) => at(x, 3));
      expect(refillNeed(point(bank, seen), NOW, DEFAULT_RULES)).toEqual({ practice: 2, transfer: false });
      // Three weeks on they are unseen again.
      expect(
        refillNeed(
          point(
            bank,
            seen.map((a) => ({ ...a, at: NOW - 22 * DAY })),
          ),
          NOW,
          DEFAULT_RULES,
        ),
      ).toBeNull();
    },
  );
  it("is short of a transfer case when no unused one is kept", () => {
    const t = q("transfer");
    expect(refillNeed(point([...six(), t], [at(t, 1, "gotIt")]), NOW, DEFAULT_RULES)).toEqual({
      practice: 0,
      transfer: true,
    });
    expect(refillNeed(point(six()), NOW, DEFAULT_RULES)).toEqual({ practice: 0, transfer: true });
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

describe("when practice on a key point is about to run out", () => {
  const card = (): Question => q("recall", { card: "c_1" });
  it(
    "is not, with a first bank: short of the bank's size, but two unseen practice questions " + "and nothing practised",
    () => {
      const bank = [card(), q("recall"), q("predict")];
      expect(refillNeed(point(bank), NOW, DEFAULT_RULES)).not.toBeNull();
      expect(runningOut(point(bank), NOW, DEFAULT_RULES)).toBe(false);
      // The card's check answered while the lesson is read: still two unseen, and no practice begun.
      expect(runningOut(point(bank, [at(bank[0]!, 0)]), NOW, DEFAULT_RULES)).toBe(false);
    },
  );
  it("is, with fewer unseen practice questions than refillBelow", () => {
    const bank = [card(), q("recall"), q("predict")];
    expect(runningOut(point(bank, [at(bank[0]!, 0), at(bank[1]!, 0)]), NOW, DEFAULT_RULES)).toBe(true);
    // Seen more than 21 days ago is unseen again (with its transfer case there).
    expect(runningOut(point([...bank, q("transfer")], [at(bank[0]!, 30), at(bank[1]!, 30)]), NOW, DEFAULT_RULES)).toBe(
      false,
    );
  });
  it("is, once practised, with no unused transfer case; a full bank with one is not", () => {
    const six = () => (["recall", "predict", "classify", "critique", "recall", "predict"] as const).map((t) => q(t));
    const bank = six();
    expect(runningOut(point(bank), NOW, DEFAULT_RULES)).toBe(false);
    expect(runningOut(point(bank, [at(bank[0]!, 0)]), NOW, DEFAULT_RULES)).toBe(true);
    const t = q("transfer");
    expect(runningOut(point([...bank, t], [at(bank[0]!, 0)]), NOW, DEFAULT_RULES)).toBe(false);
    expect(runningOut(point([...bank, t], [at(bank[0]!, 0), at(t, 0, "gotIt")]), NOW, DEFAULT_RULES)).toBe(true);
  });
  it("is, when its unseen questions are only a lesson's card checks, which practice never asks", () => {
    // Weight four: a bank of five, two of them card checks never answered, three practice questions of three types seen
    // yesterday.
    const practice = [q("recall"), q("predict"), q("classify")];
    const bank = [card(), card(), ...practice, q("transfer")];
    const p = {
      ...point(
        bank,
        practice.map((x) => at(x, 1)),
      ),
      mustHaves: [1, 2],
      wrongs: [1, 2],
    } as unknown as KeyPointView;
    expect(refillNeed(p, NOW, DEFAULT_RULES)).toEqual({ practice: 3, transfer: false });
    expect(runningOut(p, NOW, DEFAULT_RULES)).toBe(true);
  });
  it("is, when its unseen practice questions are held back by a report, which practice never asks", () => {
    const bank = [q("recall"), q("predict"), q("classify"), q("recall"), q("transfer")];
    const p = {
      ...point(
        bank,
        bank.slice(0, 2).map((x) => at(x, 1)),
      ),
      held: [bank[2]!.id, bank[3]!.id],
    } as KeyPointView;
    expect(runningOut(p, NOW, DEFAULT_RULES)).toBe(true);
  });
});

describe("a bank at its cap", () => {
  it(
    "is not running out when every one of its questions was seen: nothing more can be written, " + "so nothing is owed",
    () => {
      const full = Array.from({ length: DEFAULT_RULES.bankRange[1] }, (_, i) =>
        q((["recall", "predict", "classify"] as const)[i % 3]!),
      );
      const p = point(
        [...full, q("transfer")],
        full.map((x) => at(x, 0)),
      );
      expect(refillNeed(p, NOW, DEFAULT_RULES)).toBeNull();
      expect(runningOut(p, NOW, DEFAULT_RULES)).toBe(false);
    },
  );
});

describe("how many a key point needs, decided once", () => {
  const types = ["recall", "predict", "classify", "critique", "recall", "predict"] as const;
  const ofTypes = (n: number) => Array.from({ length: n }, (_, i) => q(types[i % 3]!));
  it("tops a key point up to the bank's size when it holds fewer practice questions than that, answered or not", () => {
    expect(refillNeed(point(ofTypes(2)), NOW, DEFAULT_RULES)).toEqual({ practice: 4, transfer: true });
    expect(refillNeed(point([...ofTypes(6), q("transfer")]), NOW, DEFAULT_RULES)).toBeNull();
  });
  it("asks for another type when the practice questions use fewer than three", () => {
    const same = Array.from({ length: 6 }, () => q("recall"));
    expect(refillNeed(point([...same, q("transfer")]), NOW, DEFAULT_RULES)).toEqual({
      practice: MIN_TYPES - 1,
      transfer: false,
    });
    expect(needOf({ practice: 6, fresh: 6, types: 3, transfers: 1 }, 5, DEFAULT_RULES)).toBeNull();
  });
  it("is the larger of the three shortfalls", () => {
    expect(needOf({ practice: 3, fresh: 3, types: 3, transfers: 1 }, 5, DEFAULT_RULES)).toEqual({
      practice: 3,
      transfer: false,
    });
    expect(needOf({ practice: 5, fresh: 1, types: 3, transfers: 1 }, 5, DEFAULT_RULES)).toEqual({
      practice: 3,
      transfer: false,
    });
    expect(needOf({ practice: 6, fresh: 6, types: 1, transfers: 0 }, 5, DEFAULT_RULES)).toEqual({
      practice: 2,
      transfer: true,
    });
  });
  it("sizes a key point's bank and checks by its weight, within the rules' ranges", () => {
    // Weight is must-haves plus wrong answers: 2 to 7.
    expect([2, 3, 4, 5, 6, 7].map((w) => bankSizeOf(w, DEFAULT_RULES))).toEqual([3, 4, 5, 6, 7, 8]);
    expect(bankSizeOf(1, DEFAULT_RULES)).toBe(3);
    expect(bankSizeOf(20, DEFAULT_RULES)).toBe(8);
    expect([2, 3, 4, 6, 7].map((w) => checksFor(w, DEFAULT_RULES))).toEqual([1, 1, 2, 2, 3]);
    expect(checksFor(30, DEFAULT_RULES)).toBe(3);
    expect(checksFor(0, DEFAULT_RULES)).toBe(1);
  });
  it("never tops a bank up past the greatest of `bankRange`, however many of its questions were seen", () => {
    const most = DEFAULT_RULES.bankRange[1];
    expect(needOf({ practice: most, fresh: 0, types: 3, transfers: 1 }, 7, DEFAULT_RULES)).toBeNull();
    expect(needOf({ practice: 3 * most, fresh: 0, types: 3, transfers: 1 }, 7, DEFAULT_RULES)).toBeNull();
    // Room for one more under the cap asks for one, not for a whole bank's worth.
    expect(needOf({ practice: most - 1, fresh: 0, types: 3, transfers: 1 }, 7, DEFAULT_RULES)).toEqual({
      practice: 1,
      transfer: false,
    });
    // A key point with too few types is still asked for them: variety is worth a question over the cap.
    expect(needOf({ practice: most, fresh: 0, types: 1, transfers: 1 }, 7, DEFAULT_RULES)).toEqual({
      practice: MIN_TYPES - 1,
      transfer: false,
    });
  });
  it("asks a light key point for fewer, a heavy one for more", () => {
    expect(needOf({ practice: 0, fresh: 0, types: 0, transfers: 1 }, 2, DEFAULT_RULES)).toEqual({
      practice: 3,
      transfer: false,
    });
    expect(needOf({ practice: 0, fresh: 0, types: 0, transfers: 1 }, 7, DEFAULT_RULES)).toEqual({
      practice: 8,
      transfer: false,
    });
    expect(needOf({ practice: 3, fresh: 3, types: 3, transfers: 1 }, 2, DEFAULT_RULES)).toBeNull();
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
      const bank = Array.from({ length: DEFAULT_RULES.bankRange[1] }, (_, i) =>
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
