import { describe, expect, it } from "vitest";
import { answer, claim, feedback } from "./answers";
import { ideaIn } from "../record/replay";
import { fakePort } from "../testing/fake-port";
import { openRecord } from "../record/record";
import { DEFAULT_RULES } from "../learning/rules";
import { tid } from "../testing/testkit";
import type { Grade, TapQuestion } from "../types";

const DAY = 86_400_000;
const START = 1_000 * DAY;
const code = (kp: Parameters<typeof tid<"k">>[1] | string): Grade => ({
  by: { kind: "code" },
  points: { [kp as `k_${string}`]: { mark: "gotIt" as const } },
});

async function world() {
  const port = fakePort({}, { now: START });
  const record = await openRecord(port);
  const space = record.space(await record.createSpace({ title: "S" }));
  const area = await space.outline.addArea({ title: "A" });
  const idea = await space.outline.addIdea(area, { title: "I", kind: "concept" });
  const kp = await space.outline.addKeyPoint(idea, "P");
  const question = (n: number): TapQuestion => ({
    id: tid("q", n),
    keyPoints: [kp],
    asks: "recall",
    taughtBy: { sentence: "s" },
    form: "tap",
    shape: "choose",
    prompt: "p",
    options: [],
    key: [],
  });
  const state = () => space.state();
  return { port, space, idea, kp, question, state };
}

