import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { openRecord } from "../record/record";
import type { IdeaId, KeyPointId } from "../ids";
import type { Mark } from "../types";
import { DEFAULT_RULES } from "./rules";
import { asked, dismiss, mergeLevels, offerKey, offers, parseDismissed, serializeDismissed, splitLevels } from "./size";
import { learningOf } from "./index";

const DAY = 86_400_000;
const R = DEFAULT_RULES;

async function world() {
  const port = fakePort({}, { now: 1_000 * DAY });
  const record = await openRecord(port);
  const id = await record.createSpace({ title: "S" });
  const space = record.space(id);
  const [area] = (await space.outline.batch.addAreas([{ title: "A" }]))!;
  return { port, record, space, area: area!, state: () => space.state() };
}
type W = Awaited<ReturnType<typeof world>>;

let counter = 0;
/** A fresh question each time: a tap seen within 21 days is practice. */
const nextQuestion = () => `q_00000000${String(++counter).padStart(4, "0")}` as never;
const answer = (w: W, idea: IdeaId, kp: KeyPointId, mark: Mark, text = "some words here") =>
  w.space.evidence.recordAttempt({
    idea,
    keyPoints: [kp],
    question: nextQuestion(),
    prompt: "p",
    form: text === "" ? "tap" : "typed",
    answer: text === "" ? { options: [] } : { text },
    counts: "cold",
    via: "sitting",
    grades:
      text === ""
        ? [{ by: { kind: "code" }, points: { [kp]: { mark } } }]
        : [
            { by: { kind: "learner" }, points: { [kp]: { mark } } },
            { by: { kind: "model", provider: "claude-code", model: "y" }, points: { [kp]: { mark, quote: text } } },
          ],
  });

async function idea(w: W, points: number, title = "I") {
  const i = await w.space.outline.addIdea(w.area, { title, kind: "concept" });
  const kps: KeyPointId[] = [];
  for (let n = 0; n < points; n++) kps.push(await w.space.outline.addKeyPoint(i, `P${n}`));
  return { i, kps };
}

/** The idea's lesson, read: its key points start their clocks, so a later answer can count as cold. */
async function read(w: W, i: IdeaId, kps: KeyPointId[]) {
  const file = await w.space.teaching.setLesson(i, {
    opener: { kind: "hook", text: "h" },
    cards: [{ text: "c", keyPoints: kps }],
    by: { provider: "claude-code", model: "y" },
  });
  const lesson = (await w.space.teaching.lesson(i))!;
  await w.space.outline.set(i, { opened: true, progress: { lesson: file, card: lesson.cards[0]!.card } });
}

describe("when an idea is offered a split", () => {
  it("at 5 key points, not at 4", async () => {
    const w = await world();
    const four = await idea(w, 4, "four");
    expect(offers(await w.state(), R, w.port.time.now)).toEqual([]);
    await w.space.outline.addKeyPoint(four.i, "fifth");
    expect(offers(await w.state(), R, w.port.time.now)).toEqual([{ kind: "splitIdea", idea: four.i, why: "points" }]);
  });

  it(
    "when Partly on 2 points on each of the last 3 days of answers; not on 2 days, nor if the " +
      "last day had one point",
    async () => {
      // [marks of point 1, marks of point 2] for each day, one answer per point per day.
      const run = async (days: Mark[][]) => {
        const w = await world();
        const { i, kps } = await idea(w, 3);
        await read(w, i, kps);
        for (const marks of days) {
          w.port.time.now += DAY;
          for (const [n, mark] of marks.entries()) await answer(w, i, kps[n]!, mark, "");
        }
        return offers(await w.state(), R, w.port.time.now).map((o) => o.kind);
      };
      expect(
        await run([
          ["partly", "partly"],
          ["partly", "partly"],
          ["partly", "partly"],
        ]),
      ).toEqual(["splitIdea"]);
      expect(
        await run([
          ["partly", "partly"],
          ["partly", "partly"],
        ]),
      ).toEqual([]);
      expect(
        await run([
          ["partly", "partly"],
          ["partly", "partly"],
          ["partly", "gotIt"],
        ]),
      ).toEqual([]);
    },
  );
});

