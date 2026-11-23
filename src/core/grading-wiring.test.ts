import { describe, expect, it } from "vitest";
import { fakePort } from "./fake-port";
import { openRecord } from "./record";
import { createWorkspace } from "./workspace";
import { REF } from "./grading/fixtures";
import { tid } from "./testkit";

/** A Space with one typed answer on this device that no model has graded, and a model that grades every answer Got it. */
async function waiting() {
  const port = fakePort();
  await port.models.setTier("standard", { provider: "claude", model: "haiku" });
  port.models.script = (r) => {
    const answers = (JSON.parse(r.messages[0]!.content) as { answers: { answer: string; learner: string; points: { point: string }[] }[] }).answers;
    return [JSON.stringify({ answers: answers.map((a) => ({ answer: a.answer, points: Object.fromEntries(a.points.map((p) => [p.point, { mark: "gotIt", quote: a.learner }])) })) })];
  };
  const record = await openRecord(port);
  const space = await record.createSpace({ title: "S" });
  const h = record.space(space);
  const area = await h.addArea({ title: "A" });
  const idea = await h.addIdea(area, { title: "I", kind: "fact" });
  const k = await h.addKeyPoint(idea, "P");
  await h.addMustHave(k, "m");
  const question = await h.addQuestion({ form: "typed", keyPoints: [k], type: "recall", prompt: "?", reference: "r", taughtBy: { sentence: "t" } }, REF);
  const answer = (text: string) => h.recordAttempt({ idea, keyPoints: [k], question, prompt: "?", form: "typed", answer: { text }, counts: "cold", via: "free", grades: [] });
  const graded = async () => (await h.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence.map((e) => e.grades.some((g) => g.by.kind === "model"));
  return { port, space, answer, graded };
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };

/** The app has started with no model chosen (so its own flush at start could grade nothing) and the learner then chooses one. */
async function startedWithoutModel(answers: number) {
  const w = await waiting();
  for (let i = 0; i < answers; i++) await w.answer(`words ${i}`);
  const tier = w.port.models.tierChoices.standard;
  await w.port.models.setTier("standard", null);
  const ws = createWorkspace(w.port);
  await ws.start();
  await settle();
  expect(await w.graded()).toEqual(Array(answers).fill(false));
  await w.port.models.setTier("standard", tier);
  return { ...w, ws };
}

describe("the workspace's grading triggers", () => {
  it("grades what an earlier run left waiting when the app starts", async () => {
    const w = await waiting();
    await w.answer("some words");
    await createWorkspace(w.port).start();
    await settle();
    expect(await w.graded()).toEqual([true]);
  });
  it("answered grades a batch once three wait, and not before", async () => {
    const two = await startedWithoutModel(2);
    await two.ws.grading.leftIdea(tid("s", 99)); // a flush of nothing: the model's absence was only for the start
    await two.ws.grading.answered(two.space);
    expect(await two.graded()).toEqual([false, false]);
    const three = await startedWithoutModel(3);
    await three.ws.grading.leftIdea(tid("s", 99));
    await three.ws.grading.answered(three.space);
    expect(await three.graded()).toEqual([true, true, true]);
  });
  it("leaving an idea and closing a sitting grade what is short of a batch", async () => {
    const left = await startedWithoutModel(1);
    await left.ws.grading.leftIdea(left.space);
    expect(await left.graded()).toEqual([true]);
    const closed = await startedWithoutModel(2);
    await closed.ws.grading.sittingClosed(closed.space);
    expect(await closed.graded()).toEqual([true, true]);
  });
});
