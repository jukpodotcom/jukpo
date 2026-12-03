/**
 * A lesson's cards with none or two checks, a hook atop the first card, and the wrap-up: Explain it graded by the
 * model, then only what it missed.
 */
import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { DEFAULT_RULES } from "../learning/rules";
import { openRecord } from "../record/record";
import type { EventId, KeyPointId } from "../ids";
import type { Mark } from "../types";
import type { Ask, Step } from "./session";
import { createStudy } from "./study";
import { recallPoints } from "./wrap-up";
import { settle } from "../../../tests/support/settle";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;

/** What the fake grader does with an answer sent: grade it with these marks, or not at all (no model). */
type Grading = Record<string, Mark | "untested"> | null;

async function world(grading: () => Grading) {
  const port = fakePort({}, { now: 1_000 * DAY });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const area = await space.outline.addArea({ title: "A" });
  const idea = await space.outline.addIdea(area, { title: "Ring", kind: "fact" });
  const k1 = await space.outline.addKeyPoint(idea, "Only nearby keys move");
  const k2 = await space.outline.addKeyPoint(idea, "Virtual nodes even the load");
  const tap = (kp: KeyPointId, n: number, card?: number) => ({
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
  const typed = (kp: KeyPointId, n: number) => ({
    keyPoints: [kp],
    asks: "predict" as const,
    form: "typed" as const,
    taughtBy: { sentence: "t" },
    prompt: `t${n}`,
    reference: "r",
  });
  const whole = {
    keyPoints: [k1, k2],
    asks: "predict" as const,
    form: "typed" as const,
    taughtBy: { sentence: "t" },
    prompt: "Bank's own prompt",
    reference: "A good answer.",
  };
  await space.teaching.setTeaching(idea, {
    lesson: {
      opener: { kind: "hook", text: "Why it matters." },
      cards: [
        { text: "c1", keyPoints: [k1] },
        { text: "c2", keyPoints: [k2] },
      ],
      by: MODEL,
    },
    criteria: [
      {
        keyPoint: k1,
        mustHaves: ["m1"],
        wrongs: [],
        targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
      },
      {
        keyPoint: k2,
        mustHaves: ["m2"],
        wrongs: [],
        targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
      },
    ],
    checklist: [],
    // Card 1 has two checks, card 2 none.
    questions: [
      {
        questions: [tap(k1, 1, 0), tap(k1, 2, 0), whole, typed(k1, 3), tap(k1, 4), typed(k2, 5), tap(k2, 6)],
        by: MODEL,
      },
    ],
  });
  const sent: { attempt: EventId; guess: string | undefined }[] = [];
  const reported: { prompt: string | null; what: string; on: string }[] = [];
  const lessons = {
    lessonState: () => null,
    ensure: async () => undefined,
    answerReport: (_s: string, _i: string, r: { what: string; on: string; question?: { prompt: string } }) => {
      reported.push({ prompt: r.question?.prompt ?? null, what: r.what, on: r.on });
      return "replace";
    },
    maintain: async () => undefined,
    prepare: async () => undefined,
    focus: () => undefined,
    subscribe: () => () => undefined,
  };
  const deps = {
    record: () => record,
    rules: () => DEFAULT_RULES,
    now: () => port.time.now,
    random: port.random,
    device: port.device,
    lessons,
    splits: { propose: async () => undefined, busy: () => false },
    grading: {
      answered: async (_s: string, attempt: EventId, extra?: { guess?: string }) => {
        sent.push({ attempt, guess: extra?.guess });
        const marks = grading();
        if (!marks) return false;
        await space.evidence.addGrade(attempt, {
          by: { kind: "model", ...MODEL },
          summary: "Fair.",
          points: Object.fromEntries(
            Object.entries(marks).map(([k, mark]) => [k, { mark, quote: "the keys next to it move" }]),
          ),
        });
        return true;
      },
      flush: async () => undefined,
      subscribe: () => () => undefined,
    },
    reads: { show: () => null, hide: () => undefined, recent: () => null },
    noteStarted: () => undefined,
    changed: async () => undefined,
  };
  const study = createStudy(deps as never);
  const step = (): Step => study.state()!.step;
  const ask = (): Ask => (step() as { ask: Ask }).ask;
  const pick = async (text: "right" | "wrong") => {
    const layout = (ask() as unknown as { layout: { options: { id: never; text: string }[] } }).layout;
    await study.answer.tap([layout.options.find((o) => o.text === text)!.id], false);
  };
  /** Through the cards to Explain it, answering each check right. */
  const toExplain = async () => {
    await study.open(spaceId, idea);
    await study.lesson.continue();
    for (let i = 0; i < 6 && step().kind === "card"; i++) {
      const s = step() as Extract<Step, { kind: "card" }>;
      if (s.ask) await pick("right");
      await study.next();
    }
    expect(step().kind).toBe("explain");
  };
  return { study, step, ask, pick, settle, toExplain, space, spaceId, idea, k1, k2, sent, reported };
}

describe("a report or a dispute on a past question", () => {
  it(
    "acts on the question it is told about, not on the one asked now: the card's first check, reported while its " +
      "second is asked",
    async () => {
      const w = await world(() => null);
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      await w.pick("right");
      await w.study.next();
      const card = w.step() as Extract<Step, { kind: "card" }>;
      expect(card.answered.map((a) => a.question.prompt)).toEqual(["q1"]);
      await w.pick("right");
      const second = (w.step() as Extract<Step, { kind: "card" }>).ask!;
      expect(second.question.prompt).toBe("q2");
      await w.study.objections.report("error", "question", "This option is wrong.", {
        question: card.answered[0]!.question.id,
        ...(card.answered[0]!.attempt ? { attempt: card.answered[0]!.attempt } : {}),
      });
      expect(w.reported).toEqual([{ prompt: "q1", what: "error", on: "question" }]);
      const attempts = (await w.space.state()).areas[0]!.ideas[0]!.keyPoints.flatMap((k) => k.evidence);
      // The answer to q2 stands; the answer to q1 is the one set aside.
      expect(attempts.find((a) => a.id === second.attempt)?.cancelled).toBe(false);
      expect(attempts.find((a) => a.id === card.answered[0]!.attempt)?.cancelled).toBe(true);
    },
  );

  it("without it, it is the question on screen", async () => {
    const w = await world(() => null);
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    await w.pick("right");
    await w.study.objections.report("error", "question", "Wrong.");
    expect(w.reported).toEqual([{ prompt: "q1", what: "error", on: "question" }]);
  });

  it("a dispute is of the attempt it is told about", async () => {
    const w = await world(() => ({ [w.k1]: "notYet", [w.k2]: "notYet" }));
    await w.toExplain();
    await w.study.answer.typed("x", false);
    await w.settle();
    const attempt = w.ask().attempt!;
    await w.study.next();
    expect(w.step().kind).not.toBe("explain");
    await w.study.answer.dispute(w.k1, attempt);
    const state = (await w.space.state()).areas[0]!.ideas[0]!;
    expect(state.keyPoints.flatMap((k) => k.evidence).find((a) => a.id === attempt)?.disputed).toBe(true);
  });
});

describe("a disputed key point", () => {
  it("is said to be disputed by the answer's feedback, from the record: the one disputed, not the other", async () => {
    const w = await world(() => ({ [w.k1]: "notYet", [w.k2]: "gotIt" }));
    await w.toExplain();
    await w.study.answer.typed("x", false);
    await w.settle();
    expect(w.ask().typed!.map((p) => p.disputed)).toEqual([false, false]);
    await w.study.answer.dispute(w.k1);
    await w.settle();
    expect(w.ask().typed!.map((p) => [p.id, p.disputed])).toEqual([
      [w.k1, true],
      [w.k2, false],
    ]);
  });
});

describe("a lesson's cards", () => {
  it(
    "a hook tops the first card, which asks its two checks in order; Next waits for each, and a card with none is " +
      "passed at once",
    async () => {
      const w = await world(() => null);
      await w.study.open(w.spaceId, w.idea);
      await w.study.lesson.continue();
      // No opener step: the hook is the top of card 1.
      expect(w.step()).toMatchObject({
        kind: "card",
        index: 0,
        opener: { kind: "hook", text: "Why it matters." },
        more: 1,
        answered: [],
      });
      expect(w.ask().question.prompt).toBe("q1");
      // Not answered yet: Next does nothing.
      await w.study.next();
      expect(w.step()).toMatchObject({ kind: "card", index: 0 });
      await w.pick("right");
      await w.study.next();
      expect(w.step()).toMatchObject({ kind: "card", index: 0, more: 0 });
      expect(w.ask().question.prompt).toBe("q2");
      expect((w.step() as Extract<Step, { kind: "card" }>).answered.map((a) => a.question.prompt)).toEqual(["q1"]);
      await w.pick("wrong");
      await w.study.next();
      // Card 2 has no check: Next is live at once.
      expect(w.step()).toMatchObject({ kind: "card", index: 1, ask: null, opener: null });
      await w.study.next();
      expect(w.step().kind).toBe("explain");
    },
  );

  it("a card left with one of its two checks answered asks only the other when it is shown again", async () => {
    const w = await world(() => null);
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    await w.pick("right");
    await w.study.leave();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    expect(w.step()).toMatchObject({ kind: "card", index: 0, more: 0 });
    expect(w.ask().question.prompt).toBe("q2");
  });
});

describe("Explain it", () => {
  it(
    "asks the authored question whose prompt and reference cover every key point, and is answered the moment it is " +
      "sent",
    async () => {
      const w = await world(() => ({ [w.k1]: "gotIt", [w.k2]: "gotIt" }));
      await w.toExplain();
      expect(w.ask().question).toMatchObject({
        prompt: "Bank's own prompt",
        reference: "A good answer.",
        keyPoints: [w.k1, w.k2],
      });
      await w.study.answer.typed("Only the keys next to it move, and virtual nodes even the load.", false);
      // At once: answered, the learner's words kept beside a good answer, the grader at work.
      expect(w.ask()).toMatchObject({
        stage: "answered",
        sent: "Only the keys next to it move, and virtual nodes even the load.",
        reading: true,
      });
      await w.settle();
      expect(w.ask()).toMatchObject({ stage: "answered", pending: false, summary: "Fair." });
      expect(w.ask().typed!.map((p) => p.mark)).toEqual(["gotIt", "gotIt"]);
      // It is practice, and graded by the model alone: confirmed.
      const evidence = (await w.space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence.at(-1)!;
      expect(evidence).toMatchObject({ via: "lesson", counts: "practice", why: "inLesson" });
      expect(evidence.outcome).toMatchObject({ mark: "gotIt", confirmed: true });
    },
  );

  it("an explanation that covers every point ends the lesson: no question follows", async () => {
    const w = await world(() => ({ [w.k1]: "gotIt", [w.k2]: "mostly" }));
    await w.toExplain();
    await w.study.answer.typed("Only the keys next to it move, and virtual nodes even the load.", false);
    await w.settle();
    await w.study.next();
    expect(w.step()).toMatchObject({ kind: "end", level: expect.any(String) });
    await w.study.next();
    expect(w.step().kind).toBe("head");
  });

  it(
    "the end offers what the head offers besides its way on: Practise and Read it again in free study, neither in " +
      "a sitting",
    async () => {
      const free: Awaited<ReturnType<typeof world>> = await world(() => ({ [free.k1]: "gotIt", [free.k2]: "gotIt" }));
      await free.toExplain();
      await free.study.answer.typed("x", false);
      await free.settle();
      await free.study.next();
      for (let i = 0; i < 4 && free.step().kind === "recall"; i++) {
        await free.pick("right");
        await free.study.next();
      }
      expect(free.step()).toMatchObject({ kind: "end", practise: true, readAgain: true });
      // The head says the same, from the one decision: it offers Practice when the end does.
      await free.study.next();
      expect(free.study.state()!.head).toMatchObject({ practise: true, readLesson: true });
      await free.study.practice.start();
      expect(free.step().kind).toBe("practice");

      const visit: Awaited<ReturnType<typeof world>> = await world(() => ({
        [visit.k1]: "gotIt",
        [visit.k2]: "gotIt",
      }));
      await visit.study.sitting.lesson(visit.spaceId, visit.idea, "sit_1" as never);
      await visit.study.lesson.startCards();
      for (let i = 0; i < 6 && visit.step().kind === "card"; i++) {
        const s = visit.step() as Extract<Step, { kind: "card" }>;
        if (s.ask) await visit.pick("right");
        await visit.study.next();
      }
      await visit.study.answer.typed("x", false);
      await visit.settle();
      await visit.study.next();
      for (let i = 0; i < 4 && visit.step().kind === "recall"; i++) {
        await visit.pick("right");
        await visit.study.next();
      }
      expect(visit.step()).toMatchObject({ kind: "end", practise: false, readAgain: false });
    },
  );

  it(
    "Read it again from the end card opens the reading " + "with the head as it is now, so it offers Practice",
    async () => {
      const w: Awaited<ReturnType<typeof world>> = await world(() => ({ [w.k1]: "gotIt", [w.k2]: "gotIt" }));
      await w.toExplain();
      // The head as the idea was opened: the lesson not yet read, so no Practice.
      expect(w.study.state()!.head).toMatchObject({ action: "start", practise: false });
      await w.study.answer.typed("x", false);
      await w.settle();
      await w.study.next();
      for (let i = 0; i < 4 && w.step().kind === "recall"; i++) {
        await w.pick("right");
        await w.study.next();
      }
      expect(w.step()).toMatchObject({ kind: "end", readAgain: true });
      await w.study.lesson.read();
      expect(w.step().kind).toBe("reading");
      expect(w.study.state()!.head).toMatchObject({ practise: true, readLesson: true });
    },
  );

  it(
    "asks one quick question only on the points it missed or left out, a tap before a typed one, never a card's " +
      "check",
    async () => {
      const w = await world(() => ({ [w.k1]: "gotIt", [w.k2]: "untested" }));
      await w.toExplain();
      await w.study.answer.typed("Only the keys next to it move.", false);
      await w.settle();
      await w.study.next();
      expect(w.step()).toMatchObject({ kind: "recall", n: 1, of: 1 });
      expect(w.ask().question).toMatchObject({ keyPoints: [w.k2], form: "tap", prompt: "q6" });
      expect(w.ask().tag).toMatchObject({ counts: false, why: "inLesson" });
      await w.pick("right");
      await w.study.next();
      expect(w.step().kind).toBe("end");
    },
  );

  it("Next before the grade has come asks nothing more: the lesson ends, never waiting", async () => {
    let grade: Grading = null;
    const w = await world(() => grade);
    await w.toExplain();
    await w.study.answer.typed("Only the keys next to it move.", false);
    // Pressed at once, while the grader is still reading.
    await w.study.next();
    expect(w.step().kind).toBe("end");
    grade = { [w.k1]: "notYet" };
  });

  it("with no model to grade it, the learner marks it, and their marks say what is asked again", async () => {
    const w = await world(() => null);
    await w.toExplain();
    await w.study.answer.typed("Only the keys next to it move.", false);
    await w.settle();
    expect(w.ask().stage).toBe("marking");
    await w.study.answer.marked({
      by: { kind: "learner" },
      points: { [w.k1]: { mark: "gotIt" }, [w.k2]: { mark: "notYet" } },
    } as never);
    expect(w.ask()).toMatchObject({ stage: "answered", pending: true, reading: false });
    await w.study.next();
    expect(w.step()).toMatchObject({ kind: "recall" });
    expect(w.ask().question.keyPoints).toEqual([w.k2]);
  });
});

describe("recallPoints", () => {
  const p = (id: string, mark: Mark | null, model: Mark | "untested" | null, learner: Mark | null = null) => ({
    id: id as KeyPointId,
    mark,
    model: model === null ? null : { mark: model },
    learner,
  });
  it("is the points marked Partly or Not yet, or left out, in order; nothing while a mark is still to come", () => {
    expect(
      recallPoints([
        p("a", "gotIt", "gotIt"),
        p("b", "partly", "mostly"),
        p("c", null, "untested"),
        p("d", "notYet", "notYet"),
      ]),
    ).toEqual(["b", "c", "d"]);
    expect(recallPoints([p("a", "gotIt", "gotIt"), p("b", null, null)])).toEqual([]);
    expect(recallPoints([p("a", "partly", null, "partly"), p("b", "gotIt", null, "gotIt")])).toEqual(["a"]);
  });
});
