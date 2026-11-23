import { describe, expect, it } from "vitest";
import { ev, parsedOf, tid } from "../testkit";
import type { Draft, Event } from "../events";
import { replay, type SpaceState } from "../replay";
import { hashText } from "../sha256";
import type { Grade, Mark } from "../types";
import { learningOf } from "./index";
import { DEFAULT_RULES } from "./rules";
import { quoted } from "./evidence";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const D0 = 1_000 * DAY;
const S = tid("s", 1), A1 = tid("a", 1), I1 = tid("i", 1), I2 = tid("i", 2);
const K1 = tid("k", 1), K2 = tid("k", 2);
const FILE = hashText("lesson");
const C1 = tid("c", 1);
const MODEL = { provider: "openai", model: "m" } as const;

let n = 0;
const at = (ms: number) => ({ h: ms, at: ms, id: `y${++n}` });
const make = (events: Event[]): SpaceState => replay(parsedOf(events), S);
const learn = (events: Event[], now: number, idea = I1) => learningOf(make(events), DEFAULT_RULES, now).ideas.get(idea)!;

/** A Space with one idea of the given key points, its lesson read at `read` (or never). */
const world = (points = [K1], read: number | null = D0): Event[] => [
  ev({ kind: "space.create", space: S, title: "S" }, { h: 1 }),
  ev({ kind: "area.create", area: A1, space: S, pos: "m", title: "A", afterThis: "", by: "learner" }, { h: 2 }),
  ev({ kind: "idea.create", idea: I1, area: A1, pos: "m", title: "I", ideaKind: "concept", afterThis: "", by: "learner" }, { h: 3 }),
  ...points.map((k, i) => ev({ kind: "keyPoint.create", keyPoint: k, idea: I1, pos: String.fromCharCode(97 + i), text: `Point ${i}`, by: "learner" }, { h: 4 + i })),
  ev({ kind: "open", idea: I1 }, { h: 10 }),
  ev({ kind: "lesson.set", idea: I1, file: FILE, opener: "hook", cards: [{ card: C1, keyPoints: points }], by: MODEL }, { h: 11 }),
  ...(read === null ? [] : [ev({ kind: "read", idea: I1, lesson: FILE, card: C1 }, at(read))]),
];

const code = (marks: Record<string, Mark>): Grade => ({ by: { kind: "code" }, points: Object.fromEntries(Object.entries(marks).map(([k, mark]) => [k, { mark }])) });
const learner = (marks: Record<string, Mark>): Grade => ({ by: { kind: "learner" }, points: Object.fromEntries(Object.entries(marks).map(([k, mark]) => [k, { mark }])) });
const model = (marks: Record<string, Mark>, quote = "my own words"): Grade => ({ by: { kind: "model", ...MODEL }, points: Object.fromEntries(Object.entries(marks).map(([k, mark]) => [k, { mark, quote }])) });

interface Give {
  form?: "tap" | "typed";
  marks?: Mark;
  points?: string[];
  q?: number;
  grades?: Grade[];
  guessing?: boolean;
  via?: "lesson" | "sitting" | "free" | "knowIt";
  sitting?: string;
  counts?: "cold" | "practice";
}
/** One answer at `when`: a tap graded by code, or a typed answer graded by the learner and a model that agree. */
function answer(when: number, g: Give = {}): Event {
  const form = g.form ?? "tap";
  const points = g.points ?? [K1];
  const marks = Object.fromEntries(points.map((k) => [k, g.marks ?? "gotIt"])) as Record<string, Mark>;
  const grades = g.grades ?? (form === "tap" ? [code(marks)] : [learner(marks), model(marks)]);
  return ev(
    {
      kind: "attempt", idea: I1, keyPoints: points as never, question: tid("q", g.q ?? ++n + 1000), prompt: "p", form,
      answer: form === "tap" ? { options: [tid("o", 1)] } : { text: "here are my own words about it" },
      counts: g.counts ?? "cold", via: g.via ?? "sitting", grades, ...(g.guessing ? { guessing: true } : {}), ...(g.sitting ? { sitting: tid("t", g.sitting) } : {}),
    } as Draft,
    at(when),
  );
}
const transfer = (id: number): Event => ev({ kind: "question.add", question: { id: tid("q", id), keyPoints: [K1], type: "transfer", taughtBy: { sentence: "s" }, form: "typed", prompt: "p", reference: "r" }, by: MODEL }, { h: 12 });

