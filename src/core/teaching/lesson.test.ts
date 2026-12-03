import { assemble } from "../models/tasks";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { createModels, Refusal } from "../models/models";
import { TASKS } from "../tasks";
import { tid } from "../testing/testkit";
import { createTeaching, LESSON_TASK } from ".";
import { lessonRedo, lessonRequest, readLesson, type LessonInput } from "./lesson";
import { lessonReply, sentenceOf } from "./fixtures";

const K = [tid("k", 1), tid("k", 2), tid("k", 3)];
const input: LessonInput = {
  space: { title: "S", kind: "knowledge" },
  idea: { title: "Idea", kind: "concept", afterThis: "Do it." },
  points: K.map((id, i) => ({ id, text: `Key point ${i + 1}` })),
};
const withFirst = (text: string) => {
  const cards = JSON.parse(lessonReply()).cards;
  cards[0].text = text;
  return lessonReply({ cards });
};

describe("the lesson prompt", () => {
  const system = assemble(lessonRequest(input).system);
  it("asks for cards set out for reading", () => {
    expect(system).toContain('begins with a "### " heading of 3 to 6 words');
    expect(system).toContain("short paragraphs of 2 to 4 related sentences");
    expect(system).toContain("Never give each sentence its own paragraph");
    expect(system).toContain("**Bold** the 1 to 3 key terms");
    expect(system).toContain("Use a list only for real steps or a real set");
    expect(system).toContain("At most one diagram per card, placed right after the sentence it illustrates");
    expect(system).toContain("caption in italics saying what to notice");
    expect(system).toContain("> **Key idea:**");
    expect(system).toContain("The opener is a short scene or question");
  });
  it("shows a good card on another subject, and counts words without the Markdown", () => {
    expect(system).toContain("### Why bread dough rises");
    expect(system).toContain("40 to 120 words");
    expect(system).toContain("not the heading, Markdown marks or a diagram's source");
  });
});