describe("when an idea is offered a merge", () => {
  it(
    "one point, 3 successes, no miss and short typed answers: into the idea it builds on, else " + "the one before",
    async () => {
      const w = await world();
      const first = await idea(w, 2, "first");
      const small = await idea(w, 1, "small");
      await read(w, small.i, small.kps);
      w.port.time.now += 3 * DAY;
      for (let n = 0; n < 3; n++) await answer(w, small.i, small.kps[0]!, "gotIt", "");
      // A short typed answer graded Partly: not a miss, and short.
      await answer(w, small.i, small.kps[0]!, "partly", "the ion");
      expect(offers(await w.state(), R, w.port.time.now)).toEqual([
        { kind: "mergeIdea", idea: small.i, into: first.i },
      ]);
    },
  );

  it("not with a miss, a long typed answer, or too few successes", async () => {
    for (const [text, marks] of [
      ["a long typed answer here", ["gotIt", "gotIt", "gotIt"]],
      ["ion", ["gotIt", "notYet", "gotIt", "gotIt"]],
      ["ion", ["gotIt", "gotIt"]],
    ] as const) {
      const typedLast = text;
      const w = await world();
      await idea(w, 2, "first");
      const small = await idea(w, 1, "small");
      await read(w, small.i, small.kps);
      w.port.time.now += 3 * DAY;
      for (const m of marks) {
        await answer(w, small.i, small.kps[0]!, m, "");
        w.port.time.now += 3 * DAY;
      }
      await answer(w, small.i, small.kps[0]!, "partly", typedLast);
      expect(offers(await w.state(), R, w.port.time.now)).toEqual([]);
    }
  });
});

describe("what the learner's own too big and too small come to", () => {
  const view = async (w: W, id: IdeaId) => (await w.state()).areas.flatMap((a) => a.ideas).find((x) => x.id === id)!;

  it(
    "too big: a split of an idea with two key points or more, whatever its evidence; of one " + "key point, a reason",
    async () => {
      const w = await world();
      const two = await idea(w, 2, "two");
      const one = await idea(w, 1, "one");
      expect(asked(await w.state(), await view(w, two.i), "tooBig")).toEqual({
        offer: { kind: "splitIdea", idea: two.i, why: "asked" },
      });
      expect(asked(await w.state(), await view(w, one.i), "tooBig")).toMatchObject({
        cannot: expect.stringContaining("one key point"),
      });
      // Asked for, it is never one of the offers made unasked.
      expect(offers(await w.state(), R, w.port.time.now)).toEqual([]);
    },
  );

  it(
    "too small: a merge into the neighbour size.ts picks (the idea it builds on, else the one " +
      "before, else the one after); alone, a reason",
    async () => {
      const w = await world();
      const only = await idea(w, 1, "only");
      expect(asked(await w.state(), await view(w, only.i), "tooSmall")).toMatchObject({
        cannot: expect.stringContaining("only idea in its area"),
      });
      const second = await idea(w, 1, "second");
      const third = await idea(w, 1, "third");
      expect(asked(await w.state(), await view(w, only.i), "tooSmall")).toEqual({
        offer: { kind: "mergeIdea", idea: only.i, into: second.i },
      });
      expect(asked(await w.state(), await view(w, third.i), "tooSmall")).toEqual({
        offer: { kind: "mergeIdea", idea: third.i, into: second.i },
      });
      await w.space.outline.setBuildsOn(third.i, only.i);
      expect(asked(await w.state(), await view(w, third.i), "tooSmall")).toEqual({
        offer: { kind: "mergeIdea", idea: third.i, into: only.i },
      });
    },
  );

  it("an idea waiting for its lesson to be written again gives a reason; so does a join from Unsorted", async () => {
    const w = await world();
    const two = await idea(w, 2, "two");
    expect(asked(await w.state(), { ...(await view(w, two.i)), frozen: true }, "tooBig")).toMatchObject({
      cannot: expect.stringContaining("written again"),
    });
    const state = await w.state();
    const stray = await view(w, two.i);
    const unsorted = {
      ...state,
      areas: [{ ...state.areas[0]!, id: "unsorted" as never, ideas: [stray, { ...stray, id: "i_other" as never }] }],
    };
    expect(asked(unsorted, stray, "tooSmall")).toMatchObject({ cannot: expect.stringContaining("Unsorted") });
  });

  it("a Space that cannot be changed gives a reason, not a proposal", async () => {
    const w = await world();
    const two = await idea(w, 2, "two");
    const state = { ...(await w.state()), readOnly: true };
    expect(asked(state, await view(w, two.i), "tooBig")).toHaveProperty("cannot");
  });
});

