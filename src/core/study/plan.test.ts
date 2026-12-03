import { describe, expect, it } from "vitest";
import { along, headingOf, lookAt, note, NO_TRAIL, placeOf, planOf, type LessonShape, type Trail } from "./plan";
import type { Ask, Plan, Step } from "./session";

const kept: LessonShape = {
  opener: { kind: "problem", text: "What if?" },
  cards: [
    { text: "### Why the pivot is excluded\n\nBecause it is.", id: "c1" as never, lesson: "f" as never },
    { text: "The second card. It says more.", id: "c2" as never, lesson: "f" as never },
    { text: "### Three\n\nText.", id: "c3" as never, lesson: "f" as never },
  ],
  done: true,
};

const card = (index: number, of = 3): Step => ({
  kind: "card",
  index,
  of,
  about: false,
  text: "",
  id: null,
  lesson: null,
  ask: null,
  answered: [],
  more: 0,
  opener: null,
  coming: false,
  draft: false,
  owed: null,
  then: "card",
});
const ask = (id: string, stage: Ask["stage"], counts = true, asks: "recall" | "transfer" = "recall"): Ask =>
  ({
    question: { id, asks, form: "tap" },
    stage,
    tag: { counts },
    counted: stage === "answered" ? { counts, why: null } : null,
  }) as unknown as Ask;
const practice = (a: Ask | null): Step => ({ kind: "practice", ask: a });

const walk = (steps: Step[]): Trail => steps.reduce(note, NO_TRAIL);
const dots = (p: Plan | null) =>
  p!.groups.flatMap((g) =>
    g.dots.map((d) => `${g.kind}:${d.n}:${d.state}${d.visitable ? "+" : ""}${d.shown ? "*" : ""}`),
  );

describe("the plan of a walk", () => {
  it("a lesson: warm-up, one step per card, then the wrap-up; done steps and cards written ahead can be shown", () => {
    const steps = [
      { kind: "opener", opener: kept.opener!, cards: 3, draft: false, whole: true } as Step,
      card(0),
      card(1),
    ];
    const plan = planOf(walk(steps), card(1), kept, null);
    expect(plan!.groups.map((g) => g.kind)).toEqual(["warmUp", "lesson", "wrapUp"]);
    expect(dots(plan)).toEqual([
      "warmUp:1:done+",
      "lesson:1:done+",
      "lesson:2:here*",
      "lesson:3:ahead+",
      "wrapUp:1:ahead",
    ]);
    expect(plan!.groups[1]!.dots.map((d) => d.what)).toEqual([
      { kind: "card", heading: "Why the pivot is excluded" },
      { kind: "card", heading: "The second card" },
      { kind: "card", heading: "Three" },
    ]);
    expect(plan!.groups[1]!.more).toBe(false);
  });

  it("looking at a past card shows it, and the dot here becomes the way back", () => {
    const trail = walk([card(0), card(1), card(2)]);
    const look = lookAt(trail, "card:0", kept);
    expect(look).toMatchObject({ kind: "card", index: 0, of: 3, text: kept.cards[0]!.text, id: "c1" });
    const plan = planOf(trail, card(2), kept, "card:0");
    expect(dots(plan)).toEqual([
      "warmUp:1:done+",
      "lesson:1:done*",
      "lesson:2:done+",
      "lesson:3:here+",
      "wrapUp:1:ahead",
    ]);
    expect(plan!.looking).toBe(true);
  });

  it("a lesson still being written: only cards written can be shown, and more are to come", () => {
    const sofar: LessonShape = {
      opener: kept.opener,
      cards: [
        { text: "one", id: null, lesson: null },
        { text: "two", id: null, lesson: null },
      ],
      done: false,
    };
    const draft: Step = { ...card(0, 4), draft: true } as Step;
    const plan = planOf(walk([draft]), draft, sofar, null);
    expect(dots(plan)).toEqual(["warmUp:1:done+", "lesson:1:here*", "lesson:2:ahead+", "wrapUp:1:ahead"]);
    expect(plan!.groups[1]!.more).toBe(true);
    const waiting: Step = { kind: "writing", waiting: { for: "card", index: 2 }, read: [] };
    expect(dots(planOf(walk([draft, card(1), waiting]), waiting, sofar, null))).toEqual([
      "warmUp:1:done+",
      "lesson:1:done+",
      "lesson:2:done+",
      "lesson:3:here*",
      "wrapUp:1:ahead",
    ]);
    expect(lookAt(walk([draft]), "card:2", sofar)).toBeNull();
  });

  it("practice: the questions answered so far, the one here and then more, never a total and never an end", () => {
    const a1 = ask("q1", "answered");
    const a2 = ask("q2", "answered", false, "transfer");
    const a3 = ask("q3", "asking");
    const trail = walk([practice(ask("q1", "asking")), practice(a1), practice(a2), practice(a3)]);
    const plan = planOf(trail, practice(a3), null, null);
    expect(plan!.groups.map((g) => g.kind)).toEqual(["questions"]);
    expect(dots(plan)).toEqual(["questions:1:done+", "questions:2:done+", "questions:3:here*"]);
    expect(plan!.groups[0]!.more).toBe(true);
    expect(plan!.groups[0]!.dots.map((d) => d.what)).toEqual([
      { kind: "question", asked: "Recall" },
      { kind: "question", asked: "Transfer" },
      { kind: "question", asked: "Recall" },
    ]);
    expect(lookAt(trail, "q:q2", null)).toMatchObject({
      kind: "question",
      n: 2,
      answered: { ...a2, thatsToday: false },
      again: null,
    });
    // A question not yet answered has nothing to show back.
    expect(lookAt(trail, "q:q3", null)).toBeNull();
    // The lesson offered after misses in a row: the round's walk, no dot here, more to come.
    const offer: Step = { kind: "offer", missed: null, next: null };
    const offered = planOf(note(trail, offer), offer, null, null);
    expect(dots(offered)).toEqual(["questions:1:done+", "questions:2:done+", "questions:3:done"]);
    expect(offered!.groups[0]!.more).toBe(true);
  });

  it("I already know this: its questions are known in number; those ahead cannot be shown", () => {
    const a1 = ask("k1", "answered");
    const s1: Step = { kind: "know", index: 1, of: 3, ask: ask("k2", "asking"), result: null, missed: null };
    const plan = planOf(
      walk([{ kind: "know", index: 0, of: 3, ask: a1, result: null, missed: null }, s1]),
      s1,
      null,
      null,
    );
    expect(dots(plan)).toEqual(["questions:1:done+", "questions:2:here*", "questions:3:ahead"]);
    expect(plan!.groups[0]!.dots.every((d) => d.what.kind === "question" && d.what.asked === "Prove it")).toBe(true);
  });

  it("there is no plan at the head or the lesson read through, and a new walk starts afresh", () => {
    const head: Step = { kind: "head" };
    expect(planOf(note(walk([card(0), card(1)]), head), head, kept, null)).toBeNull();
    const trail = walk([card(0), card(1), head, practice(ask("q1", "asking"))]);
    expect(trail).toMatchObject({ walk: "practice", reached: -1 });
  });

  it("Alt+↑/↓ moves along what can be shown, the step here included, from what is on screen", () => {
    const trail = walk([card(0), card(1), card(2)]);
    const here = planOf(trail, card(1), kept, null)!;
    expect(along(here, -1)).toBe("card:0");
    expect(along(here, 1)).toBe("card:2");
    const looking = planOf(trail, card(1), kept, "card:0")!;
    expect(along(looking, -1)).toBe("warm");
    expect(along(looking, 1)).toBe("card:1");
    const top = planOf(trail, card(1), kept, "warm")!;
    expect(along(top, -1)).toBeNull();
  });

  it("a card's name is its heading, else its first words", () => {
    expect(headingOf("### A **bold** heading\n\nText")).toBe("A bold heading");
    expect(headingOf("First sentence here. Then more.")).toBe("First sentence here");
    expect(headingOf("x".repeat(80))).toHaveLength(58);
  });
});

