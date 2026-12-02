import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import type { OptionId } from "../ids";
import { tid } from "../testing/testkit";
import type { TapQuestion } from "../types";
import {
  blankMark,
  blanksOf,
  checkTap,
  layoutTap,
  numberedDiagram,
  startingAnswer,
  tapAnswer,
  tapGrade,
  validateTapQuestion,
} from "./taps";

const o = (n: number) => tid("o", n) as OptionId;
type Opt = TapQuestion["options"][number];
const q = (shape: TapQuestion["shape"], options: Opt[], key: OptionId[]): TapQuestion => ({
  id: tid("q", 1),
  keyPoints: [tid("k", 1), tid("k", 2)],
  type: "recall",
  taughtBy: { sentence: "s" },
  form: "tap",
  shape,
  prompt: "p",
  options,
  key,
});
const opt = (n: number, text: string, extra: Partial<Opt> = {}): Opt => ({ id: o(n), text, ...extra });

const choose = q(
  "choose",
  [
    opt(1, "a ring", {}),
    opt(2, "mod 9", { feedback: "Mod moves nearly every key." }),
    opt(3, "a seed", { feedback: "A new seed moves them all." }),
  ],
  [o(1)],
);
const spot = q(
  "spot",
  [
    opt(1, "one"),
    opt(2, "two"),
    opt(3, "three", { feedback: "Three skips a step." }),
    opt(4, "four", { feedback: "Four repeats one." }),
  ],
  [o(3), o(4)],
);
const order = q("order", [opt(1, "first"), opt(2, "second"), opt(3, "third")], [o(2), o(3), o(1)]);
const match = q(
  "match",
  [
    opt(1, "L1", { side: "left" }),
    opt(2, "L2", { side: "left" }),
    opt(3, "R1", { side: "right" }),
    opt(4, "R2", { side: "right" }),
  ],
  [o(4), o(3)],
);

describe("checking a tap", () => {
  it("choose: the one right option is right, any other is wrong with its misconception", () => {
    expect(checkTap(choose, [o(1)])).toMatchObject({ right: true, feedback: [], answer: ["a ring"] });
    expect(checkTap(choose, [o(2)])).toMatchObject({
      right: false,
      feedback: ["Mod moves nearly every key."],
      answer: ["a ring"],
    });
    expect(checkTap(choose, []).right).toBe(false);
    expect(checkTap(choose, [o(1), o(2)]).right).toBe(false);
  });

  it(
    "spot: exactly the wrong steps, in any order; a wrong answer shows every wrong step's " + "text, picked or missed",
    () => {
      expect(checkTap(spot, [o(4), o(3)])).toMatchObject({ right: true, feedback: [] });
      expect(checkTap(spot, [o(3)])).toMatchObject({
        right: false,
        feedback: ["Three skips a step.", "Four repeats one."],
      });
      expect(checkTap(spot, [o(3), o(4), o(2)])).toMatchObject({
        right: false,
        feedback: ["Three skips a step.", "Four repeats one."],
      });
      expect(checkTap(spot, [o(2)]).feedback).toEqual(["Three skips a step.", "Four repeats one."]);
    },
  );

  it("order: only the whole right order; a partial or near order is wrong", () => {
    expect(checkTap(order, [o(2), o(3), o(1)]).right).toBe(true);
    expect(checkTap(order, [o(2), o(1), o(3)]).right).toBe(false);
    expect(checkTap(order, [o(2), o(3)]).right).toBe(false);
    expect(checkTap(order, [o(1), o(2), o(3)]).answer).toEqual(["second", "third", "first"]);
  });

  it("match: the right partners in the left order; a swap is wrong", () => {
    expect(checkTap(match, [o(4), o(3)])).toMatchObject({ right: true, feedback: [], answer: ["L1 → R2", "L2 → R1"] });
    expect(checkTap(match, [o(3), o(4)]).right).toBe(false);
    expect(checkTap(match, [o(4)]).right).toBe(false);
  });

  it("marks each option: what was picked, what was right, and the misconception beside its own option", () => {
    const verdicts = (r: ReturnType<typeof checkTap>) =>
      Object.fromEntries([...r.marks].map(([id, m]) => [id, m.verdict]));
    const wrong = checkTap(choose, [o(2)]);
    expect(verdicts(wrong)).toEqual({ [o(1)]: "missed", [o(2)]: "wrong", [o(3)]: null });
    expect(wrong.marks.get(o(2))!.feedback).toBe("Mod moves nearly every key.");
    expect(wrong.marks.get(o(3))!.feedback).toBeNull();
    expect(wrong.given).toEqual([o(2)]);
    expect(verdicts(checkTap(choose, [o(1)]))).toEqual({ [o(1)]: "right", [o(2)]: null, [o(3)]: null });
    // A spot puts the misconception on every wrong step, picked or missed, and none when right.
    const spotted = checkTap(spot, [o(3), o(2)]);
    expect(verdicts(spotted)).toEqual({ [o(1)]: null, [o(2)]: "wrong", [o(3)]: "right", [o(4)]: "missed" });
    expect([...spotted.marks.values()].map((m) => m.feedback)).toEqual([
      null,
      null,
      "Three skips a step.",
      "Four repeats one.",
    ]);
    expect([...checkTap(spot, [o(3), o(4)]).marks.values()].every((m) => m.feedback === null)).toBe(true);
    // An order says where each step was put; a match names each left option's right partner.
    const ordered = checkTap(order, [o(2), o(1), o(3)]);
    expect([...ordered.marks].map(([id, m]) => [id, m.verdict, m.placed])).toEqual([
      [o(1), "wrong", 2],
      [o(2), "right", 1],
      [o(3), "wrong", 3],
    ]);
    const matched = checkTap(match, [o(4), o(4)]);
    expect([...matched.marks].map(([id, m]) => [id, m.verdict, m.partner])).toEqual([
      [o(1), "right", o(4)],
      [o(2), "wrong", o(3)],
    ]);
  });

  it("an answer that repeats an option or names a stranger is wrong, never a throw", () => {
    expect(checkTap(order, [o(2), o(2), o(3)]).right).toBe(false);
    expect(checkTap(choose, [o(9)]).right).toBe(false);
    expect(checkTap(match, [o(4), o(4)]).right).toBe(false);
  });

  it("grades whole, on every key point, and records the options picked", () => {
    expect(tapGrade(choose, checkTap(choose, [o(1)])).points).toEqual({
      [tid("k", 1)]: { mark: "gotIt" },
      [tid("k", 2)]: { mark: "gotIt" },
    });
    expect(tapGrade(choose, checkTap(choose, [o(2)])).points[tid("k", 2)]).toEqual({ mark: "notYet" });
    expect(tapGrade(choose, checkTap(choose, [o(1)])).by).toEqual({ kind: "code" });
    expect(tapAnswer([o(2), o(1)])).toEqual({ options: [o(2), o(1)] });
  });
});

