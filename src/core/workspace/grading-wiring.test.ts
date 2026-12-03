import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { openRecord } from "../record/record";
import { createWorkspace } from "./workspace";
import type { EventId } from "../ids";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";
import { settle } from "../../../tests/support/settle";

const DAY = 86_400_000;
const MODEL = { provider: "openai", model: "m" } as const;

/** A Space with a read lesson and a typed question, and a model that grades every answer Got it. */
async function waiting(learnerMark: "gotIt" | "notYet" = "gotIt") {
  const port = fakePort({}, { now: 1_000 * DAY });
  await port.models.setTier("standard", { provider: "claude", model: "haiku" });
  port.models.script = (r) => {
    const answers = (
      JSON.parse(r.messages[0]!.content) as {
        answers: { answer: string; learner: string; points: { point: string }[] }[];
      }
    ).answers;
    return [
      JSON.stringify({
        answers: answers.map((a) => ({
          answer: a.answer,
          points: Object.fromEntries(a.points.map((p) => [p.point, { mark: "gotIt", quote: a.learner }])),
        })),
      }),
    ];
  };
  const record = await openRecord(port);
  const space = await record.createSpace({ title: "S" });
  const h = record.space(space);
  const area = await h.outline.addArea({ title: "A" });
  const idea = await h.outline.addIdea(area, { title: "I", kind: "fact" });
  const k = await h.outline.addKeyPoint(idea, "P");
  await h.teaching.setTeaching(idea, {
    lesson: { opener: { kind: "problem", text: "o" }, cards: [{ text: "c1", keyPoints: [k] }], by: MODEL },
    criteria: [
      {
        keyPoint: k,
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
            keyPoints: [k],
            asks: "predict",
            form: "typed",
            taughtBy: { sentence: "t" },
            prompt: "Explain",
            reference: "r",
          },
        ],
        by: MODEL,
      },
    ],
  });
  port.time.now = 997 * DAY;
  await h.outline.set(idea, { opened: true });
  const lesson = (await h.teaching.lesson(idea))!;
  for (const c of lesson.cards) await h.outline.set(idea, { progress: { lesson: lesson.id, card: c.card } });
  port.time.now = 1_000 * DAY;
  const question = (await h.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank[0]!.id;
  /**
   * An answer left in the record as an earlier run would have: typed, this device's, the learner marked it and no model
   * has read it.
   */
  const answer = async (text: string): Promise<EventId> => {
    // Yesterday's, so that today's first answer is still a first one.
    port.time.now = 999 * DAY;
    try {
      return await attempt(text);
    } finally {
      port.time.now = 1_000 * DAY;
    }
  };
  const attempt = (text: string): Promise<EventId> =>
    h.evidence.recordAttempt({
      idea,
      keyPoints: [k],
      question,
      prompt: "?",
      form: "typed",
      answer: { text },
      counts: "cold",
      via: "free",
      grades: [{ by: { kind: "learner" }, points: { [k]: { mark: learnerMark } } }],
    });
  const graded = async () =>
    (await h.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence.map((e) =>
      e.grades.some((g) => g.by.kind === "model"),
    );
  return { port, space, idea, k, answer, graded };
}

/**
 * The app has started with nothing waiting (so its own flush at start graded nothing), and `earlier` answers wait
 * since: left by a failed grading, say.
 */
async function started(earlier: number, learnerMark: "gotIt" | "notYet" = "gotIt", prepareAhead = true) {
  const w = await waiting(learnerMark);
  const models = createModels(w.port.models, TASKS);
  await models.work.setSettings({ callsAtOnce: 4, prepareAhead });
  const ws = createWorkspace(w.port, models);
  await ws.start();
  await settle();
  for (let i = 0; i < earlier; i++) await w.answer(`words ${i}`);
  expect(await w.graded()).toEqual(Array(earlier).fill(false));
  return { ...w, ws };
}

/** The learner opens the idea, is asked the typed question and sends this answer: it is graded at once. */
async function sends(w: Awaited<ReturnType<typeof started>>, text: string) {
  await w.ws.study.open(w.space, w.idea);
  await w.ws.study.practice.start();
  await w.ws.study.answer.typed(text, false);
  await settle();
}

describe("the workspace's grading triggers", () => {
  it("grades what an earlier run left waiting when the app starts", async () => {
    const w = await waiting();
    await w.answer("some words");
    await createWorkspace(w.port).start();
    await settle();
    expect(await w.graded()).toEqual([true]);
  });
  it("sending an answer grades that answer alone, at once, and not the others waiting", async () => {
    const two = await started(2);
    await sends(two, "words now");
    expect(await two.graded()).toEqual([false, false, true]);
  });
  it("leaving an idea grades what is short of a batch", async () => {
    const left = await started(1);
    await left.ws.study.open(left.space, left.idea);
    await left.ws.study.leave();
    await settle();
    expect(await left.graded()).toEqual([true]);
  });
  it("closing a sitting grades what waits", async () => {
    const closed = await started(2, "notYet");
    await closed.ws.navigation.startSitting({ space: closed.space });
    await settle();
    expect(closed.ws.sittings.state()).not.toBeNull();
    await closed.ws.sittings.stop();
    await settle();
    expect(await closed.graded()).toEqual([true, true]);
  });

  // The learner gave the answers: their grading is asked for, and never waits for Prepare ahead.
  it("with Prepare ahead off, closing a sitting grades what waits", async () => {
    const closed = await started(2, "notYet", false);
    await closed.ws.navigation.startSitting({ space: closed.space });
    await settle();
    expect(closed.ws.sittings.state()).not.toBeNull();
    await closed.ws.sittings.stop();
    await settle();
    expect(await closed.graded()).toEqual([true, true]);
  });
  it("with Prepare ahead off, leaving an idea grades what waits", async () => {
    const left = await started(1, "gotIt", false);
    await left.ws.study.open(left.space, left.idea);
    await left.ws.study.leave();
    await settle();
    expect(await left.graded()).toEqual([true]);
  });
  it("with Prepare ahead off, sending an answer grades it at once", async () => {
    const now = await started(0, "gotIt", false);
    await sends(now, "words now");
    expect(await now.graded()).toEqual([true]);
  });
  it("with Prepare ahead off, what an earlier run left waiting is graded when the app starts", async () => {
    const w = await waiting();
    await w.answer("some words");
    const models = createModels(w.port.models, TASKS);
    await models.work.setSettings({ callsAtOnce: 4, prepareAhead: false });
    await createWorkspace(w.port, models).start();
    await settle();
    expect(await w.graded()).toEqual([true]);
  });
});