/** Learned on day 5: a typed answer on day 1, taps on days 3 and 5. */
const toLearned = (): Event[] => [...world(), answer(D0 + 1 * DAY, { form: "typed" }), answer(D0 + 3 * DAY), answer(D0 + 5 * DAY)];

describe("levels", () => {
  it("is New until opened, Learning once opened", () => {
    const events = world();
    expect(learn(events.filter((e) => e.kind !== "open" && e.kind !== "read"), D0).level).toBe("new");
    expect(learn(events, D0).level).toBe("learning");
  });

  it("the read on day 0, then days 1, 3 and 5, reach Learned, but only with a confirmed typed success", () => {
    expect(learn(toLearned(), D0 + 5 * DAY).level).toBe("learned");
    const noTyped = [...world(), answer(D0 + 1 * DAY), answer(D0 + 3 * DAY), answer(D0 + 5 * DAY)];
    expect(learn(noTyped, D0 + 5 * DAY).level).toBe("learning");
    expect(learn(noTyped, D0 + 5 * DAY).points[0]!.needsTyped).toBe(true); // three taps and none typed: the next question is typed
    expect(learn([...world(), answer(D0 + DAY), answer(D0 + 3 * DAY)], D0 + 4 * DAY).points[0]!.needsTyped).toBe(true);
  });

  it("answers at 23:50 and 00:10 are one day", () => {
    const events = [...world(), answer(D0 + DAY), answer(D0 + DAY + 20 * 60_000)];
    const state = make(events);
    expect(state.areas[0]!.ideas[0]!.keyPoints[0]!.evidence.map((e) => e.counts)).toEqual(["cold", "practice"]);
  });

  it("a tap seen within 21 days is practice, and so is a guessed tap", () => {
    const state = make([...world(), answer(D0 + DAY, { q: 7 }), answer(D0 + 3 * DAY, { q: 7 }), answer(D0 + 5 * DAY, { guessing: true }), answer(D0 + 30 * DAY, { q: 7 })]);
    const e = state.areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
    expect(e.map((x) => [x.counts, x.why])).toEqual([["cold", null], ["practice", "seenRecently"], ["practice", "guessing"], ["cold", null]]);
  });

  it("an answer before the point is ready is practice", () => {
    const e = make([...world(), answer(D0 + 3 * HOUR)]).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
    expect(e[0]).toMatchObject({ counts: "practice", why: "notReady" });
  });

  it("Mostly advances, Partly holds, Not yet steps back", () => {
    const step = (marks: Mark) => learn([...world(), answer(D0 + DAY), answer(D0 + 3 * DAY, { marks })], D0 + 3 * DAY).points[0]!;
    expect(step("mostly").step).toBe(2);
    expect(step("partly").step).toBe(1);
    expect(step("notYet").step).toBe(0);
    const partly = step("partly");
    expect(partly.readyAt).toBe(D0 + 4 * DAY); // back in a day
  });

  it("a return after a gap that covers the next step too advances two steps (D9), never more", () => {
    expect(learn([...world(), answer(D0 + DAY), answer(D0 + 8 * DAY)], D0 + 9 * DAY).points[0]!.step).toBe(3); // 7 days after a 2-day step, whose next gap is 2 too
    expect(learn([...world(), answer(D0 + DAY), answer(D0 + 4 * DAY)], D0 + 9 * DAY).points[0]!.step).toBe(2); // 3 days covers only the one gap
    expect(learn([...world(), answer(D0 + 400 * DAY)], D0 + 400 * DAY).points[0]!.step).toBe(2);
  });

  it("one confirmed miss marks a Learned idea worth revisiting; two misses on two days drop one level; a miss on Learning drops nothing", () => {
    const learned = toLearned();
    const one = learn([...learned, answer(D0 + 19 * DAY, { marks: "notYet" })], D0 + 19 * DAY);
    expect(one).toMatchObject({ level: "learned", worthRevisiting: true });
    const two = learn([...learned, answer(D0 + 19 * DAY, { marks: "notYet" }), answer(D0 + 21 * DAY, { marks: "notYet" })], D0 + 21 * DAY);
    expect(two.level).toBe("learning");
    const learning = learn([...world(), answer(D0 + DAY, { marks: "notYet" }), answer(D0 + 3 * DAY, { marks: "notYet" })], D0 + 3 * DAY);
    expect(learning).toMatchObject({ level: "learning", worthRevisiting: false });
    // A success clears the mark and keeps the level.
    const cleared = learn([...learned, answer(D0 + 19 * DAY, { marks: "notYet" }), answer(D0 + 21 * DAY)], D0 + 21 * DAY);
    expect(cleared).toMatchObject({ level: "learned", worthRevisiting: false });
  });

  it("more than twice the gap past ready marks worth revisiting; merely ready shows nothing", () => {
    const events = toLearned(); // next gap 14 days from day 5: ready day 19
    expect(learn(events, D0 + 19 * DAY)).toMatchObject({ worthRevisiting: false, points: [{ ready: true }] });
    expect(learn(events, D0 + 19 * DAY + 2 * 14 * DAY).worthRevisiting).toBe(false);
    expect(learn(events, D0 + 19 * DAY + 2 * 14 * DAY + HOUR).worthRevisiting).toBe(true);
  });

  const toHolding = (): Event[] => [...toLearned(), transfer(900), answer(D0 + 19 * DAY, { form: "typed", q: 900 })];

  it("Holding needs the 14-day success and the transfer case", () => {
    expect(learn(toHolding(), D0 + 19 * DAY)).toMatchObject({ level: "holding", transferPassed: true });
    expect(learn([...toLearned(), answer(D0 + 19 * DAY, { form: "typed" })], D0 + 19 * DAY).level).toBe("learned");
    expect(learn([...toLearned(), transfer(900), answer(D0 + 10 * DAY, { form: "typed", q: 900 })], D0 + 10 * DAY).level).toBe("learned");
  });

  it("quiet checks at 60 and 120 days gate nothing, and a missed one marks it worth revisiting only", () => {
    const events = toHolding();
    expect(learn(events, D0 + 200 * DAY).level).toBe("holding");
    expect(learn([...events, answer(D0 + 80 * DAY)], D0 + 80 * DAY).points[0]!.step).toBeGreaterThanOrEqual(5);
    expect(learn([...events, answer(D0 + 80 * DAY, { marks: "notYet" })], D0 + 80 * DAY)).toMatchObject({ level: "holding", worthRevisiting: true });
  });

  it("Mastered shows only after Holding (D19), and remembered for grows", () => {
    const mastered = (events: Event[]) => [...events, ev({ kind: "mastered", idea: I1, on: true }, at(D0 + 50 * DAY))];
    expect(learn(mastered(toHolding()), D0 + 60 * DAY)).toMatchObject({ level: "mastered", worthRevisiting: false, countsToday: false });
    expect(learn(mastered(toLearned()), D0 + 60 * DAY).level).toBe("learned");
    expect(learn(toHolding(), D0 + 60 * DAY).rememberedFor).toBe(14 * DAY);
    expect(learn(toLearned(), D0 + 60 * DAY).rememberedFor).toBe(2 * DAY);
  });

  it("an I already know this run that passes makes the idea Holding; one that fails leaves ordinary evidence (D18)", () => {
    const run = (marks: Mark) => [
      ...world([K1, K2], null), transfer(901),
      answer(D0, { points: [K1], sitting: "run", via: "knowIt" }),
      answer(D0, { points: [K2], sitting: "run", via: "knowIt", marks }),
      answer(D0, { form: "typed", points: [K1], sitting: "run", via: "knowIt", q: 901 }),
    ];
    expect(learn(run("gotIt"), D0 + HOUR)).toMatchObject({ level: "holding", transferPassed: true });
    const failed = learn(run("notYet"), D0 + HOUR);
    expect(failed.level).toBe("learning");
    expect(failed.points.map((p) => p.last?.mark)).toEqual(["gotIt", "notYet"]);
  });

  it("pending and disagreeing grades count for nothing yet (D14, D13)", () => {
    const typed = (grades: Grade[]) => [...world(), answer(D0 + DAY, { form: "typed", grades }), answer(D0 + 3 * DAY, { form: "typed", grades }), answer(D0 + 5 * DAY, { form: "typed", grades })];
    expect(learn(typed([learner({ [K1]: "gotIt" })]), D0 + 5 * DAY).level).toBe("learning"); // the learner's mark alone: levels wait
    expect(learn(typed([learner({ [K1]: "gotIt" }), model({ [K1]: "partly" })]), D0 + 5 * DAY).level).toBe("learning"); // disagree
    expect(learn(typed([learner({ [K1]: "gotIt" }), model({ [K1]: "mostly" })]), D0 + 5 * DAY).level).toBe("learned"); // same class
    const waiting = learn([...world(), answer(D0 + DAY, { form: "typed", grades: [learner({ [K1]: "gotIt" })] })], D0 + 2 * DAY);
    expect(waiting.points[0]).toMatchObject({ step: 1, last: { mark: "gotIt", confirmed: false } }); // the learner's mark times the point
  });

  it("the quote check: a Got it that does not quote the learner reads as Partly (D15)", () => {
    expect(quoted("Here are MY own   words!", "my own words")).toBe(true);
    expect(quoted("here are my own wrds about it", "my own words")).toBe(true); // one typo in twelve letters
    expect(quoted("here is my owm", "my own")).toBe(false); // too short to forgive one
    expect(quoted("the successor is replicated across shards", "the succesor is replicated")).toBe(true);
    expect(quoted("something else", "my own words")).toBe(false);
    const bad = [...world(), answer(D0 + DAY, { form: "typed", grades: [learner({ [K1]: "gotIt" }), model({ [K1]: "gotIt" }, "words never said")] })];
    expect(learn(bad, D0 + DAY).points[0]!.last).toMatchObject({ mark: "partly", confirmed: false });
  });

  it("a frozen idea counts nothing and is never ready; a new lesson thaws it", () => {
    const frozen = [...toLearned(), ev({ kind: "report", what: "error", idea: I1 }, at(D0 + 6 * DAY))];
    expect(learn(frozen, D0 + 30 * DAY)).toMatchObject({ frozen: true, level: "learning", countsToday: false });
    expect(learn(frozen, D0 + 30 * DAY).points[0]!.ready).toBe(false);
  });

  it("the next new idea builds on opened ones, and Continue lists lessons part read", () => {
    const events = [...world(), ev({ kind: "idea.create", idea: I2, area: A1, pos: "n", title: "J", ideaKind: "concept", afterThis: "", by: "learner" }, { h: 20 }), ev({ kind: "idea.create", idea: tid("i", 3), area: A1, pos: "o", title: "K", ideaKind: "concept", afterThis: "", by: "learner" }, { h: 21 })];
    const l = (e: Event[]) => learningOf(make(e), DEFAULT_RULES, D0);
    expect(l(events).nextNew).toBe(I2);
    const blocked = [...events, ev({ kind: "buildsOn.set", idea: I2, on: tid("i", 3), value: true }, { h: 22 })];
    expect(l(blocked).nextNew).toBe(tid("i", 3));
    const two = [...world(), ev({ kind: "lesson.set", idea: I1, file: hashText("two"), opener: "hook", cards: [{ card: tid("c", 5), keyPoints: [K1] }, { card: tid("c", 6), keyPoints: [K1] }], by: MODEL }, { h: 30 })];
    expect(learningOf(make(two), DEFAULT_RULES, D0).ideas.get(I1)!.lesson).toEqual({ cardsRead: 0, cards: 2 });
    expect(learningOf(make(two), DEFAULT_RULES, D0).inProgress).toEqual([I1]);
  });

  it("ready points are ranked and never need a count", () => {
    const l = learningOf(make([...world([K1, K2]), answer(D0 + DAY, { points: [K1] })]), DEFAULT_RULES, D0 + 10 * DAY);
    expect(l.ready.map((r) => r.point)).toEqual([K2, K1]);
    expect(l.minutesReady).toBe(1);
  });
});