describe("laying a tap out", () => {
  const ids = (l: ReturnType<typeof layoutTap>) => ("left" in l ? [...l.left, ...l.right] : l.options).map((x) => x.id);

  it("shows every option once, and the same way for the same seed", () => {
    const a = layoutTap(spot, fakePort({}, { seed: 7 }).random);
    const b = layoutTap(spot, fakePort({}, { seed: 7 }).random);
    expect(ids(a)).toEqual(ids(b));
    expect([...ids(a)].sort()).toEqual(spot.options.map((x) => x.id).sort());
  });

  it("differs between seeds", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) seen.add(ids(layoutTap(spot, fakePort({}, { seed }).random)).join());
    expect(seen.size).toBeGreaterThan(1);
  });

  it("a match keeps the left column as written and shuffles only the right", () => {
    for (let seed = 1; seed <= 6; seed++) {
      const l = layoutTap(match, fakePort({}, { seed }).random);
      if (l.shape !== "match") throw new Error("shape");
      expect(l.left.map((x) => x.id)).toEqual([o(1), o(2)]);
      expect(l.right.map((x) => x.id).sort()).toEqual([o(3), o(4)]);
    }
  });

  it("an order never arrives solved", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const l = layoutTap(order, fakePort({}, { seed }).random);
      expect(ids(l)).not.toEqual(order.key);
    }
  });
});

