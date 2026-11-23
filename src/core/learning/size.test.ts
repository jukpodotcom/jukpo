import { describe, expect, it } from "vitest";
import { fakePort } from "../fake-port";
import { openRecord } from "../record";
import type { IdeaId, KeyPointId } from "../ids";
import type { Mark } from "../types";
import { DEFAULT_RULES } from "./rules";
import { dismiss, mergeLevels, offerKey, offers, parseDismissed, serializeDismissed, splitLevels } from "./size";
import { learningOf } from "./index";

const DAY = 86_400_000;
const R = DEFAULT_RULES;

async function world() {
  const port = fakePort({}, { now: 1_000 * DAY });
  const record = await openRecord(port);
  const id = await record.createSpace({ title: "S" });
  const space = record.space(id);
  const [area] = (await space.addAreas([{ title: "A" }]))!;
  return { port, record, space, area: area!, state: () => space.state() };
}
type W = Awaited<ReturnType<typeof world>>;

let counter = 0;
/** A fresh question each time: a tap seen within 21 days is practice. */
const nextQuestion = () => `q_00000000${String(++counter).padStart(4, "0")}` as never;
const answer = (w: W, idea: IdeaId, kp: KeyPointId, mark: Mark, text = "some words here") =>
  w.space.recordAttempt({
    idea, keyPoints: [kp], question: nextQuestion(), prompt: "p", form: text === "" ? "tap" : "typed", answer: text === "" ? { options: [] } : { text }, counts: "cold", via: "sitting",
    grades: text === "" ? [{ by: { kind: "code" }, points: { [kp]: { mark } } }] : [{ by: { kind: "learner" }, points: { [kp]: { mark } } }, { by: { kind: "model", provider: "claude-code", model: "y" }, points: { [kp]: { mark, quote: text } } }],
  });

async function idea(w: W, points: number, title = "I") {
  const i = await w.space.addIdea(w.area, { title, kind: "concept" });
  const kps: KeyPointId[] = [];
  for (let n = 0; n < points; n++) kps.push(await w.space.addKeyPoint(i, `P${n}`));
  return { i, kps };
}

/** The idea's lesson, read: its key points start their clocks, so a later answer can count as cold. */
async function read(w: W, i: IdeaId, kps: KeyPointId[]) {
  const file = await w.space.setLesson(i, { opener: { kind: "hook", text: "h" }, cards: [{ text: "c", keyPoints: kps }], by: { provider: "claude-code", model: "y" } });
  const lesson = (await w.space.lesson(i))!;
  await w.space.set(i, { opened: true, progress: { lesson: file, card: lesson.cards[0]!.card } });
}

describe("when an idea is offered a split", () => {
  it("at 5 key points, not at 4", async () => {
    const w = await world();
    const four = await idea(w, 4, "four");
    expect(offers(await w.state(), R, w.port.time.now)).toEqual([]);
    await w.space.addKeyPoint(four.i, "fifth");
    expect(offers(await w.state(), R, w.port.time.now)).toEqual([{ kind: "splitIdea", idea: four.i, why: "points" }]);
  });

  it("when Partly on 2 points on each of the last 3 days of answers; not on 2 days, nor if the last day had one point", async () => {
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
    expect(await run([["partly", "partly"], ["partly", "partly"], ["partly", "partly"]])).toEqual(["splitIdea"]);
    expect(await run([["partly", "partly"], ["partly", "partly"]])).toEqual([]);
    expect(await run([["partly", "partly"], ["partly", "partly"], ["partly", "gotIt"]])).toEqual([]);
  });
});

describe("when an idea is offered a merge", () => {
  it("one point, 3 successes, no miss and short typed answers: into the idea it builds on, else the one before", async () => {
    const w = await world();
    const first = await idea(w, 2, "first");
    const small = await idea(w, 1, "small");
    await read(w, small.i, small.kps);
    w.port.time.now += 3 * DAY;
    for (let n = 0; n < 3; n++) await answer(w, small.i, small.kps[0]!, "gotIt", "");
    // A one-word typed answer fails the quote check (so it is Partly, not a miss), and is short.
    await answer(w, small.i, small.kps[0]!, "gotIt", "the ion");
    expect(offers(await w.state(), R, w.port.time.now)).toEqual([{ kind: "mergeIdea", idea: small.i, into: first.i }]);
  });

  it("not with a miss, a long typed answer, or too few successes", async () => {
    for (const [text, marks] of [["a long typed answer here", ["gotIt", "gotIt", "gotIt"]], ["ion", ["gotIt", "notYet", "gotIt", "gotIt"]], ["ion", ["gotIt", "gotIt"]]] as const) {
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
      await answer(w, small.i, small.kps[0]!, "gotIt", typedLast);
      expect(offers(await w.state(), R, w.port.time.now)).toEqual([]);
    }
  });
});

describe("when an area and a Space are offered a split", () => {
  it("an area of more than 8 ideas, a Space of more than 15 areas", async () => {
    const w = await world();
    for (let n = 0; n < 8; n++) await w.space.addIdea(w.area, { title: `i${n}`, kind: "fact" });
    expect(offers(await w.state(), R, w.port.time.now)).toEqual([]);
    await w.space.addIdea(w.area, { title: "ninth", kind: "fact" });
    expect(offers(await w.state(), R, w.port.time.now)).toEqual([{ kind: "splitArea", area: w.area }]);
    await w.space.addAreas(Array.from({ length: 14 }, (_, n) => ({ title: `a${n}` })));
    expect(offers(await w.state(), R, w.port.time.now).map((o) => o.kind)).toEqual(["splitArea"]); // 15 areas
    await w.space.addAreas([{ title: "sixteenth" }]);
    expect(offers(await w.state(), R, w.port.time.now).map((o) => o.kind)).toEqual(["splitArea", "splitSpace"]);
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
    const offer = { kind: "splitArea", area: "a_000000000001" } as never;
    const d = dismiss({}, offer, 100, R);
    expect(d[offerKey(offer)]).toBe(100);
    expect(parseDismissed(serializeDismissed(d))).toEqual(d);
    for (const bad of [null, "", "{torn", "[]", "7"]) expect(parseDismissed(bad)).toEqual({});
    expect(parseDismissed('{"a":1,"b":"x"}')).toEqual({ a: 1 });
    // Old dismissals are dropped when a new one is added.
    expect(Object.keys(dismiss(d, { kind: "splitSpace", space: "s_000000000001" } as never, 100 + 31 * DAY, R))).toEqual(["splitSpace:s_000000000001"]);
  });
});

describe("what a change would do to the levels", () => {
  it("a merge into a Learned idea of a point with no evidence says it lowers", async () => {
    const w = await world();
    const target = await idea(w, 1, "target");
    await read(w, target.i, target.kps);
    // Three successes as the gap table asks (1, 2 and 2 days), the last typed: Learned.
    for (let n = 0; n < 3; n++) {
      w.port.time.now += (n === 0 ? 1 : 2) * DAY;
      await answer(w, target.i, target.kps[0]!, "gotIt", n === 2 ? "typed words here" : "");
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
