import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { DEFAULT_RULES } from "../learning/rules";
import { openRecord } from "../record/record";
import { createSittings } from "./sittings";
import { createStudy } from "./study";
import type { Lessons } from "./lessons";

const DAY = 86_400_000;
const NOW = 1_000 * DAY;
const MODEL = { provider: "openai", model: "m" } as const;

/** A Space of `n` ideas, each read three days ago (so ready), with a bank of taps; the real record, study and sittings. */
async function world(n: number, options: { ensureOverview?: (space: string) => Promise<void>; gate?: Promise<void>; unread?: boolean } = {}) {
  const port = fakePort({}, { now: NOW });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const area = await space.addArea({ title: "A" });
  for (let i = 0; i < n; i++) {
    const idea = await space.addIdea(area, { title: `Idea ${i}`, kind: "concept" });
    const kp = await space.addKeyPoint(idea, `Point ${i}`);
    await space.setTeaching(idea, {
      lesson: { opener: { kind: "problem", text: "o" }, cards: [{ text: "c1", keyPoints: [kp] }, { text: "c2", keyPoints: [kp] }], by: MODEL },
      criteria: [{ keyPoint: kp, mustHaves: ["m"], wrongs: [] }], checklist: [],
      questions: [0, 1, 2, 3, 4, 5].map((q) => ({ keyPoints: [kp], type: (["recall", "apply", "tellApart"] as const)[q % 3]!, form: "tap" as const, shape: "choose" as const, taughtBy: { sentence: "t" }, prompt: `I${i} q${q}`, options: [{ text: "right" }, { text: "wrong" }], key: [0] })),
      questionsBy: MODEL,
    });
    if (!options.unread) {
      port.time.now = NOW - 3 * DAY;
      await space.set(idea, { opened: true });
      const lesson = (await space.lesson(idea))!;
      await space.set(idea, { progress: { lesson: lesson.file, card: lesson.cards[0]!.card } });
      port.time.now = NOW;
    }
  }
  const lessons = { lessonState: () => null, ensure: async () => undefined, regenerate: async () => undefined, prepare: async () => undefined, focus: () => undefined, subscribe: () => () => undefined } as unknown as Lessons;
  const closed: string[] = [];
  const overviews: string[] = [];
  const study = createStudy({
    record: () => record, rules: () => DEFAULT_RULES, now: () => port.time.now, random: port.random, device: port.device, lessons, splits: { propose: async () => undefined, busy: () => false },
    grading: { answered: async () => undefined, leftIdea: async () => { closed.push("left"); }, subscribe: () => () => undefined },
    reads: { show: () => "none", hide: () => undefined, recent: () => null } as never, noteStarted: () => undefined, changed: async () => undefined,
  });
  // A study whose question is slow to open, for a Stop that lands while a step is loading.
  const slowStudy = options.gate ? { ...study, sit: async (...a: Parameters<typeof study.sit>) => { await options.gate; return study.sit(...a); } } : study;
  const sittings = createSittings({
    record: () => record, rules: () => DEFAULT_RULES, now: () => port.time.now, utcOffset: () => 0, random: port.random, device: port.device, study: slowStudy,
    ensureOverview: async (s) => { overviews.push(s); await options.ensureOverview?.(s); },
    grading: { sittingClosed: async () => { closed.push("closed"); }, subscribe: () => () => undefined },
  });
  const right = async () => {
    const ask = (study.state()!.step as unknown as { ask: { layout: { options: { id: never; text: string }[] } } }).ask;
    await study.answerTap([ask.layout.options.find((o) => o.text === "right")!.id], false);
  };
  const wrong = async () => {
    const ask = (study.state()!.step as unknown as { ask: { layout: { options: { id: never; text: string }[] } } }).ask;
    await study.answerTap([ask.layout.options.find((o) => o.text === "wrong")!.id], false);
  };
  return { port, space, spaceId, study, sittings, right, wrong, closed, overviews };
}

describe("a sitting", () => {
  it("every ready revisit is a cold answer carrying the sitting's id, then everything due today, then Finish gives the close that leads with what stuck", async () => {
    const w = await world(4);
    expect(await w.sittings.begin({ revisitsOnly: true })).toBe(true);
    for (let i = 0; i < 4; i++) {
      expect(w.sittings.state()!.step.kind).toBe("question");
      await w.right();
      await w.sittings.next();
    }
    expect(w.sittings.state()!.step).toMatchObject({ kind: "everything", more: { newIdea: true, practice: true } });
    expect(w.closed).toEqual([]);
    await w.sittings.stop();
    const end = w.sittings.state()!.step;
    expect(end).toMatchObject({ kind: "close", close: { stuck: "You still had 4 of 4 points.", answered: 4 } });
    const attempts = (await w.space.state()).areas[0]!.ideas.flatMap((i) => i.keyPoints.flatMap((k) => k.evidence));
    expect(attempts).toHaveLength(4);
    expect(attempts.every((a) => a.via === "sitting" && a.sitting !== null && a.counts === "cold")).toBe(true);
    expect(new Set(attempts.map((a) => a.sitting)).size).toBe(1);
    // Moving between ideas did not hand anything to the grader; the close did.
    expect(w.closed).toEqual(["closed"]);
  });

  it("stop halfway: the close says so, and the next Start goes on with what is left", async () => {
    const w = await world(3);
    await w.sittings.begin({});
    await w.right();
    await w.sittings.next();
    await w.sittings.stop();
    expect(w.sittings.state()!.step).toMatchObject({ kind: "close", close: { answered: 1 } });
    await w.sittings.leave();
    expect(w.sittings.state()).toBeNull();
    await w.sittings.begin({});
    const items: string[] = [];
    while (w.sittings.state()!.step.kind === "question") {
      items.push("q");
      await w.right();
      await w.sittings.next();
    }
    expect(items).toHaveLength(2);
  });

  it("the Space's big picture is asked for at its first Start only when the device has not shown it", async () => {
    const w = await world(1);
    await w.sittings.begin({});
    expect(w.overviews).toHaveLength(1);
  });

  it("with nothing to do, Start says no and starts nothing", async () => {
    const w = await world(0);
    expect(await w.sittings.begin({})).toBe(false);
    expect(w.sittings.state()).toBeNull();
  });
});