describe("validating a tap question", () => {
  const bad = (question: TapQuestion) => validateTapQuestion(question);
  it("accepts a question whose key fits its shape", () => {
    for (const x of [choose, spot, order, match]) expect(validateTapQuestion(x)).toBeNull();
  });
  it("choose: exactly one key", () => {
    expect(bad({ ...choose, key: [] })).not.toBeNull();
    expect(bad({ ...choose, key: [o(1), o(2)] })).not.toBeNull();
    expect(bad({ ...choose, key: [o(9)] })).not.toBeNull();
  });
  it("spot: at least one key, all options", () => {
    expect(bad({ ...spot, key: [] })).not.toBeNull();
    expect(bad({ ...spot, key: [o(3), o(3)] })).not.toBeNull();
    expect(bad({ ...spot, key: [o(9)] })).not.toBeNull();
  });
  it("order: a full permutation", () => {
    expect(bad({ ...order, key: [o(1), o(2)] })).not.toBeNull();
    expect(bad({ ...order, key: [o(1), o(2), o(2)] })).not.toBeNull();
    expect(bad({ ...order, key: [o(1), o(2), o(9)] })).not.toBeNull();
  });
  it("match: equal sides, one right partner per left, each once, right-hand only", () => {
    expect(bad({ ...match, key: [o(4)] })).not.toBeNull();
    expect(bad({ ...match, key: [o(4), o(4)] })).not.toBeNull();
    expect(bad({ ...match, key: [o(1), o(3)] })).not.toBeNull();
    expect(
      bad({
        ...match,
        options: [opt(1, "L1", { side: "left" }), opt(2, "L2", { side: "left" }), opt(3, "R1", { side: "right" })],
        key: [o(3), o(3)],
      }),
    ).not.toBeNull();
    expect(bad({ ...match, options: match.options.map((x) => (x.id === o(4) ? opt(4, "R2") : x)) })).not.toBeNull();
  });
  it("sides belong to a match only, and a question has two options at least", () => {
    expect(
      bad({ ...choose, options: choose.options.map((x, i) => (i === 0 ? { ...x, side: "left" as const } : x)) }),
    ).not.toBeNull();
    expect(bad({ ...choose, options: [choose.options[0]!], key: [o(1)] })).not.toBeNull();
  });
});

const sort = q(
  "sort",
  [
    opt(1, "salt", { side: "left" }),
    opt(2, "sugar", { side: "left" }),
    opt(3, "pepper", { side: "left" }),
    opt(4, "Savoury", { side: "right" }),
    opt(5, "Sweet", { side: "right" }),
  ],
  [o(4), o(5), o(4)],
);
const DIAGRAM = 'flowchart LR\n  A["@1"] --> B["@2"]';
const label: TapQuestion = {
  ...q(
    "label",
    [
      opt(1, "1", { side: "left" }),
      opt(2, "2", { side: "left" }),
      opt(3, "client", { side: "right" }),
      opt(4, "server", { side: "right" }),
      opt(5, "cache", { side: "right" }),
    ],
    [o(3), o(4)],
  ),
  diagram: DIAGRAM,
};

describe("sort into groups", () => {
  it("is right only when every item is in its group; a group takes any number of items", () => {
    expect(checkTap(sort, [o(4), o(5), o(4)])).toMatchObject({
      right: true,
      answer: ["salt \u2192 Savoury", "sugar \u2192 Sweet", "pepper \u2192 Savoury"],
    });
    expect(checkTap(sort, [o(4), o(4), o(4)]).right).toBe(false);
    expect(checkTap(sort, [o(4), o(5)]).right).toBe(false);
    expect(checkTap(sort, [o(4), o(5), o(1)]).right).toBe(false);
  });

  it("marks each item and names the group a wrong one belongs to", () => {
    const r = checkTap(sort, [o(4), o(4), o(4)]);
    expect(r.marks.get(o(1))).toMatchObject({ verdict: "right", partner: o(4) });
    expect(r.marks.get(o(2))).toMatchObject({ verdict: "wrong", partner: o(5) });
  });

  it("is laid out with the items as written and the groups in their order; the draft has a slot per item", () => {
    const layout = layoutTap(sort, fakePort().random);
    expect(layout).toMatchObject({ shape: "sort" });
    if (layout.shape !== "sort") throw new Error();
    expect(layout.left.map((x) => x.text)).toEqual(["salt", "sugar", "pepper"]);
    expect(layout.right.map((x) => x.text)).toEqual(["Savoury", "Sweet"]);
    expect(startingAnswer(layout)).toEqual([null, null, null]);
  });

  it("must have 3 to 8 items, 2 to 4 groups, and every group used", () => {
    expect(validateTapQuestion(sort)).toBeNull();
    expect(validateTapQuestion({ ...sort, key: [o(4), o(4), o(4)] })).toMatch(/at least one item/);
    expect(
      validateTapQuestion({ ...sort, options: sort.options.filter((x) => x.id !== o(3)), key: [o(4), o(5)] }),
    ).toMatch(/3 to 8 items/);
    expect(
      validateTapQuestion({ ...sort, options: sort.options.filter((x) => x.id !== o(5)), key: [o(4), o(4), o(4)] }),
    ).toMatch(/2 to 4 groups/);
    expect(validateTapQuestion({ ...sort, options: sort.options.map((x) => ({ ...x, side: undefined })) })).toMatch(
      /side/,
    );
  });

  it("a choice with a repeated key is still refused", () => {
    expect(validateTapQuestion({ ...choose, key: [o(1), o(1)] })).toMatch(/distinct/);
  });
});