describe("a split of an area or a Space is never offered for its size", () => {
  it("40 ideas in an area and 40 areas in a Space offer nothing", async () => {
    const w = await world();
    for (let n = 0; n < 40; n++) await w.space.outline.addIdea(w.area, { title: `i${n}`, kind: "fact" });
    await w.space.outline.batch.addAreas(Array.from({ length: 40 }, (_, n) => ({ title: `a${n}` })));
    expect(offers(await w.state(), R, w.port.time.now)).toEqual([]);
  });

  it("nothing for a Space that is retired", async () => {
    const w = await world();
    await idea(w, 5);
    const state = await w.state();
    expect(offers({ ...state, status: "retired" }, R, w.port.time.now)).toEqual([]);
    expect(offers({ ...state, readOnly: true }, R, w.port.time.now)).toEqual([]);
  });
});

describe("dismissed offers", () => {
  it("come back after offerSnoozeDays; the file reads and writes whole, and a bad file is nothing", () => {
    const offer = { kind: "splitIdea", idea: "i_000000000001", why: "points" } as never;
    const d = dismiss({}, offer, 100, R);
    expect(d[offerKey(offer)]).toBe(100);
    expect(parseDismissed(serializeDismissed(d))).toEqual(d);
    for (const bad of [null, "", "{torn", "[]", "7"]) expect(parseDismissed(bad)).toEqual({});
    expect(parseDismissed('{"a":1,"b":"x"}')).toEqual({ a: 1 });
    // Old dismissals are dropped when a new one is added.
    expect(
      Object.keys(
        dismiss(d, { kind: "mergeIdea", idea: "i_000000000002", into: "i_000000000001" } as never, 100 + 31 * DAY, R),
      ),
    ).toEqual(["mergeIdea:i_000000000002"]);
  });
});

describe("what a change would do to the levels", () => {
  it("a merge into a Learned idea of a point with no evidence says it lowers", async () => {
    const w = await world();
    const target = await idea(w, 1, "target");
    await read(w, target.i, target.kps);
    // Two successes as the gap table asks (1 and 2 days), the last typed: Learned.
    for (let n = 0; n < 2; n++) {
      w.port.time.now += (n === 0 ? 1 : 2) * DAY;
      await answer(w, target.i, target.kps[0]!, "gotIt", n === 1 ? "typed words here" : "");
    }
    const small = await idea(w, 1, "small");
    const s = await w.state();
    const find = (id: IdeaId) => s.areas.flatMap((a) => a.ideas).find((x) => x.id === id)!;
    const m = mergeLevels(find(small.i), find(target.i), R, w.port.time.now);
    expect(m).toEqual({ before: "learned", after: "learning", lowers: true });
    expect(splitLevels(find(target.i), [[target.kps[0]!]], R, w.port.time.now)).toEqual(["learned"]);
    expect(learningOf(s, R, w.port.time.now).ideas.get(target.i)!.level).toBe("learned");
  });
});