describe("a lesson card's form", () => {
  it("must open with a heading", () => {
    expect(readLesson(withFirst(`Card 1 begins. ${sentenceOf(1)} It ends.`), input)).toEqual(
      new Refusal("The model wrote a lesson card without a heading.", "heading"),
    );
    expect(readLesson(withFirst(`## A heading\n${sentenceOf(1)}`), input)).toHaveProperty("kind", "lesson");
  });
  it("is refused when it is mostly one-sentence paragraphs, and kept when they are few", () => {
    const chopped = `### Key point 1\n\nA leader is chosen.\n\n${sentenceOf(1)}\n\nFollowers wait.\n\nThey reply to \
the leader.`;
    expect(readLesson(withFirst(chopped), input)).toMatchObject({
      why: expect.stringMatching(/group sentences into paragraphs/),
      reason: "chopped",
    });
    const fine = `### Key point 1\n\nA leader is chosen. ${sentenceOf(1)}\n\nFollowers wait. They reply to the \
leader.\n\nOnly one leads.`;
    expect(readLesson(withFirst(fine), input)).toHaveProperty("kind", "lesson");
    // Lists, quotes and captions are not prose paragraphs.
    const listed = `### Key point 1\n\n${sentenceOf(1)}\n\nRules:\n\n- one\n- two\n\n> **Key idea:** One \
leads.\n\n*Notice the arrow.*`;
    expect(readLesson(withFirst(listed), input)).toHaveProperty("kind", "lesson");
  });
  it("is checked after everything else, so only an otherwise good lesson is asked again", () => {
    const cards = JSON.parse(lessonReply()).cards;
    cards[0].text = "No heading here.";
    expect(readLesson(lessonReply({ cards }), input)).toMatchObject({
      why: expect.stringMatching(/card's check on something the card does not say/),
    });
  });
});

describe("a second try at a lesson's form", () => {
  it("is asked for a form refusal only, with the reply and what to fix", () => {
    const reply = withFirst(`Card 1 begins. ${sentenceOf(1)}`);
    const refusal = readLesson(reply, input);
    expect(refusal).toBeInstanceOf(Refusal);
    const redo = lessonRedo(input, reply, (refusal as Refusal).reason);
    expect(redo?.request.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(redo?.request.messages[1]!.content).toBe(reply);
    expect(redo?.request.messages[2]!.content).toContain('"### " heading');
    expect(lessonRedo(input, reply, null)).toBeNull();
    expect(lessonRedo(input, reply, "The model wrote a lesson card without a heading.")).toBeNull();
  });
  it("keeps only the same lesson set out again: never a split, nor a lesson whose content changed", async () => {
    const port = fakePort({}, { now: 1 });
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    const first = withFirst(`Card 1 begins. ${sentenceOf(1)}`);
    let second = "";
    port.models.script = (request) => [request.messages.length === 1 ? first : second];
    const teaching = createTeaching(createModels(port.models, TASKS).asking);
    const redo = async (reply: string) => ((second = reply), teaching.lesson(input, () => undefined).result);

    await expect(
      redo(
        JSON.stringify({
          several: [
            { title: "A", kind: "concept", afterThis: "A.", points: ["P1"] },
            { title: "B", kind: "concept", afterThis: "B.", points: ["P2", "P3"] },
          ],
        }),
      ),
    ).rejects.toThrow();
    await expect(redo(lessonReply())).rejects.toThrow();
    const reworded = JSON.parse(first);
    reworded.points.P2.mustHaves = ["something else"];
    reworded.cards[0].text = `### Key point 1\n\nCard 1 begins. ${sentenceOf(1)}`;
    await expect(redo(JSON.stringify(reworded))).rejects.toThrow();

    const got = await redo(withFirst(`### Key point 1\n\nCard 1 begins.\n${sentenceOf(1)}`));
    expect(got.value.kind === "lesson" && got.value.cards[0]!.text).toBe(
      `### Key point 1\n\nCard 1 begins.\n${sentenceOf(1)}`,
    );
  });
  it("is made once by the lesson call, and a second refusal is final", async () => {
    const port = fakePort({}, { now: 1 });
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    const asked: number[] = [];
    let replies = [
      withFirst(`Card 1 begins. ${sentenceOf(1)}`),
      withFirst(`### Key point 1\n\nCard 1 begins. ${sentenceOf(1)}`),
    ];
    port.models.script = (request) => {
      expect(request.task).toBe(LESSON_TASK);
      asked.push(request.messages.length);
      return [replies.shift() ?? withFirst(`Still none. ${sentenceOf(1)}`)];
    };
    const teaching = createTeaching(createModels(port.models, TASKS).asking);
    const got = await teaching.lesson(input, () => undefined).result;
    expect(asked).toEqual([1, 3]);
    expect(got.value.kind === "lesson" && got.value.cards[0]!.text).toBe(
      `### Key point 1\n\nCard 1 begins. ${sentenceOf(1)}`,
    );

    asked.length = 0;
    replies = [withFirst(`Card 1 begins. ${sentenceOf(1)}`)];
    await expect(teaching.lesson(input, () => undefined).result).rejects.toThrow(/without a heading/);
    expect(asked).toEqual([1, 3]);
  });
  it("is made when the learner changed the task's instructions too", async () => {
    const port = fakePort({}, { now: 1 });
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    const asked: number[] = [];
    const replies = [
      withFirst(`Card 1 begins. ${sentenceOf(1)}`),
      withFirst(`### Key point 1\n\nCard 1 begins. ${sentenceOf(1)}`),
    ];
    port.models.script = (request) => {
      asked.push(request.messages.length);
      return [replies.shift() ?? withFirst(`Still none. ${sentenceOf(1)}`)];
    };
    const models = createModels(port.models, TASKS);
    await models.settings.setTaskInstructions(LESSON_TASK, "Write lessons for a curious ten-year-old.");
    const got = await createTeaching(models.asking).lesson(input, () => undefined).result;
    expect(asked).toEqual([1, 3]);
    expect(got.value.kind === "lesson" && got.value.cards[0]!.text).toBe(
      `### Key point 1\n\nCard 1 begins. ${sentenceOf(1)}`,
    );
  });
  it(
    "streams the first reply only: a second, which re-sets the same lesson out, is stood for by the first, marked " +
      "done",
    async () => {
      const port = fakePort({}, { now: 1 });
      await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
      const first = withFirst(`Card 1 begins. ${sentenceOf(1)}`);
      const replies = [
        [first.slice(0, 200), first.slice(200)],
        [withFirst(`### Key point 1\n\nCard 1 begins. ${sentenceOf(1)}`)],
      ];
      port.models.script = () => replies.shift() ?? [];
      const seen: { cards: number; done: boolean; opener: string }[] = [];
      await createTeaching(createModels(port.models, TASKS).asking).lesson(
        input,
        (p) => void seen.push({ cards: p.cards.length, done: p.done, opener: p.opener }),
      ).result;
      const last = seen.at(-1)!;
      expect(last.done).toBe(true);
      expect(last.cards).toBe(JSON.parse(first).cards.length);
      expect(seen.filter((p) => p.done)).toHaveLength(1);
    },
  );
});

describe("who wrote it", () => {
  it(
    "is the model that answered the call, even if the learner moves the task to another model while the call is " +
      "being set up",
    async () => {
      const port = fakePort({}, { now: 1 });
      await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
      port.models.script = () => [lessonReply()];
      // The learner moves the task to a model of its own just after the first read of the tiers.
      const models = createModels(port.models, TASKS);
      const underlying = port.models.tiers.bind(port.models);
      let first = true;
      port.models.tiers = async () => {
        const taken = await underlying();
        if (first) {
          first = false;
          await models.settings.setTaskModel(LESSON_TASK, { provider: "codex", model: "gpt" });
        }
        return taken;
      };
      const got = await createTeaching(models.asking).lesson(input, () => undefined).result;
      const answered = port.models.requests.at(-1)!.model;
      expect(got.by.model).toBe(answered.model);
    },
  );
});

describe("how many checks a card and a key point get", () => {
  type Card = { text: string; points: string[]; check?: Record<string, unknown>; checks?: Record<string, unknown>[] };
  const parts = () =>
    JSON.parse(lessonReply()) as {
      cards: Card[];
      points: Record<string, { mustHaves: string[]; wrongs: { text: string; why: string }[] }>;
    };
  const read = (cards: Card[], points?: unknown) => {
    const got = readLesson(lessonReply({ cards, ...(points !== undefined ? { points } : {}) }), input);
    return got instanceof Refusal
      ? got.why
      : (got as unknown as { checks: { card: number; form: string; shape?: string }[] }).checks;
  };

  it("still takes today's lesson: one choose check on every card", () => {
    expect(read(parts().cards)).toMatchObject([{ card: 0 }, { card: 1 }, { card: 2 }]);
  });
  it("takes a card with no check when its key point is checked elsewhere, and a card with two", () => {
    const { cards } = parts();
    // Card 1 (on P1 and P2) checks both; card 0 only sets the scene; card 2 has two checks.
    cards[1]!.points = ["P1", "P2"];
    delete cards[0]!.check;
    cards[2]!.checks = [cards[2]!.check!, { ...cards[2]!.check!, prompt: "Which other is true of key point 3?" }];
    delete cards[2]!.check;
    expect(read(cards)).toMatchObject([{ card: 1 }, { card: 2 }, { card: 2 }]);
  });
  it("refuses a lesson in which a key point has no check", () => {
    const { cards } = parts();
    delete cards[2]!.check;
    expect(read(cards)).toMatch(/none of its checks asks about/);
  });
  it("trims the checks beyond a key point's weight, the later ones, rather than refusing", () => {
    const { cards, points } = parts();
    // P1: one must-have and two wrong answers is weight 3, one check; the card's second check goes.
    points["P1"]!.mustHaves = ["only"];
    cards[0]!.checks = [cards[0]!.check!, { ...cards[0]!.check!, prompt: "A second one?" }];
    delete cards[0]!.check;
    const got = read(cards, points);
    expect(got).toHaveLength(3);
    expect(got).toMatchObject([{ card: 0 }, { card: 1 }, { card: 2 }]);
    // The same two checks stay on a key point of weight 4 (two must-haves, two wrong answers).
    const heavy = parts();
    heavy.cards[0]!.checks = [heavy.cards[0]!.check!, { ...heavy.cards[0]!.check!, prompt: "A second one?" }];
    delete heavy.cards[0]!.check;
    expect(read(heavy.cards)).toHaveLength(4);
  });
  it("keeps a shared check that is another key point's only one, even when its first point is at its cap", () => {
    const { cards, points } = parts();
    // P1 is light (one check). Card 1 teaches P1 and P2 together; its one check counts for both.
    points["P1"]!.mustHaves = ["only"];
    cards[1]!.points = ["P1", "P2"];
    expect(read(cards, points)).toMatchObject([{ card: 0 }, { card: 1 }, { card: 2 }]);
  });
  it("takes a fill, or a sort, as a card's check, each taught by a sentence of its card", () => {
    const { cards } = parts();
    cards[0]!.check = {
      form: "fill",
      asks: "recall",
      prompt: "Which pigment absorbs red and blue light best? [[1]]",
      gaps: [{ accepted: ["chlorophyll"] }],
      taughtBy: sentenceOf(1),
    };
    cards[1]!.check = {
      form: "tap",
      shape: "sort",
      asks: "classify",
      prompt: "Sort these.",
      groups: ["Fast", "Slow"],
      items: [
        { text: "a", group: "Fast" },
        { text: "b", group: "Slow" },
        { text: "c", group: "Fast" },
      ],
      taughtBy: sentenceOf(2),
    };
    expect(read(cards)).toMatchObject([
      { card: 0, form: "fill" },
      { card: 1, form: "tap", shape: "sort" },
      { card: 2, form: "tap", shape: "choose" },
    ]);
    cards[0]!.check!["taughtBy"] = sentenceOf(2);
    expect(read(cards)).toMatch(/does not say/);
    expect(read(cards)).not.toMatch(/tap check/);
  });
});

describe("a lesson's targets", () => {
  type Points = Record<string, { mustHaves: string[]; wrongs: { text: string; why: string }[]; targets?: unknown }>;
  /** This file's lesson's key points, with no targets written. */
  const points = (): Points => {
    const all: Points = JSON.parse(lessonReply()).points;
    for (const p of Object.values(all)) delete p.targets;
    return all;
  };
  const target = (over: Record<string, unknown> = {}) => ({
    kind: "mechanism",
    claim: "Why it holds.",
    shows: [1],
    taughtBy: sentenceOf(1),
    ...over,
  });
  const targetsOf = (written: Points, kind: LessonInput["idea"]["kind"] = "concept") => {
    const opener = { fact: "hook", concept: "problem", procedure: "worked", viewpoint: "take" }[kind];
    const reply = lessonReply({ points: written, opener: { kind: opener, text: "It opens." } });
    const got = readLesson(reply, { ...input, idea: { ...input.idea, kind } });
    if (got instanceof Refusal || got.kind !== "lesson") throw new Error("not a lesson");
    return got.criteria.map((c) => c.targets);
  };

  it("are read in order, with the must-haves they show, the wrong answer they guard and their card", () => {
    const written = points();
    written["P1"]!.targets = [
      target({ kind: "term", claim: "What it is.", shows: [1, 2] }),
      target({ claim: "Why it holds.", shows: ["2"], guards: "P1.W2" }),
    ];
    expect(targetsOf(written)[0]).toEqual([
      { kind: "term", claim: "What it is.", shows: [0, 1], taughtBy: { card: 0, sentence: sentenceOf(1) } },
      {
        kind: "mechanism",
        claim: "Why it holds.",
        shows: [1],
        guards: 1,
        taughtBy: { card: 0, sentence: sentenceOf(1) },
      },
    ]);
  });

  it("cuts one the lesson did not teach, one that tests nothing, and one that repeats another", () => {
    const written = points();
    written["P1"]!.targets = [
      target({ claim: "First." }),
      target({ claim: "Untaught.", taughtBy: "A sentence the lesson never says." }),
      target({ claim: "Padded.", shows: [], guards: "W9" }),
      target({ claim: "Same test, other words." }),
      target({ kind: "distinction", claim: "first", shows: [2] }),
      target({ kind: "distinction", claim: "Kept: guards a wrong answer.", shows: [], guards: "W1" }),
    ];
    expect(targetsOf(written)[0]!.map((t) => t.claim)).toEqual(["First.", "Kept: guards a wrong answer."]);
  });

  it("keeps at most five a key point and twelve an idea, cutting from the key point with the most", () => {
    const written = points();
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        target({
          claim: `T${i}.`,
          shows: [(i % 2) + 1],
          guards: `W${(i % 2) + 1}`,
          kind: ["term", "distinction", "mechanism", "procedure", "tradeoff", "code", "term"][i],
        }),
      );
    written["P1"]!.targets = many(7);
    written["P2"]!.targets = many(5).map((t) => ({ ...t, taughtBy: sentenceOf(2) }));
    written["P3"]!.targets = many(5).map((t) => ({ ...t, taughtBy: sentenceOf(3) }));
    const counts = targetsOf(written).map((t) => t.length);
    expect(counts).toEqual([4, 4, 4]);
    expect(targetsOf(written)[0]!.map((t) => t.claim)).toEqual(["T0.", "T1.", "T2.", "T3."]);
  });

  it("gives a key point with none one target of its idea's usual kind, showing every must-have", () => {
    const [first] = targetsOf(points(), "fact");
    expect(first).toEqual([
      { kind: "term", claim: "Key point 1", shows: [0, 1], taughtBy: { card: 0, sentence: "Card 1 begins." } },
    ]);
    expect(targetsOf(points(), "procedure")[1]![0]!.kind).toBe("procedure");
  });

  it("adds a must-have no target shows to the first, and takes an unknown kind as the idea's usual one", () => {
    const written = points();
    written["P1"]!.targets = [target({ kind: "riddle", shows: [2] })];
    expect(targetsOf(written, "viewpoint")[0]).toMatchObject([{ kind: "tradeoff", shows: [0, 1] }]);
  });

  it("leave each key point one to five, the idea at most twelve, every must-have shown, whatever is written", () => {
    const written = fc.record({
      kind: fc.oneof(fc.constantFrom("term", "mechanism", "code"), fc.string()),
      claim: fc.oneof(fc.constantFrom("A.", "B.", "C."), fc.string()),
      shows: fc.array(fc.oneof(fc.integer({ min: -1, max: 4 }), fc.string())),
      guards: fc.option(fc.constantFrom("W1", "W2", "P1.W2", "W7", "x")),
      taughtBy: fc.constantFrom(sentenceOf(1), sentenceOf(2), sentenceOf(3), "Not in the lesson."),
    });
    fc.assert(
      fc.property(fc.array(fc.array(written, { maxLength: 9 }), { minLength: 3, maxLength: 3 }), (lists) => {
        const all = points();
        lists.forEach((list, n) => (all[`P${n + 1}`]!.targets = list));
        const got = targetsOf(all);
        expect(got.every((t) => t.length >= 1 && t.length <= 5)).toBe(true);
        expect(got.flat().length).toBeLessThanOrEqual(12);
        for (const t of got) expect(new Set(t.flatMap((x) => x.shows))).toEqual(new Set([0, 1]));
      }),
      { numRuns: 200 },
    );
  });
});