describe("answer", () => {
  it("writes one attempt, and its claim is what replay then says", async () => {
    const w = await world();
    const first = await answer(
      w.space,
      await w.state(),
      DEFAULT_RULES,
      START,
      w.idea,
      w.question(1),
      { options: [] },
      { via: "free", grades: [code(w.kp)] },
    );
    expect(first).toMatchObject({ counts: "cold", why: null });
    w.port.time.now = START + 3_600_000;
    const second = await answer(
      w.space,
      await w.state(),
      DEFAULT_RULES,
      START + 3_600_000,
      w.idea,
      w.question(2),
      { options: [] },
      { via: "free", grades: [code(w.kp)] },
    );
    expect(second).toMatchObject({ counts: "practice", why: "notFirstToday" });
    const evidence = (await w.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
    expect(evidence.map((e) => e.counts)).toEqual(["cold", "practice"]);
    expect(evidence.map((e) => e.id)).toEqual([first.attempt, second.attempt]);
  });

  it("a guessed tap, a seen tap and what only the device knows are practice, with their reasons", async () => {
    const w = await world();
    const ask = async (n: number, at: number, options: Partial<Parameters<typeof answer>[7]>) => {
      w.port.time.now = at;
      return answer(w.space, await w.state(), DEFAULT_RULES, at, w.idea, w.question(n), { options: [] }, {
        via: "sitting",
        grades: [code(w.kp)],
        ...options,
      } as Parameters<typeof answer>[7]);
    };
    expect(await ask(1, START, { guessing: true })).toMatchObject({ counts: "practice", why: "guessing" });
    expect(await ask(2, START + 2 * DAY, { practice: "notesOpen" })).toMatchObject({
      counts: "practice",
      why: "notesOpen",
    });
    expect(await ask(2, START + 3 * DAY, {})).toMatchObject({ counts: "practice", why: "seenRecently" });
    expect(await ask(3, START + 4 * DAY, {})).toMatchObject({ counts: "cold" });
  });

  it(
    "a tap is seen until exactly the rules' seenDays after it was answered: the tag says when, and from that " +
      "moment it counts",
    async () => {
      const w = await world();
      const until = START + DEFAULT_RULES.seenDays * DAY;
      await answer(
        w.space,
        await w.state(),
        DEFAULT_RULES,
        START,
        w.idea,
        w.question(1),
        { options: [] },
        { via: "free", grades: [code(w.kp)] },
      );
      expect(claim(await w.state(), DEFAULT_RULES, until - 1, w.idea, w.question(1), {})).toEqual({
        counts: "practice",
        why: "seenRecently",
        again: until,
      });
      expect(claim(await w.state(), DEFAULT_RULES, until, w.idea, w.question(1), {})).toEqual({
        counts: "cold",
        why: null,
        again: null,
      });
      w.port.time.now = until;
      await answer(
        w.space,
        await w.state(),
        DEFAULT_RULES,
        until,
        w.idea,
        w.question(1),
        { options: [] },
        { via: "free", grades: [code(w.kp)] },
      );
      // Replay reads it the same.
      expect((await w.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence.map((e) => e.counts)).toEqual([
        "cold",
        "cold",
      ]);
    },
  );

  it("an I already know this run needs its own id, in the type", () => {
    // @ts-expect-error a knowIt answer without a sitting can never be part of a run
    const missing: Parameters<typeof answer>[7] = { via: "knowIt", grades: [] };
    expect(missing.via).toBe("knowIt");
  });

  it("a dispute names one key point: only that one is noted, the other keeps its I did say that", async () => {
    const w = await world();
    const k2 = await w.space.outline.addKeyPoint(w.idea, "P2");
    const q = { ...w.question(7), keyPoints: [w.kp, k2], form: "typed", reference: "r" } as unknown as Parameters<
      typeof answer
    >[5];
    const learner: Grade = { by: { kind: "learner" }, points: { [w.kp]: { mark: "gotIt" }, [k2]: { mark: "gotIt" } } };
    const model: Grade = {
      by: { kind: "model", provider: "openai", model: "m" },
      points: { [w.kp]: { mark: "notYet" }, [k2]: { mark: "notYet" } },
    };
    const { attempt } = await answer(
      w.space,
      await w.state(),
      DEFAULT_RULES,
      START,
      w.idea,
      q,
      { text: "x" },
      { via: "free", grades: [learner, model] },
    );
    await w.space.evidence.dispute(attempt, w.kp);
    const got = feedback(ideaIn(await w.state(), w.idea)!, q, attempt, []);
    expect(got.typed.map((p) => [p.id === w.kp ? "P1" : "P2", p.disputed])).toEqual([
      ["P1", true],
      ["P2", false],
    ]);
  });

  it("shows the grade that stands: a later model grade replaces the first, its mark, quote and summary", async () => {
    const w = await world();
    const q = { ...w.question(8), form: "typed", reference: "r" } as unknown as Parameters<typeof answer>[5];
    const words = "only the keys next to the new node move";
    const by = { kind: "model", provider: "openai", model: "m" } as const;
    const first: Grade = {
      by,
      summary: "It misses which keys move.",
      points: { [w.kp]: { mark: "notYet", missing: "which keys move" } },
    };
    const { attempt } = await answer(
      w.space,
      await w.state(),
      DEFAULT_RULES,
      START,
      w.idea,
      q,
      { text: words },
      { via: "free", grades: [first] },
    );
    await w.space.evidence.addGrade(attempt, {
      by,
      summary: "Right: you said which keys move.",
      points: { [w.kp]: { mark: "gotIt", quote: "keys next to the new node move" } },
    });
    const got = feedback(ideaIn(await w.state(), w.idea)!, q, attempt, []);
    expect(got.summary).toBe("Right: you said which keys move.");
    expect(got.typed[0]).toMatchObject({
      mark: "gotIt",
      model: { mark: "gotIt", quote: "keys next to the new node move" },
      quoteOk: true,
    });
    expect(got.typed[0]!.model).not.toHaveProperty("missing");
  });

  it(
    "says what the grader's reading counts as and whether I did say that is offered: a Mostly with words not the " +
      "learner's is Partly, disputed though both said Mostly",
    async () => {
      const w = await world();
      const q = { ...w.question(9), form: "typed", reference: "r" } as unknown as Parameters<typeof answer>[5];
      const by = { kind: "model", provider: "openai", model: "m" } as const;
      const words = "only the keys next to the new node move";
      const read = async (grades: Grade[], dispute = false) => {
        const { attempt } = await answer(
          w.space,
          await w.state(),
          DEFAULT_RULES,
          START,
          w.idea,
          q,
          { text: words },
          { via: "free", grades },
        );
        if (dispute) await w.space.evidence.dispute(attempt, w.kp);
        return feedback(ideaIn(await w.state(), w.idea)!, q, attempt, []).typed[0]!;
      };
      const learner: Grade = { by: { kind: "learner" }, points: { [w.kp]: { mark: "mostly" } } };
      const unquoted: Grade = {
        by,
        points: { [w.kp]: { mark: "mostly", quote: "every key in the ring moves along" } },
      };
      expect(await read([learner, unquoted])).toMatchObject({ grader: "partly", confirmed: false, disputable: true });
      // Credited with the learner's own words, by the grader alone: nothing is held against them.
      const quotedRight: Grade = { by, points: { [w.kp]: { mark: "gotIt", quote: "keys next to the new node move" } } };
      expect(await read([quotedRight])).toMatchObject({ grader: "gotIt", disputable: false });
      // Not credited, by the grader alone: offered, until it is disputed.
      const notYet: Grade = { by, points: { [w.kp]: { mark: "notYet" } } };
      expect(await read([notYet])).toMatchObject({ grader: "notYet", disputable: true });
      expect(await read([notYet], true)).toMatchObject({ disputable: false });
    },
  );
});