describe("where the learner is", () => {
  const typed = (stage: Ask["stage"]): Ask =>
    ({ ...ask("e", stage), question: { id: "e", asks: "recall", form: "typed" } }) as unknown as Ask;
  const at = (step: Step) => {
    const p = placeOf(step)!;
    return `${p.group}:${p.n}/${p.of}${p.about ? "~" : ""}${p.answered ? "!" : ""}`;
  };

  it("a lesson goes before you read, card n of N, wrap-up, answered, the end", () => {
    const opener = { kind: "opener", opener: kept.opener!, cards: 3, draft: false, whole: true } as Step;
    expect([
      at(opener),
      at(card(0)),
      at(card(2)),
      at({ kind: "explain", ask: typed("asking") }),
      at({ kind: "explain", ask: typed("answered") }),
      at({ kind: "end" } as Step),
    ]).toEqual(["warmUp:0/0", "lesson:1/3", "lesson:3/3", "wrapUp:0/0", "wrapUp:0/0!", "end:0/0"]);
  });

  it("a lesson still being written says a card waited for has no total", () => {
    expect(at({ kind: "writing", waiting: { for: "card", index: 1 }, read: [] })).toBe("lesson:2/0");
    expect(at({ kind: "writing", waiting: { for: "opener" }, read: [] })).toBe("warmUp:0/0");
    expect(at({ ...(card(0, 4) as Extract<Step, { kind: "card" }>), about: true })).toBe("lesson:1/4~");
  });

  it("a reading, a question, a typed answer read, a run of I already know this, and the head", () => {
    expect(at({ kind: "reading" } as Step)).toBe("reading:0/0");
    expect(at(practice(ask("q", "asking")))).toBe("questions:0/0");
    expect(at(practice(ask("q", "answered")))).toBe("questions:0/0");
    expect(at(practice(typed("answered")))).toBe("questions:0/0!");
    expect(at({ kind: "know", index: 1, of: 4, ask: ask("k", "asking"), result: null } as unknown as Step)).toBe(
      "know:2/4",
    );
    expect(placeOf({ kind: "head" })).toBeNull();
  });
});
