import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { DEFAULT_RULES } from "../learning/rules";
import { learningOf } from "../learning";
import { openRecord } from "../record/record";
import type { Ask } from "./session";
import { createStudy } from "./study";
import type { Lessons } from "./lessons";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;

/**
 * One idea with a kept lesson of three cards (each with its check) and a bank of taps; read `readDaysAgo` days ago if
 * given.
 */
async function world(readDaysAgo?: number) {
  const port = fakePort({}, { now: 1_000 * DAY });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const area = await space.outline.addArea({ title: "A" });
  const idea = await space.outline.addIdea(area, { title: "Ring", kind: "concept" });
  const kp = await space.outline.addKeyPoint(idea, "Only nearby keys move");
  const tap = (n: number, card?: number) => ({
    keyPoints: [kp],
    asks: "recall" as const,
    form: "tap" as const,
    shape: "choose" as const,
    taughtBy: { sentence: "t" },
    ...(card === undefined ? {} : { card }),
    prompt: `q${n}`,
    options: [{ text: "right" }, { text: "wrong" }],
    key: [0],
  });
  await space.teaching.setTeaching(idea, {
    lesson: {
      opener: { kind: "problem", text: "o" },
      cards: [
        { text: "### One\n\nc1", keyPoints: [kp] },
        { text: "c2", keyPoints: [kp] },
        { text: "c3", keyPoints: [kp] },
      ],
      by: MODEL,
    },
    criteria: [
      {
        keyPoint: kp,
        mustHaves: ["m"],
        wrongs: [],
        targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
      },
    ],
    checklist: [],
    questions: [{ questions: [tap(1, 0), tap(2, 1), tap(3, 2), tap(4), tap(5), tap(6)], by: MODEL }],
  });
  if (readDaysAgo !== undefined) {
    port.time.now = 1_000 * DAY - readDaysAgo * DAY;
    await space.outline.set(idea, { opened: true });
    const lesson = (await space.teaching.lesson(idea))!;
    for (const c of lesson.cards) await space.outline.set(idea, { progress: { lesson: lesson.id, card: c.card } });
    port.time.now = 1_000 * DAY;
  }
  const lessons = {
    lessonState: () => null,
    ensure: async () => undefined,
    answerReport: () => "rewrite",
    maintain: async () => undefined,
    prepare: async () => undefined,
    focus: () => undefined,
    subscribe: () => () => undefined,
  } as unknown as Lessons;
  const study = createStudy({
    record: () => record,
    rules: () => DEFAULT_RULES,
    now: () => port.time.now,
    random: port.random,
    device: port.device,
    lessons,
    splits: { propose: async () => undefined, busy: () => false },
    grading: { answered: async () => undefined, flush: async () => undefined, subscribe: () => () => undefined },
    reads: { show: () => null, hide: () => undefined, recent: () => null },
    noteStarted: () => undefined,
    changed: async () => undefined,
  } as never);
  const shown = (): Ask => {
    const s = study.state()!;
    return s.look?.kind === "question" ? (s.look.again ?? s.look.answered) : (s.step as unknown as { ask: Ask }).ask;
  };
  const pick = async (text: "right" | "wrong") => {
    const layout = (shown() as unknown as { layout: { options: { id: never; text: string }[] } }).layout;
    await study.answer.tap([layout.options.find((o) => o.text === text)!.id], false);
  };
  const evidence = async () => (await space.state()).areas[0]!.ideas[0]!.keyPoints.flatMap((k) => k.evidence);
  const level = async () => learningOf(await space.state(), DEFAULT_RULES, port.time.now).ideas.get(idea)!.level;
  return { space, spaceId, idea, study, pick, shown, evidence, level };
}

const dots = (plan: NonNullable<ReturnType<ReturnType<typeof createStudy>["state"]>>["plan"]) =>
  plan!.groups.flatMap((g) =>
    g.dots.map((d) => `${g.kind}:${d.n}:${d.state}${d.visitable ? "+" : ""}${d.shown ? "*" : ""}`),
  );

