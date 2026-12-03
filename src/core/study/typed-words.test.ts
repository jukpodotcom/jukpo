/**
 * What the learner types is never lost between screens: an unsent answer comes back on its question after the idea is
 * left (in the session, or after the app is started again), and an Explain it's words start the idea's note the moment
 * they are sent, before any mark.
 */
import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { openRecord } from "../record/record";
import type { Ask } from "./session";
import { createStudy, type Study } from "./study";
import type { Lessons } from "./lessons";
import { DEFAULT_RULES } from "../learning/rules";
import { settle } from "../../../tests/support/settle";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;

/**
 * An idea whose lesson was read two days ago (a point is ready), its three cards each with a tap check, and a bank of
 * one typed question.
 */
async function world() {
  const port = fakePort({}, { now: 1_000 * DAY });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const idea = await space.outline.addIdea(await space.outline.addArea({ title: "A" }), {
    title: "Ring",
    kind: "concept",
  });
  const kp = await space.outline.addKeyPoint(idea, "Only nearby keys move");
  const tap = (card: number) => ({
    keyPoints: [kp],
    asks: "recall" as const,
    form: "tap" as const,
    shape: "choose" as const,
    taughtBy: { sentence: "t" },
    card,
    prompt: `q${card}`,
    options: [{ text: "right" }, { text: "wrong" }],
    key: [0],
  });
  await space.teaching.setTeaching(idea, {
    lesson: {
      opener: { kind: "problem", text: "o" },
      cards: [0, 1, 2].map((n) => ({ text: `c${n + 1}`, keyPoints: [kp] })),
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
        questions: [
          {
            keyPoints: [kp],
            asks: "predict",
            form: "typed",
            taughtBy: { sentence: "t" },
            prompt: "Explain the ring.",
            reference: "r",
          },
          tap(0),
          tap(1),
          tap(2),
        ],
        by: MODEL,
      },
    ],
  });
  const lessons = {
    lessonState: () => null,
    ensure: async () => undefined,
    answerReport: () => "rewrite",
    maintain: async () => undefined,
    prepare: async () => undefined,
    focus: () => undefined,
    subscribe: () => () => undefined,
  } as unknown as Lessons;
  const deps = {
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
  };
  /** A study as a window makes it: a second one on the same port is the app started again. */
  const start = () => createStudy(deps as never);
  return { port, space, spaceId, idea, start, study: start() };
}

const askOf = (study: Study): Ask | null => (study.state()!.step as { ask?: Ask }).ask ?? null;

describe("an unsent answer", () => {
  it("comes back on its question when the idea is opened again, in the session and after a restart", async () => {
    const w = await world();
    await w.space.outline.set(w.idea, { opened: true });
    const lesson = (await w.space.teaching.lesson(w.idea))!;
    w.port.time.now -= 2 * DAY;
    for (const c of lesson.cards) await w.space.outline.set(w.idea, { progress: { lesson: lesson.id, card: c.card } });
    w.port.time.now += 2 * DAY;
    const typedOn = async (study: Study) => {
      await study.open(w.spaceId, w.idea);
      await study.practice.start();
      // The typed question is the one asked first, whatever the taps' order: they are the cards' checks.
      while (askOf(study)?.question.prompt !== "Explain the ring.") await study.next();
      const ask = askOf(study)!;
      if (ask.form !== "typed") throw new Error("not the typed question");
      return ask;
    };
    expect((await typedOn(w.study)).draft).toBe("");
    w.study.answer.draft("Only the nearby keys");
    await w.study.leave();
    expect((await typedOn(w.study)).draft).toBe("Only the nearby keys");
    await w.study.leave();
    await settle();
    expect((await typedOn(w.start())).draft).toBe("Only the nearby keys");
  });
});

describe("an Explain it's words", () => {
  it("start the idea's note as soon as they are sent, before any mark", async () => {
    const w = await world();
    await w.study.open(w.spaceId, w.idea);
    await w.study.lesson.continue();
    await w.study.lesson.startCards();
    for (let i = 0; i < 3; i++) {
      const ask = askOf(w.study)!;
      if (ask.form !== "tap" || ask.layout.shape !== "choose") throw new Error("not a card's choose check");
      const layout = ask.layout;
      const right = layout.options.find((o) => o.text === "right")!;
      await w.study.answer.tap([right.id], false);
      await w.study.next();
    }
    expect(w.study.state()!.step.kind).toBe("explain");
    await w.study.answer.typed("Only the keys next to the new node move.", false);
    expect(askOf(w.study)!.stage).not.toBe("marking");
    expect((await w.space.notes.read({ idea: w.idea })).text).toBe(
      "# Ring\n\nOnly the keys next to the new node move.\n",
    );
  });
});
