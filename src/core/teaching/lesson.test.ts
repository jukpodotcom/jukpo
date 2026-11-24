import { assemble } from "../models/tasks";
import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";
import { tid } from "../testing/testkit";
import { createTeaching, LESSON_TASK } from ".";
import { lessonRedo, lessonRequest, readLesson, type LessonInput } from "./lesson";
import { cardText, lessonReply, sentenceOf } from "./fixtures";

const K = [tid("k", 1), tid("k", 2), tid("k", 3)];
const input: LessonInput = { space: { title: "S", kind: "knowledge" }, idea: { title: "Idea", kind: "concept", afterThis: "Do it." }, points: K.map((id, i) => ({ id, text: `Key point ${i + 1}` })) };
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
    expect(readLesson(withFirst(`Card 1 begins. ${sentenceOf(1)} It ends.`), input)).toBe("The model wrote a lesson card without a heading.");
    expect(typeof readLesson(withFirst(`## A heading\n${sentenceOf(1)}`), input)).not.toBe("string");
  });
  it("is refused when it is mostly one-sentence paragraphs, and kept when they are few", () => {
    const chopped = `### Key point 1\n\nA leader is chosen.\n\n${sentenceOf(1)}\n\nFollowers wait.\n\nThey reply to the leader.`;
    expect(readLesson(withFirst(chopped), input)).toMatch(/group sentences into paragraphs/);
    const fine = `### Key point 1\n\nA leader is chosen. ${sentenceOf(1)}\n\nFollowers wait. They reply to the leader.\n\nOnly one leads.`;
    expect(typeof readLesson(withFirst(fine), input)).not.toBe("string");
    // Lists, quotes and captions are not prose paragraphs.
    const listed = `### Key point 1\n\n${sentenceOf(1)}\n\nRules:\n\n- one\n- two\n\n> **Key idea:** One leads.\n\n*Notice the arrow.*`;
    expect(typeof readLesson(withFirst(listed), input)).not.toBe("string");
  });
  it("is checked after everything else, so only an otherwise good lesson is asked again", () => {
    const cards = JSON.parse(lessonReply()).cards;
    cards[0].text = "No heading here.";
    expect(readLesson(lessonReply({ cards }), input)).toMatch(/tap check on something the card does not say/);
  });
});

describe("a second try at a lesson's form", () => {
  it("is asked for a form refusal only, with the reply and what to fix", () => {
    const reply = withFirst("No heading.");
    const redo = lessonRedo(input, reply, "The model wrote a lesson card without a heading.");
    expect(redo?.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(redo?.messages[1]!.content).toBe(reply);
    expect(redo?.messages[2]!.content).toContain('"### " heading');
    expect(lessonRedo(input, reply, "The model wrote 1 card, not 2 to 6.")).toBeNull();
  });
  it("is made once by the lesson call, and a second refusal is final", async () => {
    const port = fakePort({}, { now: 1 });
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    const asked: number[] = [];
    let replies = [withFirst(`Card 1 begins. ${sentenceOf(1)}`), lessonReply()];
    port.models.script = (request) => {
      expect(request.task).toBe(LESSON_TASK);
      asked.push(request.messages.length);
      return [replies.shift() ?? withFirst(`Still none. ${sentenceOf(1)}`)];
    };
    const teaching = createTeaching(createModels(port.models, TASKS));
    const got = await teaching.lesson(input, () => undefined).result;
    expect(asked).toEqual([1, 3]);
    expect(got.value.kind === "lesson" && got.value.cards[0]!.text).toBe(cardText(1));

    asked.length = 0;
    replies = [withFirst(`Card 1 begins. ${sentenceOf(1)}`)];
    await expect(teaching.lesson(input, () => undefined).result).rejects.toThrow(/without a heading/);
    expect(asked).toEqual([1, 3]);
  });
  it("streams the first reply only: a second, which re-sets the same lesson out, is stood for by the first, marked done", async () => {
    const port = fakePort({}, { now: 1 });
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    const first = withFirst(`Card 1 begins. ${sentenceOf(1)}`);
    const replies = [[first.slice(0, 200), first.slice(200)], [lessonReply()]];
    port.models.script = () => replies.shift() ?? [];
    const seen: { cards: number; done: boolean; opener: string }[] = [];
    await createTeaching(createModels(port.models, TASKS)).lesson(input, (p) => void seen.push({ cards: p.cards.length, done: p.done, opener: p.opener })).result;
    const last = seen.at(-1)!;
    expect(last.done).toBe(true);
    expect(last.cards).toBe(JSON.parse(first).cards.length);
    expect(seen.filter((p) => p.done)).toHaveLength(1);
  });
});

describe("who wrote it", () => {
  it("is the model that answered the call, even if the learner moves the task to another model while the call is being set up", async () => {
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
        await models.setTaskModel(LESSON_TASK, { provider: "codex", model: "gpt" });
      }
      return taken;
    };
    const got = await createTeaching(models).lesson(input, () => undefined).result;
    const answered = port.models.requests.at(-1)!.model;
    expect(got.by.model).toBe(answered.model);
  });
});