describe("the plan on the idea page", () => {
  it(
    "a lesson's card can be read again and the learner goes back where they were; how far the lesson was read is " +
      "unchanged",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      expect(w.study.state()!.plan).toBeNull();
      await w.study.lesson.continue();
      await w.study.lesson.startCards();
      for (let i = 0; i < 2; i++) {
        await w.pick("right");
        await w.study.next();
      }
      expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 2 });
      expect(dots(w.study.state()!.plan)).toEqual([
        "warmUp:1:done+",
        "lesson:1:done+",
        "lesson:2:done+",
        "lesson:3:here*",
        "wrapUp:1:ahead",
      ]);
      const progress = (await w.space.state()).areas[0]!.ideas[0]!.progress;

      w.study.look.at("card:0");
      expect(w.study.state()!.look).toMatchObject({ kind: "card", index: 0, of: 3, text: "### One\n\nc1" });
      expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 2 });
      expect(dots(w.study.state()!.plan)).toEqual([
        "warmUp:1:done+",
        "lesson:1:done*",
        "lesson:2:done+",
        "lesson:3:here+",
        "wrapUp:1:ahead",
      ]);
      // Nothing is answered on a card looked at, and nothing is written.
      expect(w.study.state()!.plan!.groups[1]!.dots[0]!.what).toEqual({ kind: "card", heading: "One" });
      w.study.look.move(-1);
      expect(w.study.state()!.look).toMatchObject({ kind: "opener", opener: { text: "o" } });
      w.study.look.move(1);
      w.study.look.move(1);
      w.study.look.move(1);
      expect(w.study.state()!.look).toBeNull();
      w.study.look.at("card:1");
      w.study.look.back();
      expect(w.study.state()!.look).toBeNull();
      expect((await w.space.state()).areas[0]!.ideas[0]!.progress).toEqual(progress);
      // A step ahead with nothing to show cannot be visited.
      w.study.look.at("wrap");
      expect(w.study.state()!.look).toBeNull();
    },
  );

  it(
    "an answered question is shown back; Try again is practice, a re-ask: the level, the round and the first " +
      "answer are untouched",
    async () => {
      const w = await world(2);
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      await w.pick("right");
      const first = w.shown();
      expect(first.counted).toMatchObject({ counts: true });
      await w.study.next();
      const second = w.shown();
      expect(dots(w.study.state()!.plan)).toEqual(["questions:1:done+", "questions:2:here*"]);
      expect(w.study.state()!.plan!.groups[0]!.more).toBe(true);
      const before = await w.evidence();
      const level = await w.level();

      w.study.look.at(`q:${first.question.id}`);
      expect(dots(w.study.state()!.plan)).toEqual(["questions:1:done*", "questions:2:here+"]);
      expect(w.study.state()!.look).toMatchObject({
        kind: "question",
        n: 1,
        again: null,
        answered: { stage: "answered", attempt: first.attempt },
      });
      await w.study.look.again();
      expect(w.shown()).toMatchObject({
        stage: "asking",
        question: { id: first.question.id },
        tag: { counts: false, why: "reAsk" },
      });
      await w.pick("wrong");
      expect(w.shown()).toMatchObject({ stage: "answered", counted: { counts: false, why: "reAsk" } });

      const after = await w.evidence();
      expect(after).toHaveLength(before.length + 1);
      expect(after.slice(0, before.length)).toEqual(before);
      expect(after.at(-1)).toMatchObject({
        question: first.question.id,
        counts: "practice",
        why: "reAsk",
        via: "free",
      });
      expect(await w.level()).toBe(level);
      // The question underneath is as it was left.
      expect((w.study.state()!.step as unknown as { ask: Ask }).ask).toBe(second);

      w.study.look.back();
      expect(w.shown()).toBe(second);
      // The miss asked again is not one of the round's: one more miss is not two in a row.
      await w.pick("wrong");
      await w.study.next();
      expect(w.study.state()!.step.kind).toBe("practice");
    },
  );

  it("back at the head the walk is over: no plan and nothing looked at", async () => {
    const w = await world(2);
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    await w.pick("right");
    await w.study.next();
    w.study.look.at(w.study.state()!.plan!.groups[0]!.dots[0]!.key);
    expect(w.study.state()!.look).not.toBeNull();
    await w.study.toHead();
    expect(w.study.state()!.plan).toBeNull();
    expect(w.study.state()!.look).toBeNull();
  });
});
