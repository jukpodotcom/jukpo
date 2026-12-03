/**
 * A practice round's misses in a row, and what lands late: a grade after Next, a reason's reading, an answer left
 * unmarked.
 */
import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { DEFAULT_RULES } from "../learning/rules";
import { openRecord } from "../record/record";
import type { EventId } from "../ids";
import type { Mark } from "../types";
import type { Ask, Step } from "./session";
import { createStudy } from "./study";
import { settle } from "../../../tests/support/settle";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;

/**
 * One begun idea whose bank is typed questions (and, for `taps`, a choice that asks for a reason); the real record and
 * study. The grader is held: `release(mark)` lets every held reading land (as `mark`, or, with `null`, as no model
 * could read it).
 */
async function world(options: { reasoned?: boolean } = {}) {
  const port = fakePort({}, { now: 1_000 * DAY });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const area = await space.outline.addArea({ title: "A" });
  const idea = await space.outline.addIdea(area, { title: "Ring", kind: "fact" });
  const kp = await space.outline.addKeyPoint(idea, "Only nearby keys move");
  const typed = (n: number) => ({
    keyPoints: [kp],
    asks: (["classify", "predict", "explain"] as const)[n % 3]!,
    form: "typed" as const,
    taughtBy: { sentence: "t" },
    prompt: `t${n}`,
    reference: "r",
  });
  const choice = (n: number) => ({
    keyPoints: [kp],
    asks: "recall" as const,
    form: "tap" as const,
    shape: "choose" as const,
    taughtBy: { sentence: "t" },
    prompt: `c${n}`,
    options: [{ text: "right" }, { text: "wrong" }],
    key: [0],
    reason: "Why?",
  });
  await space.teaching.setTeaching(idea, {
    lesson: { opener: { kind: "hook", text: "Why it matters." }, cards: [{ text: "c1", keyPoints: [kp] }], by: MODEL },
    criteria: [
      {
        keyPoint: kp,
        mustHaves: ["m"],
        wrongs: [],
        targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
      },
    ],
    checklist: [],
    questions: [
      {
        questions: [
          ...(options.reasoned ? [choice(1), choice(2), choice(3)] : [typed(1), typed(2), typed(3), typed(4)]),
          { ...typed(9), asks: "transfer" as const },
        ],
        by: MODEL,
      },
    ],
  });
  port.time.now = 1_000 * DAY - 2 * DAY;
  await space.outline.set(idea, { opened: true });
  const lesson = (await space.teaching.lesson(idea))!;
  for (const c of lesson.cards) await space.outline.set(idea, { progress: { lesson: lesson.id, card: c.card } });
  port.time.now = 1_000 * DAY;

  let held: { attempt: EventId; settle(graded: boolean): void }[] = [];
  let holding = true;
  const sent: EventId[] = [];
  /** Upkeep asked for, each as whether the learner asked for it. */
  const maintained: boolean[] = [];
  const lessons = {
    lessonState: () => null,
    ensure: async () => undefined,
    answerReport: () => "replace",
    maintain: async (_s: string, _i: string, demand?: string) => void maintained.push(demand === "asked"),
    prepare: async () => undefined,
    focus: () => undefined,
    subscribe: () => () => undefined,
  };
  const grading = {
    answered: (_s: string, attempt: EventId): Promise<boolean> => {
      sent.push(attempt);
      if (!holding) return Promise.resolve(false);
      return new Promise<boolean>((settle) => held.push({ attempt, settle }));
    },
    flush: async () => undefined,
    subscribe: () => () => undefined,
  };
  const study = createStudy({
    record: () => record,
    rules: () => DEFAULT_RULES,
    now: () => port.time.now,
    random: port.random,
    device: port.device,
    lessons,
    splits: { propose: async () => undefined, busy: () => false },
    grading,
    reads: { show: () => null, hide: () => undefined, recent: () => null },
    noteStarted: () => undefined,
    changed: async () => undefined,
  } as never);
  const step = (): Step => study.state()!.step;
  const ask = (): Ask => (step() as { ask: Ask }).ask;
  const evidence = async () => (await space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
  /** The held readings land: as the model's `mark`, or (`null`) with no model able to read them. */
  const release = async (mark: Mark | null) => {
    const now = held;
    held = [];
    for (const h of now) {
      if (mark)
        await space.evidence.addGrade(h.attempt, {
          by: { kind: "model", ...MODEL },
          summary: "Read.",
          points: { [kp]: { mark, quote: "keys" } },
        });
      h.settle(mark !== null);
    }
    await settle();
  };
  const pick = async (text: "right" | "wrong", reason?: string) => {
    const layout = (ask() as unknown as { layout: { options: { id: never; text: string }[] } }).layout;
    await study.answer.tap([layout.options.find((o) => o.text === text)!.id], false, reason);
  };
  return {
    study,
    step,
    ask,
    evidence,
    release,
    pick,
    space,
    spaceId,
    idea,
    kp,
    sent,
    maintained,
    stopHolding: () => {
      holding = false;
    },
    record,
    port,
  };
}

describe("a practice round's misses in a row", () => {
  it("count two typed answers graded while they were on screen", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    await w.study.answer.typed("no idea", false);
    await w.release("notYet");
    await w.study.next();
    await w.study.answer.typed("still no idea", false);
    await w.release("notYet");
    await w.study.next();
    expect(w.step().kind).toBe("offer");
  });

  it("count them when the grades land after Next, as the learner who does not wait does", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    await w.study.answer.typed("no idea", false);
    await w.study.next();
    await w.study.answer.typed("still no idea", false);
    await w.study.next();
    expect(w.step().kind).toBe("practice");
    await w.release("notYet");
    expect((await w.evidence()).map((a) => a.outcome?.mark)).toEqual(["notYet", "notYet"]);
    await w.study.next();
    expect(w.step().kind).toBe("offer");
  });

  it("count a Partly correct answer as a miss: only Right and Mostly correct are right", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    await w.study.answer.typed("some of it", false);
    await w.study.next();
    await w.study.answer.typed("some more of it", false);
    await w.study.next();
    await w.release("partly");
    await w.study.next();
    expect(w.step().kind).toBe("offer");
  });

  it(
    "are not counted by a grade that lands after the " + "learner has left the idea for another session of it",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      await w.study.answer.typed("no idea", false);
      await w.study.answer.typed("ignored", false);
      await w.study.leave();
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      await w.release("notYet");
      await w.study.next();
      expect(w.step().kind).toBe("practice");
    },
  );
});

