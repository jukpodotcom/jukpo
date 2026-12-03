/**
 * What a short study session costs in model calls, with the fake model: the learner opens a Space, reads its first
 * idea, practises it, and goes to the next. The moments are told to the lesson work as the window and an idea's session
 * tell them (lesson-work.ts, study.ts). A second Space, opened in an earlier run and left with practice running low, is
 * never opened.
 *
 * What it pins: the next idea's lesson and first bank are ready when the learner gets there, and the calls by task stay
 * within the budget below (`npx vitest run src/core/study/background-calls.test.ts` prints the table).
 */
import { expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import type { CompleteRequest } from "../port";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";
import { openRecord } from "../record/record";
import type { SpaceHandle } from "../record/space";
import type { IdeaId, SpaceId } from "../ids";
import { createLessons } from "./lessons";
import { createLessonWork } from "./lesson-work";
import { DEFAULT_RULES } from "../learning/rules";
import { createTeaching } from "../teaching";
import { CONTEXTS, firstBankReply, lessonReply, refillAnswer, whole } from "../teaching/fixtures";

let n = 0;
const reply = (request: CompleteRequest): string[] => {
  const text = request.messages[0]!.content;
  if (request.task === "idea.lesson") return [lessonReply()];
  // A model that writes what the first bank asks for, no more.
  if (request.task === "idea.bank") return [firstBankReply()];
  if (request.task === "bank.refill") return [refillAnswer(text, ` #${++n}`)];
  if (request.task === "bank.whole")
    return [JSON.stringify({ questions: [whole({ prompt: `Whole ${++n}: all three.` })] })];
  return ['{"ok": true}'];
};

it(
  "a session (open a Space, read and practise its first idea, go to the next) finds the next idea ready, in few " +
    "calls",
  async () => {
    const port = fakePort({}, { now: 1_000_000_000_000 });
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    port.models.script = reply;
    const record = await openRecord(port);
    const models = createModels(port.models, TASKS);
    await models.work.setSettings({ callsAtOnce: 2, prepareAhead: true });
    const add = async (title: string, ideas: string[]) => {
      const id = await record.createSpace({ title, kind: "knowledge", areas: [{ title: "One" }] });
      const space = record.space(id);
      await space.outline.set(id, { contexts: CONTEXTS });
      const area = (await space.state()).areas[0]!.id as never;
      const made: IdeaId[] = [];
      for (const t of ideas) {
        const idea = await space.outline.addIdea(area, { title: t, kind: "concept", afterThis: `Do ${t}.` });
        for (const k of [1, 2, 3]) await space.outline.addKeyPoint(idea, `${t} key point ${k}`);
        made.push(idea);
      }
      return { id, space, ideas: made };
    };
    const viewOf = async (space: SpaceHandle, idea: IdeaId) =>
      (await space.state()).areas.flatMap((a) => a.ideas).find((i) => i.id === idea)!;
    const answer = async (space: SpaceHandle, idea: IdeaId, question: { id: string; keyPoints: readonly string[] }) =>
      space.evidence.recordAttempt({
        idea,
        keyPoints: [question.keyPoints[0]!] as never,
        question: question.id as never,
        prompt: "p",
        form: "typed",
        answer: { text: "x" },
        counts: "practice",
        via: "free",
        grades: [],
      });

    // An earlier run: Space B's idea was read and practised until it runs low. Then the app is started again.
    const b = await add("Elsewhere", ["Old"]);
    const earlier = createLessons({
      modelWork: models.work,
      teaching: createTeaching(models.asking),
      record: () => record,
      rules: () => DEFAULT_RULES,
      now: () => port.clock.now(),
      changed: async () => {},
    });
    await earlier.ensure(b.id, b.ideas[0]!);
    await earlier.idle();
    for (const k of (await viewOf(b.space, b.ideas[0]!)).keyPoints)
      for (const q of k.bank.filter((x) => x.keyPoints.length === 1 && x.asks !== "transfer"))
        await answer(b.space, b.ideas[0]!, q);
    const a = await add("Light", ["First", "Second", "Third", "Fourth"]);
    port.models.requests.length = 0;

    const lessons = createLessons({
      modelWork: models.work,
      teaching: createTeaching(models.asking),
      record: () => record,
      rules: () => DEFAULT_RULES,
      now: () => port.clock.now(),
      changed: async () => {},
    });
    const work = createLessonWork(lessons);
    // The app's start, as each version tells it (an older one settled every live Space here).
    (work as unknown as { started?: (s: SpaceId[]) => void }).started?.([b.id, a.id]);
    const preparing: Promise<void>[] = [];
    const enter = async (idea: IdeaId) => {
      lessons.focus(idea);
      preparing.push(lessons.prepare(a.id, { idea }));
      await lessons.ensure(a.id, idea);
    };
    const settle = async () => {
      await work.idle();
      await Promise.all(preparing);
      await lessons.idle();
    };

    // Home, then the Space; then its first idea, read (its cards' checks answered) and practised, a question per key
    // point.
    work.opened(a.id, null);
    preparing.push(lessons.prepare(a.id));
    const [first, next] = [a.ideas[0]!, a.ideas[1]!];
    await enter(first);
    await settle();
    await a.space.outline.set(first, { opened: true });
    for (const q of (await viewOf(a.space, first)).keyPoints.flatMap((k) => k.bank.filter((x) => x.card))) {
      await answer(a.space, first, q);
      work.recordChanged(a.id);
    }
    await settle();
    for (const k of (await viewOf(a.space, first)).keyPoints) {
      await answer(
        a.space,
        first,
        k.bank.find((x) => !x.card && x.keyPoints.length === 1 && x.asks !== "transfer")!,
      );
      work.recordChanged(a.id);
      await settle();
    }
    // To the next idea: its lesson and first bank are there before the learner opens it.
    const ahead = await viewOf(a.space, next);
    expect(ahead.lesson).not.toBeNull();
    expect(ahead.keyPoints.every((k) => k.bank.some((q) => !q.card))).toBe(true);
    const before = port.models.requests.length;
    await enter(next);
    expect(port.models.requests.slice(before).filter((r) => r.task === "idea.lesson")).toEqual([]);
    await settle();

    const counts: Record<string, number> = {};
    for (const r of port.models.requests) counts[r.task] = (counts[r.task] ?? 0) + 1;
    console.log(`calls by task: ${JSON.stringify(counts)} (total ${port.models.requests.length})`);
    // The first idea, the next one and the one after it: three lessons with their first banks; one top-up for the idea
    // practised (its practice is running low), none for ideas not practised or for the Space not opened.
    expect(counts).toEqual({ "idea.lesson": 3, "idea.bank": 3, "bank.refill": 1 });
  },
);