describe("the big picture", () => {
  it("never holds Start up: it is asked for in the background and the sitting begins at once", async () => {
    const w = await world(1, { ensureOverview: () => new Promise(() => undefined) });
    expect(await w.sittings.begin({})).toBe(true);
    expect(w.sittings.state()!.step.kind).toBe("question");
    expect(w.overviews).toHaveLength(1);
  });

  it("is shown first when the record has it, once", async () => {
    const w = await world(1);
    const by = { provider: "openai", model: "m" } as const;
    await w.space.setOverview("The whole picture.", by);
    await w.sittings.begin({});
    expect(w.sittings.state()!.step).toMatchObject({ kind: "overview", markdown: "The whole picture." });
    await w.sittings.next();
    expect(w.sittings.state()!.step.kind).toBe("question");
    await w.sittings.leave();
    await w.sittings.begin({});
    expect(w.sittings.state()!.step.kind).toBe("question");
  });
});

describe("Stop while a step is loading", () => {
  it("the close stays: nothing replaces it, and what was opened meanwhile is ended", async () => {
    let release!: () => void;
    const w = await world(2, { gate: new Promise<void>((r) => (release = r)) });
    const began = w.sittings.begin({});
    await new Promise((r) => setTimeout(r, 0));
    expect(w.sittings.state()!.step.kind).toBe("planning");
    await w.sittings.stop();
    expect(w.sittings.state()!.step.kind).toBe("close");
    release();
    await began;
    await new Promise((r) => setTimeout(r, 0));
    expect(w.sittings.state()!.step.kind).toBe("close");
    expect(w.study.state()).toBeNull();
    // Next and Stop are harmless, and leaving still works.
    await w.sittings.next();
    await w.sittings.stop();
    expect(w.sittings.state()!.step.kind).toBe("close");
    await w.sittings.leave();
    expect(w.sittings.state()).toBeNull();
  });
});

describe("Keep going", () => {
  it("another new idea: the half-finished one comes as a lesson, and Stop closes from it", async () => {
    const w = await world(2);
    await w.sittings.begin({ revisitsOnly: true });
    for (let i = 0; i < 2; i++) {
      await w.right();
      await w.sittings.next();
    }
    expect(w.sittings.state()!.step.kind).toBe("everything");
    await w.sittings.keepGoing("new");
    expect(w.sittings.state()!.step).toMatchObject({ kind: "lesson", continued: true });
    await w.sittings.stop();
    expect(w.sittings.state()!.step).toMatchObject({ kind: "close", close: { answered: 2 } });
  });

  it("practice on today's ideas: each point asked again, labelled practice, then everything again", async () => {
    const w = await world(2);
    await w.sittings.begin({ revisitsOnly: true });
    for (let i = 0; i < 2; i++) {
      await w.right();
      await w.sittings.next();
    }
    await w.sittings.keepGoing("practice");
    for (let i = 0; i < 2; i++) {
      expect(w.sittings.state()!.step.kind).toBe("reask");
      await w.right();
      await w.sittings.next();
    }
    expect(w.sittings.state()!.step.kind).toBe("everything");
  });

  it("does nothing outside everything due today", async () => {
    const w = await world(2);
    await w.sittings.begin({ revisitsOnly: true });
    await w.sittings.keepGoing("new");
    expect(w.sittings.state()!.step.kind).toBe("question");
  });

  it("with a long Space, a sitting never closes by itself", async () => {
    const w = await world(6);
    await w.sittings.begin({ revisitsOnly: true });
    for (let i = 0; i < 6; i++) {
      w.port.time.now += 3_600_000;
      await w.right();
      await w.sittings.next();
    }
    expect(w.sittings.state()!.step.kind).toBe("everything");
  });
});

describe("stopping in a lesson", () => {
  it("pauses at the card, keeps its place for the next sitting, and closes", async () => {
    const w = await world(1, { unread: true });
    await w.sittings.begin({});
    expect(w.sittings.state()!.step).toMatchObject({ kind: "lesson", continued: false });
    await w.study.startCards();
    expect(w.study.state()!.step).toMatchObject({ kind: "card", index: 0 });
    await w.sittings.stop();
    expect(w.sittings.state()!.step.kind).toBe("close");
    expect(w.study.state()).toBeNull();
    // The card was read: the next sitting goes on from it.
    await w.sittings.leave();
    await w.sittings.begin({});
    expect(w.sittings.state()!.step).toMatchObject({ kind: "lesson", continued: true });
  });
});

describe("misses asked again", () => {
  it("come after the revisits, in a new form, and the answer is practice for the reason it is", async () => {
    const w = await world(2);
    await w.sittings.begin({ revisitsOnly: true });
    const asked = () => (w.study.state()!.step as unknown as { ask: { question: { id: string }; tag: { counts: boolean; why: string | null } } }).ask;
    const first = asked().question.id;
    await w.wrong();
    await w.sittings.next();
    await w.right();
    await w.sittings.next();
    expect(w.sittings.state()!.step.kind).toBe("reask");
    expect(asked().question.id).not.toBe(first);
    expect(asked().tag).toMatchObject({ counts: false, why: "reAsk" });
    await w.right();
    await w.sittings.next();
    expect(w.sittings.state()!.step.kind).toBe("everything");
  });
});