describe("a choice that asks for a reason", () => {
  it(
    "counts toward the misses in a row as the grader's " + "reading of the reason settles it, not as the pick alone",
    async () => {
      const w = await world({ reasoned: true });
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      // Two right picks with reasons that do not hold: the grader reads each lower.
      await w.pick("right", "because");
      await w.study.next();
      await w.pick("right", "just because");
      await w.study.next();
      await w.release("notYet");
      expect((await w.evidence()).map((a) => a.outcome?.mark)).toEqual(["notYet", "notYet"]);
      await w.study.next();
      expect(w.step().kind).toBe("offer");
    },
  );

  it("with no model to read the reason, the pick stands: a wrong pick is still a miss", async () => {
    const w = await world({ reasoned: true });
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    await w.pick("wrong", "because");
    await w.study.next();
    await w.pick("wrong", "just because");
    await w.release(null);
    await w.study.next();
    expect(w.step().kind).toBe("offer");
  });
});

describe("an answer left unmarked", () => {
  it(
    "is offered for marking again when the learner comes back to practise the idea, so it is never stranded " +
      "ungraded",
    async () => {
      const w = await world();
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      const sent = (ask: Ask) => ask.sent;
      await w.study.answer.typed("Only the keys next to it move", false);
      const first = w.ask().question.id;
      // The learner leaves before the grader gives up: no model could read it, and the question is no longer on screen.
      await w.study.leave();
      await w.release(null);
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      expect(w.ask()).toMatchObject({ stage: "marking", sent: "Only the keys next to it move" });
      expect(w.ask().question.id).toBe(first);
      expect(sent(w.ask())).toBe("Only the keys next to it move");
      await w.study.answer.marked({ by: { kind: "learner" }, points: { [w.kp]: { mark: "gotIt" } } } as never);
      expect(w.ask().stage).toBe("answered");
      expect((await w.evidence()).map((a) => a.grades.map((g) => g.by.kind))).toEqual([["learner"]]);
      // Marked, it is not offered again: the next press is a new question.
      await w.study.next();
      expect(w.ask()).toMatchObject({ stage: "asking" });
      expect(w.ask().question.id).not.toBe(first);
    },
  );

  it("is not offered while a model's reading is in, or once it is marked", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    await w.study.answer.typed("Only the keys next to it move", false);
    const first = w.ask().question.id;
    await w.study.leave();
    await w.release("gotIt");
    await w.study.open(w.spaceId, w.idea);
    await w.study.practice.start();
    expect(w.ask()).toMatchObject({ stage: "asking" });
    expect(w.ask().question.id).not.toBe(first);
  });
});

describe("Practise this", () => {
  it(
    "pressed twice before the first has finished is one " +
      "press: the first question is the one shown, not the second",
    async () => {
      const once = await world();
      await once.study.open(once.spaceId, once.idea);
      await once.study.practice.start();
      const first = once.ask().question.prompt;

      const twice = await world();
      await twice.study.open(twice.spaceId, twice.idea);
      await Promise.all([twice.study.practice.start(), twice.study.practice.start()]);
      expect(twice.ask().question.prompt).toBe(first);
    },
  );
});

describe("a round with no question to ask", () => {
  it(
    "asks upkeep for more when the bank is short of one, " + "rather than leaving the learner with nothing written",
    async () => {
      const w = await world();
      const bank = (await w.space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank;
      for (const q of bank.filter((b) => b.asks !== "transfer"))
        await w.space.teaching.retireQuestion(q.id, "reported");
      await w.study.open(w.spaceId, w.idea);
      await w.study.practice.start();
      await settle();
      expect(w.step()).toMatchObject({ kind: "practice", ask: null });
      expect(w.maintained).toContain(true);
    },
  );
});