describe("label the diagram", () => {
  it("is right when each blank has its word; a word is used once", () => {
    expect(checkTap(label, [o(3), o(4)])).toMatchObject({
      right: true,
      answer: ["1 \u2192 client", "2 \u2192 server"],
    });
    expect(checkTap(label, [o(4), o(3)]).right).toBe(false);
    expect(checkTap(label, [o(3), o(3)]).right).toBe(false);
    expect(checkTap(label, [o(3), o(5)]).marks.get(o(2))).toMatchObject({ verdict: "wrong", partner: o(4) });
  });

  it("keeps the blanks in order and shuffles the word bank", () => {
    const layout = layoutTap(label, fakePort().random);
    if (layout.shape !== "label") throw new Error();
    expect(layout.left.map((x) => x.text)).toEqual(["1", "2"]);
    expect([...layout.right.map((x) => x.text)].sort()).toEqual(["cache", "client", "server"]);
  });

  it("needs a diagram that shows every blank, named in order, with a bank of the right size", () => {
    expect(validateTapQuestion(label)).toBeNull();
    expect(validateTapQuestion({ ...label, diagram: 'flowchart LR\n  A["@1"] --> B["x"]' })).toMatch(/every blank/);
    expect(validateTapQuestion({ ...label, diagram: 'flowchart LR\n  A["@1"] --> B["@2"] --> C["@3"]' })).toMatch(
      /every blank/,
    );
    expect(validateTapQuestion({ ...label, diagram: undefined } as unknown as TapQuestion)).toMatch(/empty/);
    expect(validateTapQuestion({ ...label, diagram: "gantt\n  title x" })).toMatch(/not drawn/);
    expect(
      validateTapQuestion({
        ...label,
        options: label.options.filter((x) => x.id !== o(5)).map((x) => (x.id === o(4) ? x : x)),
        key: [o(3), o(4)],
      }),
    ).toBeNull();
    expect(
      validateTapQuestion({ ...label, options: label.options.filter((x) => x.id !== o(4)), key: [o(3), o(5)] }),
    ).toBeNull();
    expect(
      validateTapQuestion({
        ...label,
        options: label.options.filter((x) => x.side === "left" || x.id === o(3)),
        key: [o(3), o(3)],
      }),
    ).toMatch(/word for each|distinct/);
    expect(
      validateTapQuestion({ ...label, options: label.options.map((x) => (x.id === o(2) ? { ...x, text: "3" } : x)) }),
    ).toMatch(/in order/);
  });

  it("draws a blank as its number, in plain text we write", () => {
    expect(blanksOf(DIAGRAM)).toEqual([1, 2]);
    expect(blankMark(1)).toBe("Blank 1");
    expect(numberedDiagram(DIAGRAM)).toBe('flowchart LR\n  A["Blank 1"] --> B["Blank 2"]');
    expect(numberedDiagram("no blanks @10")).toContain("@10");
  });
});

describe("a choice that asks for a reason", () => {
  it("is checked on its pick alone, and records the reason with the pick", () => {
    const reasoned = { ...choose, reason: "Because only nearby keys move." };
    expect(checkTap(reasoned, [o(1)]).right).toBe(true);
    expect(checkTap(reasoned, [o(2)]).right).toBe(false);
    expect(tapAnswer([o(1)], "because")).toEqual({ options: [o(1)], reason: "because" });
    expect(tapAnswer([o(1)])).toEqual({ options: [o(1)] });
    expect(validateTapQuestion(reasoned)).toBeNull();
  });
  it("only a choice may have one, and it is not blank", () => {
    expect(validateTapQuestion({ ...order, reason: "why" })).toMatch(/Only a choice/);
    expect(validateTapQuestion({ ...choose, reason: "  " })).toMatch(/not blank/);
  });
});
