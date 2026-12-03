import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { DEFAULT_RULES } from "../learning/rules";
import { openRecord } from "../record/record";
import { createSittings } from "./sittings";
import { createStudy } from "./study";
import type { Lessons } from "./lessons";
import { settle } from "../../../tests/support/settle";

const DAY = 86_400_000;
const NOW = 1_000 * DAY;
const MODEL = { provider: "openai", model: "m" } as const;

/**
 * A Space of `n` ideas, each read three days ago (so ready), with a bank of taps; the real record, study and sittings.
 */
async function world(
  n: number,
  options: {
    ensureOverview?: (space: string) => Promise<void>;
    gate?: Promise<void>;
    unread?: boolean;
    planGate?: Promise<void>;
    /** The lessons were read just now: begun, nothing ready yet. */ readNow?: boolean;
    /** The study has no question to give for any key point. */ blank?: boolean;
  } = {},
) {
  const port = fakePort({}, { now: NOW });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const area = await space.outline.addArea({ title: "A" });
  for (let i = 0; i < n; i++) {
    const idea = await space.outline.addIdea(area, { title: `Idea ${i}`, kind: "concept" });
    const kp = await space.outline.addKeyPoint(idea, `Point ${i}`);
    await space.teaching.setTeaching(idea, {
      lesson: {
        opener: { kind: "problem", text: "o" },
        cards: [
          { text: "c1", keyPoints: [kp] },
          { text: "c2", keyPoints: [kp] },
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
      questions: [
        {
          questions: [0, 1, 2, 3, 4, 5].map((q) => ({
            keyPoints: [kp],
            asks: (["classify", "predict", "explain"] as const)[q % 3]!,
            form: "tap" as const,
            shape: "choose" as const,
            taughtBy: { sentence: "t" },
            prompt: `I${i} q${q}`,
            options: [{ text: "right" }, { text: "wrong" }],
            key: [0],
          })),
          by: MODEL,
        },
      ],
    });
    if (!options.unread) {
      port.time.now = options.readNow ? NOW : NOW - 3 * DAY;
      await space.outline.set(idea, { opened: true });
      const lesson = (await space.teaching.lesson(idea))!;
      await space.outline.set(idea, { progress: { lesson: lesson.id, card: lesson.cards[0]!.card } });
      port.time.now = NOW;
    }
  }
  const lessons = {
    lessonState: () => null,
    ensure: async () => undefined,
    answerReport: () => "replace",
    regenerate: async () => undefined,
    prepare: async () => undefined,
    focus: () => undefined,
    subscribe: () => () => undefined,
  } as unknown as Lessons;
  const closed: string[] = [];
  const overviews: string[] = [];
  // A Space whose state the study cannot read while `studyReads.fail` (or once, after `failOnce`), as the idea session
  // reads it to ask its question; `hold` keeps the study's next read waiting until it resolves; `failAfterRetire` fails
  // the read after a question is retired.
  const studyReads: { fail: boolean; failOnce: boolean; hold: Promise<void> | null; failAfterRetire: boolean } = {
    fail: false,
    failOnce: false,
    hold: null,
    failAfterRetire: false,
  };
  const studyState = (h: { state(): Promise<unknown> }) => async () => {
    if (studyReads.fail || studyReads.failOnce) {
      studyReads.failOnce = false;
      throw new Error("The Space could not be read.");
    }
    const hold = studyReads.hold;
    studyReads.hold = null;
    if (hold) await hold;
    return h.state();
  };
  const studyRetire =
    (h: { retireQuestion(...a: never[]): Promise<unknown> }) =>
    async (...a: never[]) => {
      const out = await h.retireQuestion(...a);
      if (studyReads.failAfterRetire) studyReads.failOnce = true;
      return out;
    };
  const studyRecord = new Proxy(record, {
    get: (t, k) =>
      k === "space"
        ? (id: never) =>
            new Proxy(t.space(id), {
              get: (h, m) =>
                m === "state"
                  ? studyState(h)
                  : m === "teaching"
                    ? { ...h.teaching, retireQuestion: studyRetire(h.teaching) }
                    : (h as never)[m],
            })
        : (t as never)[k],
  });
  const study = createStudy({
    record: () => studyRecord,
    rules: () => DEFAULT_RULES,
    now: () => port.time.now,
    random: port.random,
    device: port.device,
    lessons,
    splits: { propose: async () => undefined, busy: () => false },
    grading: {
      answered: async () => false,
      flush: async () => {
        closed.push("left");
      },
      subscribe: () => () => undefined,
    },
    reads: { show: () => "none", hide: () => undefined, recent: () => null } as never,
    noteStarted: () => undefined,
    changed: async () => undefined,
  });
  // A study whose question is slow to open, for a Stop that lands while a step is loading.
  const blankStudy = options.blank
    ? {
        ...study,
        sitting: { ...study.sitting, question: async () => ({ to: "unavailable" }) as const },
        state: () => ({ step: { kind: "practice", ask: null } }) as never,
      }
    : study;
  const slowStudy = options.blank
    ? blankStudy
    : options.gate
      ? {
          ...study,
          sitting: {
            ...study.sitting,
            question: async (...a: Parameters<typeof study.sitting.question>) => {
              await options.gate;
              return study.sitting.question(...a);
            },
          },
        }
      : study;
  // The ideas the sitting asked the study to open, as a lesson or for questions.
  const opened: string[] = [];
  const watched = {
    ...slowStudy,
    sitting: {
      question: async (...a: Parameters<typeof study.sitting.question>) => {
        opened.push(a[1]);
        return slowStudy.sitting.question(...a);
      },
      lesson: async (...a: Parameters<typeof study.sitting.lesson>) => {
        opened.push(a[1]);
        return slowStudy.sitting.lesson(...a);
      },
    },
  };
  // A record whose first read of the Spaces waits, for a Start that is still planning when another comes.
  let planned = false;
  let reachedPlanning!: () => void;
  const atPlanning = new Promise<void>((r) => (reachedPlanning = r));
  const planning = options.planGate
    ? new Proxy(record, {
        get: (t, k) =>
          k === "read"
            ? async () => {
                const first = !planned;
                planned = true;
                if (first) {
                  reachedPlanning();
                  await options.planGate;
                }
                return t.read();
              }
            : (t as never)[k],
      })
    : record;
  // A Space whose state cannot be read while `reads.fail`, as the sitting reads it.
  const reads = { fail: false };
  const failing = new Proxy(planning, {
    get: (t, k) =>
      k === "space"
        ? (id: never) =>
            new Proxy(t.space(id), {
              get: (h, m) =>
                m === "state" && reads.fail
                  ? async () => {
                      throw new Error("The Space could not be read.");
                    }
                  : (h as never)[m],
            })
        : (t as never)[k],
  });
  const sittings = createSittings({
    record: () => failing,
    reading: () => record.read(),
    rules: () => DEFAULT_RULES,
    now: () => port.time.now,
    utcOffset: () => 0,
    random: port.random,
    device: port.device,
    study: watched,
    ensureOverview: async (s) => {
      overviews.push(s);
      await options.ensureOverview?.(s);
    },
    grading: {
      flush: async () => {
        closed.push("closed");
      },
      subscribe: () => () => undefined,
    },
  });
  const right = async () => {
    const ask = (study.state()!.step as unknown as { ask: { layout: { options: { id: never; text: string }[] } } }).ask;
    await study.answer.tap([ask.layout.options.find((o) => o.text === "right")!.id], false);
  };
  const wrong = async () => {
    const ask = (study.state()!.step as unknown as { ask: { layout: { options: { id: never; text: string }[] } } }).ask;
    await study.answer.tap([ask.layout.options.find((o) => o.text === "wrong")!.id], false);
  };
  return {
    port,
    space,
    spaceId,
    study,
    sittings,
    opened,
    right,
    wrong,
    closed,
    overviews,
    atPlanning,
    reads,
    studyReads,
  };
}

describe("a sitting", () => {
  it(
    "its plan is what it has done, the step under way last, each on its idea; the idea's own steps are the " +
      "session's plan",
    async () => {
      const w = await world(2);
      expect(await w.sittings.begin({ intent: "review" })).toBe(true);
      expect(w.sittings.state()!.plan).toEqual([{ kind: "revisit", idea: "Idea 0", state: "here" }]);
      expect(w.study.state()!.plan!.groups.map((g) => g.kind)).toEqual(["questions"]);
      await w.right();
      await w.sittings.next();
      expect(w.sittings.state()!.plan).toEqual([
        { kind: "revisit", idea: "Idea 0", state: "done" },
        { kind: "revisit", idea: "Idea 1", state: "here" },
      ]);
      // Each of the sitting's questions is a walk of its own.
      expect(w.study.state()!.plan!.groups[0]!.dots).toHaveLength(1);
      await w.right();
      await w.sittings.next();
      expect(w.sittings.state()!.plan.map((p) => `${p.kind}:${p.state}`)).toEqual([
        "revisit:done",
        "revisit:done",
        "everything:here",
      ]);
      await w.sittings.stop();
      expect(w.sittings.state()!.plan).toEqual([]);
    },
  );

  it(
    "every ready point is a cold answer carrying the sitting's id, then a full visit, then Finish gives the close " +
      "that leads with what stuck",
    async () => {
      const w = await world(4);
      expect(await w.sittings.begin({ intent: "review" })).toBe(true);
      for (let i = 0; i < 4; i++) {
        expect(w.sittings.state()!.step.kind).toBe("question");
        await w.right();
        await w.sittings.next();
      }
      expect(w.sittings.state()!.step).toMatchObject({
        kind: "everything",
        more: { review: false, newIdea: true, practice: true },
      });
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
    },
  );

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

  it(
    "a step the study has no question for is passed over and the visit goes on to its full-visit step, not round " +
      "and round",
    async () => {
      const w = await world(3, { blank: true });
      expect(await w.sittings.begin({ intent: "practice" })).toBe(true);
      expect(w.sittings.state()!.step).toMatchObject({ kind: "everything", more: { practice: false } });
    },
  );

  it(
    "Next pressed twice before the first has finished is one press: one question is asked and nothing is counted " +
      "twice",
    async () => {
      const w = await world(3);
      expect(await w.sittings.begin({ intent: "review" })).toBe(true);
      await w.right();
      await Promise.all([w.sittings.next(), w.sittings.next()]);
      const asked = (await w.space.state()).areas[0]!.ideas.flatMap((i) => i.keyPoints.flatMap((k) => k.evidence));
      expect(asked).toHaveLength(1);
      expect(w.sittings.state()!.plan.map((p) => `${p.kind}:${p.state}`)).toEqual(["revisit:done", "revisit:here"]);
    },
  );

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
    await w.space.teaching.setOverview("The whole picture.", by);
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
    await settle();
    expect(w.sittings.state()!.step.kind).toBe("planning");
    await w.sittings.stop();
    expect(w.sittings.state()!.step.kind).toBe("close");
    release();
    await began;
    await settle();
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

describe("a close that cannot be read", () => {
  it("is a close still: it says so, and Try again reads it again", async () => {
    const w = await world(2);
    await w.sittings.begin({ intent: "review" });
    await w.right();
    w.reads.fail = true;
    await w.sittings.stop();
    expect(w.sittings.state()!.step.kind).toBe("closing");
    expect(w.sittings.state()!.error).not.toBeNull();
    // Next has nothing to move on: the sitting is closing.
    await w.sittings.next();
    expect(w.sittings.state()!.step.kind).toBe("closing");
    w.reads.fail = false;
    await w.sittings.retry();
    expect(w.sittings.state()).toMatchObject({ step: { kind: "close", close: { answered: 1 } }, error: null });
  });

  it("Stop after it failed reads the close again", async () => {
    const w = await world(2);
    await w.sittings.begin({ intent: "review" });
    w.reads.fail = true;
    await w.sittings.stop();
    expect(w.sittings.state()!.error).not.toBeNull();
    w.reads.fail = false;
    await w.sittings.stop();
    expect(w.sittings.state()).toMatchObject({ step: { kind: "close" }, error: null });
  });
});

describe("a question that cannot be loaded", () => {
  it("is the sitting's error with Try again, not a wait, and Try again asks it", async () => {
    const w = await world(3);
    await w.sittings.begin({ intent: "review" });
    await w.right();
    w.studyReads.fail = true;
    await w.sittings.next();
    expect(w.sittings.state()!.error).not.toBeNull();
    w.studyReads.fail = false;
    await w.sittings.retry();
    expect(w.sittings.state()!.error).toBeNull();
    expect(w.study.state()!.step).toMatchObject({ kind: "practice", ask: { stage: "asking" } });
  });
});

describe("a question reported in a sitting", () => {
  it(
    "is written, and the sitting goes on to its next " + "step rather than waiting on a question that is gone",
    async () => {
      const w = await world(3);
      await w.sittings.begin({ intent: "review" });
      await w.right();
      const ask = (
        w.study.state()!.step as unknown as { ask: { question: { id: `q_${string}` }; attempt: `e_${string}` } }
      ).ask;
      await w.sittings.report("error", "Wrong key.", { question: ask.question.id, attempt: ask.attempt });
      const reports = (await w.space.state()).areas[0]!.ideas.flatMap((i) => i.reports);
      expect(reports).toEqual([expect.objectContaining({ what: "error", question: ask.question.id })]);
      expect(w.sittings.state()!.plan.map((p) => `${p.kind}:${p.state}`)).toEqual(["revisit:done", "revisit:here"]);
      expect(w.study.state()!.step).toMatchObject({ kind: "practice", ask: { stage: "asking" } });
    },
  );

  it("is acknowledged on the next step with the report's notice, until the learner moves on", async () => {
    const w = await world(3);
    await w.sittings.begin({ intent: "review" });
    await w.right();
    const ask = (
      w.study.state()!.step as unknown as { ask: { question: { id: `q_${string}` }; attempt: `e_${string}` } }
    ).ask;
    await w.sittings.report("error", "Wrong key.", { question: ask.question.id, attempt: ask.attempt });
    expect(w.sittings.state()!.notice).toMatchObject({ kind: "reported", text: expect.stringMatching(/^Thank you/) });
    await w.right();
    await w.sittings.next();
    expect(w.sittings.state()!.notice).toBeNull();
  });
});

describe("a Start superseded while it is planning", () => {
  it("publishes nothing: the later Start's sitting stays, whichever finishes planning first", async () => {
    let release!: () => void;
    const w = await world(2, { planGate: new Promise<void>((r) => (release = r)) });
    const seen: string[] = [];
    w.sittings.subscribe(() => seen.push(w.sittings.state()?.step.kind ?? "none"));
    const first = w.sittings.begin({ intent: "review" });
    await w.atPlanning;
    expect(w.sittings.state()).toBeNull();
    expect(await w.sittings.begin({})).toBe(true);
    const mine = w.sittings.state()!;
    const notified = seen.length;
    release();
    await first;
    expect(w.sittings.state()).toBe(mine);
    expect(w.sittings.state()!.intent).toBe("both");
    expect(seen).toHaveLength(notified);
  });

  it("the page being left while a Start plans ends it too", async () => {
    let release!: () => void;
    const w = await world(2, { planGate: new Promise<void>((r) => (release = r)) });
    const began = w.sittings.begin({});
    await w.atPlanning;
    await w.sittings.leave();
    release();
    await began;
    expect(w.sittings.state()).toBeNull();
    expect(w.study.state()).toBeNull();
  });
});

describe("Keep going", () => {
  it("another new idea: the half-finished one comes as a lesson, and Stop closes from it", async () => {
    const w = await world(2);
    await w.sittings.begin({ intent: "review" });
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

  it(
    "Practise: what is begun, labelled practice, round and round until the learner stops; its answers count by the " +
      "usual rule",
    async () => {
      const w = await world(2);
      await w.sittings.begin({ intent: "review" });
      for (let i = 0; i < 2; i++) {
        await w.right();
        await w.sittings.next();
      }
      expect(w.sittings.state()!.step).toMatchObject({ kind: "everything", more: { practice: true } });
      await w.sittings.keepGoing("practice");
      for (let i = 0; i < 5; i++) {
        expect(w.sittings.state()!.step.kind).toBe("practice");
        // The same day as the review answer: practice for that reason, never for being a re-ask.
        expect((w.study.state()!.step as unknown as { ask: { tag: { why: string | null } } }).ask.tag.why).toBe(
          "notFirstToday",
        );
        await w.right();
        await w.sittings.next();
      }
      // Five done, and the sixth under way: it never says "a full visit".
      expect(w.sittings.state()!.plan.filter((p) => p.kind === "practice")).toHaveLength(6);
    },
  );

  it("does nothing outside everything due today", async () => {
    const w = await world(2);
    await w.sittings.begin({ intent: "review" });
    await w.sittings.keepGoing("new");
    expect(w.sittings.state()!.step.kind).toBe("question");
  });

  it("with a long Space, a sitting never closes by itself", async () => {
    const w = await world(6);
    await w.sittings.begin({ intent: "review" });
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
    await w.study.lesson.startCards();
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

describe("a Stop that comes as a lesson is shown", () => {
  it("opens no idea session for the sitting that has closed", async () => {
    const w = await world(1, { unread: true });
    // The page's listener stops the sitting the moment its lesson step is drawn.
    let stopped: Promise<void> | null = null;
    w.sittings.subscribe(() => {
      if (!stopped && w.sittings.state()?.step.kind === "lesson") stopped = w.sittings.stop();
    });
    await w.sittings.begin({});
    await stopped;
    await settle();
    expect(w.opened).toEqual([]);
    expect(w.study.state()).toBeNull();
    expect(w.sittings.state()!.step.kind).toBe("close");
  });
});

describe("after a lesson", () => {
  it(
    "has no recall round of its own: the lesson's wrap-up is the idea session's, and the visit goes on from its " +
      "end",
    async () => {
      const w = await world(1, { unread: true });
      await w.sittings.begin({ intent: "learn" });
      expect(w.sittings.state()!.step).toMatchObject({ kind: "lesson", continued: false });
      await w.study.lesson.startCards();
      const after = new Promise<void>((done) =>
        w.sittings.subscribe(() => w.sittings.state()?.step.kind === "everything" && done()),
      );
      for (let i = 0; i < 12 && w.study.state()!.step.kind !== "head"; i++) {
        if (w.study.state()!.step.kind === "card" && (w.study.state()!.step as { ask: unknown }).ask) await w.right();
        await w.sittings.next();
      }
      await after;
      expect(w.sittings.state()!.plan.map((p) => p.kind)).not.toContain("recall");
    },
  );
});

describe("misses", () => {
  it(
    "are taught again at once, then asked again in a new form once other questions came between, and the answer is " +
      "practice for the reason it is",
    async () => {
      const w = await world(2);
      await w.sittings.begin({ intent: "review" });
      const asked = () =>
        (
          w.study.state()!.step as unknown as {
            ask: { question: { id: string }; tag: { counts: boolean; why: string | null } };
          }
        ).ask;
      const first = asked().question.id;
      await w.wrong();
      await w.sittings.next();
      expect(w.sittings.state()!.step).toMatchObject({
        kind: "reteach",
        idea: "Idea 0",
        point: "Point 0",
        cards: ["c1", "c2"],
      });
      expect(w.sittings.state()!.plan.at(-1)).toEqual({ kind: "reteach", idea: "Idea 0", state: "here" });
      await w.sittings.next();
      expect(w.sittings.state()!.step).toMatchObject({ kind: "question", idea: "Idea 1" });
      await w.right();
      await w.sittings.next();
      // Nothing else is left to come between: the re-ask is not held back.
      expect(w.sittings.state()!.step.kind).toBe("reask");
      expect(asked().question.id).not.toBe(first);
      expect(asked().tag).toMatchObject({ counts: false, why: "reAsk" });
      await w.right();
      await w.sittings.next();
      expect(w.sittings.state()!.step.kind).toBe("everything");
    },
  );
});

describe("what Start offers", () => {
  it("the lesson Learn would give and whether anything is ready", async () => {
    const w = await world(2);
    expect(await w.sittings.chosen(w.spaceId)).toEqual({
      space: w.spaceId,
      title: "S",
      learn: { idea: expect.any(String), title: "Idea 0", continued: true },
      review: true,
      practice: false,
      both: true,
    });
    const fresh = await world(1, { unread: true });
    expect(await fresh.sittings.chosen(fresh.spaceId)).toMatchObject({
      learn: { title: "Idea 0", continued: false },
      review: false,
    });
    expect(await fresh.sittings.begin({ intent: "review" })).toBe(false);
    expect(
      await (async () => {
        const e = await world(0);
        return e.sittings.chosen(e.spaceId);
      })(),
    ).toBeNull();
  });

  it(
    "Practise in Review's place when nothing is ready but a begun idea has questions; a practice visit's first " +
      "answer of the day counts",
    async () => {
      const w = await world(2, { readNow: true });
      // The lessons read just now, half of one left: Learn, no Review, Practise.
      const chosen = await w.sittings.chosen(w.spaceId);
      expect(chosen).toMatchObject({ review: false, practice: true, both: true });
      expect(await w.sittings.begin({ intent: "review" })).toBe(false);
      expect(await w.sittings.begin({ intent: "practice" })).toBe(true);
      expect(w.sittings.state()).toMatchObject({ intent: "practice", step: { kind: "practice" } });
      expect((w.study.state()!.step as unknown as { ask: { tag: { counts: boolean } } }).ask.tag.counts).toBe(true);
    },
  );
});

describe("a sitting left while its question loads", () => {
  it("ends only its own idea session: the idea opened in its place stays open", async () => {
    const w = await world(2);
    await w.sittings.begin({ intent: "review" });
    await w.right();
    let release!: () => void;
    w.studyReads.hold = new Promise<void>((r) => (release = r));
    const nexting = w.sittings.next();
    await settle();
    await w.sittings.leave();
    const idea = (await w.space.state()).areas[0]!.ideas[0]!.id;
    await w.study.open(w.spaceId, idea);
    release();
    await nexting;
    await settle();
    expect(w.study.state()).toMatchObject({ idea, sitting: null });
  });
});

describe("a report whose refresh of the idea fails", () => {
  it("was written: it is acknowledged, and the sitting goes on to its next step", async () => {
    const w = await world(3);
    await w.sittings.begin({ intent: "review" });
    await w.right();
    const ask = (
      w.study.state()!.step as unknown as { ask: { question: { id: `q_${string}` }; attempt: `e_${string}` } }
    ).ask;
    w.studyReads.failAfterRetire = true;
    await w.sittings.report("error", "Wrong key.", { question: ask.question.id, attempt: ask.attempt });
    expect(w.sittings.state()!.notice).toMatchObject({ kind: "reported" });
    expect(w.sittings.state()!.plan.map((p) => `${p.kind}:${p.state}`)).toEqual(["revisit:done", "revisit:here"]);
    expect(w.sittings.state()!.error).toBeNull();
  });
});

describe("a lesson that cannot be started", () => {
  it("is the sitting's error with Try again, not a wait, and Try again starts it", async () => {
    const w = await world(1, { unread: true });
    w.studyReads.fail = true;
    await w.sittings.begin({});
    expect(w.sittings.state()!.step.kind).toBe("lesson");
    expect(w.sittings.state()!.error).not.toBeNull();
    w.studyReads.fail = false;
    await w.sittings.retry();
    expect(w.sittings.state()!.error).toBeNull();
    expect(w.study.state()!.step.kind).not.toBe("head");
  });
});

describe("a question asked again", () => {
  it("is a new showing each time, so nothing typed or flagged for the last one carries over", async () => {
    const w = await world(1);
    await w.sittings.begin({ intent: "review" });
    await w.right();
    await w.sittings.next();
    await w.sittings.keepGoing("practice");
    const shown: number[] = [];
    for (let i = 0; i < 4; i++) {
      shown.push((w.study.state()!.step as unknown as { ask: { shown: number } }).ask.shown);
      await w.right();
      await w.sittings.next();
    }
    expect(new Set(shown).size).toBe(4);
  });
});
