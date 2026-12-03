import { describe, expect, it } from "vitest";
import { ev, parsedOf, tid } from "../testing/testkit";
import type { Draft, Event } from "../record/events";
import { replay, type SpaceState } from "../record/replay";
import { hashText } from "../record/sha256";
import type { Grade, Mark } from "../types";
import { learningOf } from "./index";
import { DEFAULT_RULES } from "./rules";
import { quoted } from "./evidence";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const D0 = 1_000 * DAY;
const S = tid("s", 1),
  A1 = tid("a", 1),
  I1 = tid("i", 1),
  I2 = tid("i", 2);
const K1 = tid("k", 1),
  K2 = tid("k", 2);
const FILE = hashText("lesson");
const C1 = tid("c", 1);
const MODEL = { provider: "openai", model: "m" } as const;

let n = 0;
const at = (ms: number) => ({ h: ms, at: ms, id: `y${++n}` });
const make = (events: Event[]): SpaceState => replay(parsedOf(events), S);
const learn = (events: Event[], now: number, idea = I1) =>
  learningOf(make(events), DEFAULT_RULES, now).ideas.get(idea)!;

/** A Space with one idea of the given key points, its lesson read at `read` (or never). */
const world = (points = [K1], read: number | null = D0): Event[] => [
  ev({ kind: "space.create", space: S, title: "S" }, { h: 1 }),
  ev({ kind: "area.create", area: A1, space: S, pos: "m", title: "A", afterThis: "", by: "learner" }, { h: 2 }),
  ev(
    {
      kind: "idea.create",
      idea: I1,
      area: A1,
      pos: "m",
      title: "I",
      ideaKind: "concept",
      afterThis: "",
      by: "learner",
    },
    { h: 3 },
  ),
  ...points.map((k, i) =>
    ev(
      {
        kind: "keyPoint.create",
        keyPoint: k,
        idea: I1,
        pos: String.fromCharCode(97 + i),
        text: `Point ${i}`,
        by: "learner",
      },
      { h: 4 + i },
    ),
  ),
  ev({ kind: "open", idea: I1 }, { h: 10 }),
  ev(
    { kind: "lesson.set", idea: I1, file: FILE, opener: "hook", cards: [{ card: C1, keyPoints: points }], by: MODEL },
    { h: 11 },
  ),
  ...(read === null ? [] : [ev({ kind: "read", idea: I1, lesson: FILE, card: C1 }, at(read))]),
];

const code = (marks: Record<string, Mark>): Grade => ({
  by: { kind: "code" },
  points: Object.fromEntries(Object.entries(marks).map(([k, mark]) => [k, { mark }])),
});
const learner = (marks: Record<string, Mark | "untested">): Grade => ({
  by: { kind: "learner" },
  points: Object.fromEntries(Object.entries(marks).map(([k, mark]) => [k, { mark }])),
});
const model = (marks: Record<string, Mark | "untested">, quote = "my own words"): Grade => ({
  by: { kind: "model", ...MODEL },
  points: Object.fromEntries(Object.entries(marks).map(([k, mark]) => [k, { mark, quote }])),
});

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
  why?: string;
  id?: string;
  dev?: string;
  idea?: string;
}
/** One answer at `when`: a tap graded by code, or a typed answer graded by the learner and a model that agree. */
function answer(when: number, g: Give = {}): Event {
  const form = g.form ?? "tap";
  const points = g.points ?? [K1];
  const marks = Object.fromEntries(points.map((k) => [k, g.marks ?? "gotIt"])) as Record<string, Mark>;
  const grades = g.grades ?? (form === "tap" ? [code(marks)] : [learner(marks), model(marks)]);
  return ev(
    {
      kind: "attempt",
      idea: (g.idea ?? I1) as never,
      keyPoints: points as never,
      question: tid("q", g.q ?? ++n + 1000),
      prompt: "p",
      form,
      answer: form === "tap" ? { options: [tid("o", 1)] } : { text: "here are my own words about it" },
      counts: g.counts ?? "cold",
      ...(g.why ? { why: g.why } : {}),
      via: g.via ?? "sitting",
      grades,
      ...(g.guessing ? { guessing: true } : {}),
      ...(g.sitting ? { sitting: tid("t", g.sitting) } : {}),
    } as Draft,
    { ...at(when), ...(g.dev ? { dev: g.dev } : {}), ...(g.id ? { id: g.id } : {}) },
  );
}
const transfer = (id: number): Event =>
  ev(
    {
      kind: "question.add",
      question: {
        id: tid("q", id),
        keyPoints: [K1],
        asks: "transfer",
        taughtBy: { sentence: "s" },
        form: "typed",
        prompt: "p",
        reference: "r",
      },
      by: MODEL,
    },
    { h: 12 },
  );

/** Learned on day 3, on schedule: a typed answer on day 1, a tap on day 3 (two days after the first). */
const toLearned = (): Event[] => [...world(), answer(D0 + 1 * DAY, { form: "typed" }), answer(D0 + 3 * DAY)];

describe("levels", () => {
  it("is New until opened, Learning once opened", () => {
    const events = world();
    expect(
      learn(
        events.filter((e) => e.kind !== "open" && e.kind !== "read"),
        D0,
      ).level,
    ).toBe("new");
    expect(learn(events, D0).level).toBe("learning");
  });

  it("the read on day 0, then days 1 and 3, reach Learned on schedule, but only with a confirmed typed success", () => {
    expect(learn(toLearned(), D0 + 3 * DAY).level).toBe("learned");
    const noTyped = [...world(), answer(D0 + 1 * DAY), answer(D0 + 3 * DAY)];
    expect(learn(noTyped, D0 + 3 * DAY).level).toBe("learning");
    // two taps and none typed: the next question is typed
    expect(learn(noTyped, D0 + 3 * DAY).points[0]!.needsTyped).toBe(true);
    expect(learn([...world(), answer(D0 + DAY)], D0 + 2 * DAY).points[0]!.needsTyped).toBe(true);
  });

  it("Learned needs a success that survived the 2-day gap; a success after a short survived gap keeps the step", () => {
    // A look at the point on day 2 (an answer, even one that is practice) is an exposure: day 3's recall survived half
    // a day.
    const e = [
      ...world(),
      answer(D0 + DAY, { form: "typed" }),
      answer(D0 + 2 * DAY + 12 * HOUR, { counts: "practice", why: "notesOpen" }),
      answer(D0 + 3 * DAY),
    ];
    const ev3 = make(e).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
    expect(ev3.map((x) => [x.counts, x.survived])).toEqual([
      ["cold", DAY],
      ["practice", DAY + 12 * HOUR],
      ["cold", 12 * HOUR],
    ]);
    const s = learn(e, D0 + 3 * DAY);
    expect(s.level).toBe("learning");
    // no advance, no step back: the same 2-day gap
    expect(s.points[0]).toMatchObject({ step: 1, readyAt: D0 + 3 * DAY + 40 * HOUR });
  });

  it("the transfer case is asked once the point's last exposure is the Holding gap behind, until one is passed", () => {
    expect(learn(world(), D0).points[0]!.needsTransfer).toBe(false);
    expect(learn([...world(), answer(D0 + DAY, { form: "typed" })], D0 + DAY).points[0]!.needsTransfer).toBe(false);
    expect(learn(toLearned(), D0 + 5 * DAY).points[0]!.needsTransfer).toBe(false);
    expect(learn(toLearned(), D0 + 17 * DAY).points[0]!.needsTransfer).toBe(true);
    // A Learning idea that comes back late is asked it too, on the visit that first meets the gap.
    expect(learn([...world(), answer(D0 + DAY)], D0 + 22 * DAY).points[0]!.needsTransfer).toBe(true);
    const passed = [...toLearned(), transfer(900), answer(D0 + 20 * DAY, { form: "typed", q: 900 })];
    expect(learn(passed, D0 + 21 * DAY).transferPassed).toBe(true);
    expect(learn(passed, D0 + 21 * DAY).points[0]!.needsTransfer).toBe(false);
  });

  it("keeps a question of a type this version does not know out of the bank, and never counts it a transfer", () => {
    const later = transfer(901);
    if (later.kind !== "question.add") throw new Error("a question");
    const unknown: Event = { ...later, question: { ...later.question, id: tid("q", 902), asks: "someLaterType" } };
    const state = make([...world(), transfer(900), unknown]);
    expect(state.areas[0]!.ideas[0]!.keyPoints[0]!.bank.map((q) => q.id)).toEqual([tid("q", 900)]);
  });

  it("answers at 23:50 and 00:10 are one day", () => {
    const events = [...world(), answer(D0 + DAY), answer(D0 + DAY + 20 * 60_000)];
    const state = make(events);
    expect(state.areas[0]!.ideas[0]!.keyPoints[0]!.evidence.map((e) => e.counts)).toEqual(["cold", "practice"]);
  });

  it("a tap seen within 21 days is practice, and so is a guessed tap", () => {
    const state = make([
      ...world(),
      answer(D0 + DAY, { q: 7 }),
      answer(D0 + 3 * DAY, { q: 7 }),
      answer(D0 + 5 * DAY, { guessing: true }),
      answer(D0 + 30 * DAY, { q: 7 }),
    ]);
    const e = state.areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
    expect(e.map((x) => [x.counts, x.why])).toEqual([
      ["cold", null],
      ["practice", "seenRecently"],
      ["practice", "guessing"],
      ["cold", null],
    ]);
  });

  it(
    "an early first answer of the day counts for the gap it survived: a success keeps the step " +
      "and does not postpone the return",
    () => {
      // Day 1 right (step 1, back after the 2-day gap: day 2, 16:00); day 2, 08:00 is early but the first that day:
      // cold.
      const e = [...world(), answer(D0 + DAY, { form: "typed" }), answer(D0 + 2 * DAY + 8 * HOUR)];
      const ev = make(e).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
      expect(ev.map((x) => [x.counts, x.why, x.survived])).toEqual([
        ["cold", null, DAY],
        ["cold", null, DAY + 8 * HOUR],
      ]);
      // Two successes, one typed, but none survived the 2-day gap: not Learned; the step and its return are as they
      // were.
      const s = learn(e, D0 + 2 * DAY + 9 * HOUR);
      expect(s.level).toBe("learning");
      expect(s.points[0]).toMatchObject({ step: 1, readyAt: D0 + DAY + 40 * HOUR });
    },
  );

  it("an early Not yet is a real miss: it steps back and comes back after a retry", () => {
    const e = [
      ...world(),
      answer(D0 + DAY),
      answer(D0 + 3 * DAY),
      answer(D0 + 3 * DAY + 20 * HOUR, { marks: "notYet" }),
    ];
    const ev = make(e).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
    expect(ev.at(-1)).toMatchObject({ counts: "cold" });
    expect(learn(e, D0 + 4 * DAY).points[0]).toMatchObject({ step: 1, readyAt: D0 + 3 * DAY + 20 * HOUR + 16 * HOUR });
  });

  it("Mostly advances, Partly holds, Not yet steps back", () => {
    const step = (marks: Mark) =>
      learn([...world(), answer(D0 + DAY), answer(D0 + 3 * DAY, { marks })], D0 + 3 * DAY).points[0]!;
    expect(step("mostly").step).toBe(2);
    expect(step("partly").step).toBe(1);
    expect(step("notYet").step).toBe(0);
    const partly = step("partly");
    expect(partly.readyAt).toBe(D0 + 3 * DAY + 16 * HOUR); // back in a day: the 16 hours a day is
  });

  it("a late return is credited with the gaps it survived, up to Holding's step; past it, one step at a time", () => {
    expect(
      learn([...world(), answer(D0 + DAY), answer(D0 + 22 * DAY, { form: "typed" })], D0 + 22 * DAY).points[0]!.step,
    ).toBe(2);
    expect(
      learn([...world(), answer(D0 + DAY), answer(D0 + 3 * DAY), answer(D0 + 60 * DAY)], D0 + 60 * DAY).points[0]!.step,
    ).toBe(3);
  });

  it("one success, however late or unconfirmed, never puts a point at the 14-day step before Learned", () => {
    const late = learn([...world(), answer(D0 + 400 * DAY)], D0 + 400 * DAY).points[0]!;
    expect(late.step).toBe(1);
    const unconfirmed = learn(
      [...world(), answer(D0 + 20 * DAY, { form: "typed", grades: [learner({ [K1]: "gotIt" })] })],
      D0 + 20 * DAY,
    );
    expect(unconfirmed).toMatchObject({ level: "learning", points: [{ step: 1, readyAt: D0 + 20 * DAY + 40 * HOUR }] });
  });

  it(
    "one confirmed miss marks a Learned idea worth revisiting; two misses on two days drop one " +
      "level; a miss on Learning drops nothing",
    () => {
      const learned = toLearned();
      const one = learn([...learned, answer(D0 + 19 * DAY, { marks: "notYet" })], D0 + 19 * DAY);
      expect(one).toMatchObject({ level: "learned", worthRevisiting: true });
      const two = learn(
        [...learned, answer(D0 + 19 * DAY, { marks: "notYet" }), answer(D0 + 21 * DAY, { marks: "notYet" })],
        D0 + 21 * DAY,
      );
      expect(two.level).toBe("learning");
      const learning = learn(
        [...world(), answer(D0 + DAY, { marks: "notYet" }), answer(D0 + 3 * DAY, { marks: "notYet" })],
        D0 + 3 * DAY,
      );
      expect(learning).toMatchObject({ level: "learning", worthRevisiting: false });
      // A success clears the mark and keeps the level.
      const cleared = learn(
        [...learned, answer(D0 + 19 * DAY, { marks: "notYet" }), answer(D0 + 21 * DAY)],
        D0 + 21 * DAY,
      );
      expect(cleared).toMatchObject({ level: "learned", worthRevisiting: false });
    },
  );

  it("more than twice the gap past ready marks worth revisiting; merely ready shows nothing", () => {
    const events = toLearned(); // the next gap is 14 days from day 3
    const ready = learn(events, D0 + 30 * DAY).points[0]!.readyAt!;
    expect(learn(events, ready)).toMatchObject({ worthRevisiting: false, points: [{ ready: true }] });
    expect(learn(events, ready + 2 * 14 * DAY).worthRevisiting).toBe(false);
    expect(learn(events, ready + 2 * 14 * DAY + HOUR).worthRevisiting).toBe(true);
  });

  const toHolding = (): Event[] => [...toLearned(), transfer(900), answer(D0 + 19 * DAY, { form: "typed", q: 900 })];

  it("Holding needs the 14-day success and the transfer case", () => {
    expect(learn(toHolding(), D0 + 19 * DAY)).toMatchObject({ level: "holding", transferPassed: true });
    expect(learn([...toLearned(), answer(D0 + 19 * DAY, { form: "typed" })], D0 + 19 * DAY).level).toBe("learned");
    expect(
      learn([...toLearned(), transfer(900), answer(D0 + 10 * DAY, { form: "typed", q: 900 })], D0 + 10 * DAY).level,
    ).toBe("learned");
  });

  it("Holding needs every target of a key point passed cold, and a lesson written afresh never takes it away", () => {
    const target = (g: number, file = FILE) =>
      ev(
        {
          kind: "target.create",
          target: tid("g", g),
          keyPoint: K1,
          pos: String.fromCharCode(96 + g),
          content: "term",
          claim: `T${g}`,
          taughtBy: { sentence: "s" },
          shows: [],
          lesson: file,
        },
        { h: 12 },
      );
    const asked = (g: number) =>
      ev(
        {
          kind: "question.add",
          question: {
            id: tid("q", g),
            keyPoints: [K1],
            asks: "recall",
            target: tid("g", g),
            taughtBy: { sentence: "s" },
            form: "typed",
            prompt: `p${g}`,
            reference: "r",
          },
          by: MODEL,
          lesson: FILE,
        },
        { h: 12 },
      );
    const deep = [...toHolding(), ...[1, 2, 3].flatMap((g) => [target(g), asked(g)])];
    // Every other condition is met, but no target has been passed.
    expect(learn(deep, D0 + 19 * DAY).level).toBe("learned");
    const first = [
      ...deep,
      answer(D0 + 20 * DAY, { form: "typed", q: 1 }),
      answer(D0 + 21 * DAY, { form: "typed", q: 2 }),
    ];
    expect(learn(first, D0 + 21 * DAY).level).toBe("learned");
    // A practice answer on the last target does not count; a cold one does.
    expect(
      learn([...first, answer(D0 + 22 * DAY, { form: "typed", q: 3, counts: "practice" })], D0 + 22 * DAY).level,
    ).toBe("learned");
    const all = [...first, answer(D0 + 22 * DAY, { form: "typed", q: 3 })];
    expect(learn(all, D0 + 22 * DAY).level).toBe("holding");
    // A new lesson with a target never passed: the first lesson's are, so Holding stays.
    const FILE2 = hashText("lesson two");
    const again = [
      ...all,
      ev(
        {
          kind: "lesson.set",
          idea: I1,
          file: FILE2,
          opener: "hook",
          cards: [{ card: C1, keyPoints: [K1] }],
          by: MODEL,
        },
        at(D0 + 23 * DAY),
      ),
      { ...target(4, FILE2), h: [D0 + 23 * DAY, 1] as [number, number] },
    ];
    expect(learn(again, D0 + 24 * DAY).level).toBe("holding");
  });

  it("quiet checks at 60 and 120 days gate nothing, and a missed one marks it worth revisiting only", () => {
    const events = toHolding();
    expect(learn(events, D0 + 200 * DAY).level).toBe("holding");
    // the 120-day gap, the table's last
    expect(learn([...events, answer(D0 + 80 * DAY)], D0 + 80 * DAY).points[0]!.step).toBe(4);
    expect(learn([...events, answer(D0 + 80 * DAY, { marks: "notYet" })], D0 + 80 * DAY)).toMatchObject({
      level: "holding",
      worthRevisiting: true,
    });
  });

  it("Mastered shows only after Holding, and remembered for grows", () => {
    const mastered = (events: Event[]) => [...events, ev({ kind: "mastered", idea: I1, on: true }, at(D0 + 50 * DAY))];
    expect(learn(mastered(toHolding()), D0 + 60 * DAY)).toMatchObject({
      level: "mastered",
      worthRevisiting: false,
      countsToday: false,
    });
    expect(learn(mastered(toLearned()), D0 + 60 * DAY).level).toBe("learned");
    expect(learn(toHolding(), D0 + 60 * DAY).rememberedFor).toBe(16 * DAY); // day 19's recall, 16 days after day 3's
    expect(learn(toLearned(), D0 + 60 * DAY).rememberedFor).toBe(2 * DAY);
  });

  it("an I already know this run that passes makes the idea Holding; one that fails leaves ordinary evidence", () => {
    const run = (marks: Mark) => [
      ...world([K1, K2], null),
      transfer(901),
      answer(D0, { points: [K1], sitting: "run", via: "knowIt" }),
      answer(D0, { points: [K2], sitting: "run", via: "knowIt", marks }),
      answer(D0, { form: "typed", points: [K1], sitting: "run", via: "knowIt", q: 901 }),
    ];
    expect(learn(run("gotIt"), D0 + HOUR)).toMatchObject({ level: "holding", transferPassed: true });
    const failed = learn(run("notYet"), D0 + HOUR);
    expect(failed.level).toBe("learning");
    expect(failed.points.map((p) => p.last?.mark)).toEqual(["gotIt", "notYet"]);
  });

  it("pending and disagreeing grades count for nothing yet", () => {
    const typed = (grades: Grade[]) => [
      ...world(),
      answer(D0 + DAY, { form: "typed", grades }),
      answer(D0 + 3 * DAY, { form: "typed", grades }),
      answer(D0 + 5 * DAY, { form: "typed", grades }),
    ];
    // the learner's mark alone: levels wait
    expect(learn(typed([learner({ [K1]: "gotIt" })]), D0 + 5 * DAY).level).toBe("learning");
    // disagree
    expect(learn(typed([learner({ [K1]: "gotIt" }), model({ [K1]: "partly" })]), D0 + 5 * DAY).level).toBe("learning");
    // same class
    expect(learn(typed([learner({ [K1]: "gotIt" }), model({ [K1]: "mostly" })]), D0 + 5 * DAY).level).toBe("learned");
    const waiting = learn(
      [...world(), answer(D0 + DAY, { form: "typed", grades: [learner({ [K1]: "gotIt" })] })],
      D0 + 2 * DAY,
    );
    // the learner's mark times the point
    expect(waiting.points[0]).toMatchObject({ step: 1, last: { mark: "gotIt", confirmed: false } });
  });

  it("the quote check: a Got it that does not quote the learner reads as Partly", () => {
    expect(quoted("Here are MY own   words!", "my own words")).toBe(true);
    expect(quoted("here are my own wrds about it", "my own words")).toBe(true); // one typo in twelve letters
    expect(quoted("here is my owm", "my own")).toBe(false); // too short to forgive one
    expect(quoted("the successor is replicated across shards", "the succesor is replicated")).toBe(true);
    expect(quoted("something else", "my own words")).toBe(false);
    // A short answer quoted whole is its own evidence (the grader may quote any of it); a short piece of a longer one
    // is not.
    expect(quoted("return 0", "return 0")).toBe(true);
    expect(quoted("  Return 0; ", "return 0")).toBe(true);
    expect(quoted("x = 1\nreturn 0", "return 0")).toBe(false);
    expect(quoted("", "")).toBe(false);
    const bad = [
      ...world(),
      answer(D0 + DAY, {
        form: "typed",
        grades: [learner({ [K1]: "gotIt" }), model({ [K1]: "gotIt" }, "words never said")],
      }),
    ];
    expect(learn(bad, D0 + DAY).points[0]!.last).toMatchObject({ mark: "partly", confirmed: false });
  });

  it("a frozen idea keeps the level it stood at, is never ready, and counts nothing given while frozen", () => {
    const frozen = [
      ...toLearned(),
      ev({ kind: "report", what: "error", idea: I1, card: C1 } as never, at(D0 + 6 * DAY)),
    ];
    expect(learn(frozen, D0 + 30 * DAY)).toMatchObject({
      frozen: true,
      level: "learned",
      countsToday: false,
      points: [{ ready: false }],
    });
    // A device that had not seen the report claims cold; it is practice, and stays so after a new lesson.
    const during = answer(D0 + 19 * DAY, { dev: "b", id: "late" });
    const relesson = ev(
      {
        kind: "lesson.set",
        idea: I1,
        file: hashText("two"),
        opener: "hook",
        cards: [{ card: C1, keyPoints: [K1] }],
        by: MODEL,
      },
      at(D0 + 25 * DAY),
    );
    const verdicts = (e: Event[]) => make(e).areas[0]!.ideas[0]!.keyPoints[0]!.evidence.map((x) => x.counts);
    expect(verdicts([...frozen, during])).toEqual(["cold", "cold", "practice"]);
    expect(verdicts([...frozen, during, relesson])).toEqual(["cold", "cold", "practice"]);
    expect(learn([...frozen, during, relesson], D0 + 30 * DAY).frozen).toBe(false);
  });

  it("the next new idea builds on opened ones, and Continue lists lessons part read", () => {
    const events = [
      ...world(),
      ev(
        {
          kind: "idea.create",
          idea: I2,
          area: A1,
          pos: "n",
          title: "J",
          ideaKind: "concept",
          afterThis: "",
          by: "learner",
        },
        { h: 20 },
      ),
      ev(
        {
          kind: "idea.create",
          idea: tid("i", 3),
          area: A1,
          pos: "o",
          title: "K",
          ideaKind: "concept",
          afterThis: "",
          by: "learner",
        },
        { h: 21 },
      ),
    ];
    const l = (e: Event[]) => learningOf(make(e), DEFAULT_RULES, D0);
    expect(l(events).nextNew).toBe(I2);
    const blocked = [...events, ev({ kind: "buildsOn.set", idea: I2, on: tid("i", 3), value: true }, { h: 22 })];
    expect(l(blocked).nextNew).toBe(tid("i", 3));
    const two = [
      ...world(),
      ev(
        {
          kind: "lesson.set",
          idea: I1,
          file: hashText("two"),
          opener: "hook",
          cards: [
            { card: tid("c", 5), keyPoints: [K1] },
            { card: tid("c", 6), keyPoints: [K1] },
          ],
          by: MODEL,
        },
        { h: 30 },
      ),
    ];
    expect(learningOf(make(two), DEFAULT_RULES, D0).ideas.get(I1)!.lesson).toEqual({ cardsRead: 0, cards: 2 });
    expect(learningOf(make(two), DEFAULT_RULES, D0).inProgress).toEqual([I1]);
  });

  it("where the learner is: the first idea in order not finished — a lesson part read, else the next new idea", () => {
    const later = ev(
      {
        kind: "idea.create",
        idea: I2,
        area: A1,
        pos: "n",
        title: "J",
        ideaKind: "concept",
        afterThis: "",
        by: "learner",
      },
      { h: 20 },
    );
    const two = [
      ...world(),
      later,
      ev(
        {
          kind: "lesson.set",
          idea: I1,
          file: hashText("two"),
          opener: "hook",
          cards: [
            { card: tid("c", 5), keyPoints: [K1] },
            { card: tid("c", 6), keyPoints: [K1] },
          ],
          by: MODEL,
        },
        { h: 30 },
      ),
    ];
    // Nothing of the new lesson read: the earlier idea is not part read, so the place is the next new idea.
    expect(learningOf(make(two), DEFAULT_RULES, D0).here).toBe(I2);
    // One card of two read: the earlier idea is where the learner is, before the new one.
    const partly = [
      ...two,
      ev({ kind: "read", idea: I1, lesson: hashText("two"), card: tid("c", 5) } as never, { h: 31 }),
    ];
    expect(learningOf(make(partly), DEFAULT_RULES, D0).here).toBe(I1);
  });

  it("ready points are ranked and never need a count", () => {
    const l = learningOf(make([...world([K1, K2]), answer(D0 + DAY, { points: [K1] })]), DEFAULT_RULES, D0 + 10 * DAY);
    expect(l.ready.map((r) => r.point)).toEqual([K2, K1]);
  });
});

describe("Holding by steady practice", () => {
  // Learned needs one success across the 2-day gap (day 1 typed, day 3); after that the learner practises every few
  // days, so no 14-day gap ever opens.
  const days = (list: number[]): Event[] => list.map((d, i) => answer(D0 + d * DAY, i === 0 ? { form: "typed" } : {}));
  const withTransfer = (e: Event[], day: number): Event[] => [
    ...e,
    transfer(900),
    answer(D0 + day * DAY, { form: "typed", q: 900 }),
  ];

  it(
    "five successes on days of their own, the first and last 21 days apart, reach Holding with " +
      "the transfer case, and not without it",
    () => {
      const e = [...world(), ...days([1, 3, 5, 8, 15, 18, 22])];
      expect(learn(e, D0 + 22 * DAY).level).toBe("learned");
      expect(learn(withTransfer(e, 12), D0 + 22 * DAY).level).toBe("holding");
      // One day sooner, the run's span is short of 21 days.
      expect(learn(withTransfer([...world(), ...days([1, 3, 5, 8, 15, 18, 21])], 12), D0 + 21 * DAY + 1).level).toBe(
        "learned",
      );
      // It is remembered for the longest gap it actually survived (the transfer case on day 12 is an answer on it too):
      // four days.
      expect(learn(withTransfer(e, 12), D0 + 22 * DAY).rememberedFor).toBe(4 * DAY);
    },
  );

  it("a learner who practises every day is Learned on the third day, though no 2-day gap ever opened", () => {
    const e = [...world(), ...days([1, 2])];
    expect(learn(e, D0 + 2 * DAY).level).toBe("learning");
    expect(learn([...e, answer(D0 + 3 * DAY)], D0 + 3 * DAY).level).toBe("learned");
    // And Holding by the same habit: every day for three weeks, with the transfer case.
    const daily = [...world(), ...days(Array.from({ length: 22 }, (_, i) => i + 1))];
    expect(learn(withTransfer(daily, 22.9), D0 + 23 * DAY).level).toBe("holding");
  });

  it("four successes are not enough, however far apart", () => {
    // Days 1, 3, 12 (the transfer case) and 23.
    expect(learn(withTransfer([...world(), ...days([1, 3, 23])], 12), D0 + 23 * DAY).level).toBe("learned");
  });

  it("five successes within ten days are not enough", () => {
    expect(learn(withTransfer([...world(), ...days([1, 3, 5, 7, 9, 10])], 6), D0 + 10 * DAY).level).toBe("learned");
  });

  it("a Not yet starts the run again; Partly does not break it", () => {
    const missed = [
      ...world(),
      ...days([1, 3, 5, 8, 11]),
      answer(D0 + 13 * DAY, { marks: "notYet" }),
      ...[14, 17, 20, 23].map((d) => answer(D0 + d * DAY)),
    ];
    expect(learn(withTransfer(missed, 12), D0 + 23 * DAY).level).toBe("learned");
    const later = [...missed, ...[26, 29, 35].map((d) => answer(D0 + d * DAY))];
    expect(learn(withTransfer(later, 12), D0 + 35 * DAY).level).toBe("holding");
    const partly = [
      ...world(),
      ...days([1, 3, 5, 8]),
      answer(D0 + 10 * DAY, { marks: "partly" }),
      answer(D0 + 15 * DAY),
      answer(D0 + 22 * DAY),
    ];
    expect(learn(withTransfer(partly, 12), D0 + 22 * DAY).level).toBe("holding");
  });

  it("asks the transfer case once the run is one success short of its route", () => {
    const e = [...world(), ...days([1, 3, 5, 10])];
    expect(learn(e, D0 + 15 * DAY).points[0]!.needsTransfer).toBe(false);
    // Four successes, the first 21 days back, the last exposure less than 14: the next success would meet the route.
    expect(learn(e, D0 + 22 * DAY).points[0]!.needsTransfer).toBe(true);
  });
});

describe("the review's cases", () => {
  const toHolding = (): Event[] => [...toLearned(), transfer(900), answer(D0 + 19 * DAY, { form: "typed", q: 900 })];
  const run = (opts: { guess?: boolean } = {}): Event[] => [
    ...world([K1, K2], null),
    transfer(901),
    answer(D0 + 2 * HOUR, { points: [K1], sitting: "run", via: "knowIt" }),
    answer(D0 + 2 * HOUR, { points: [K2], sitting: "run", via: "knowIt", guessing: opts.guess }),
    answer(D0 + 2 * HOUR, { form: "typed", points: [K1], sitting: "run", via: "knowIt", q: 901 }),
  ];
  const verdicts = (e: Event[], kp = K1) =>
    make(e)
      .areas[0]!.ideas[0]!.keyPoints.find((k) => k.id === kp)!
      .evidence.map((x) => [x.counts, x.why ?? null]);

  it(
    "a day is 16 hours: read at 20:00, an answer at 19:00 next day is cold; drifting times " +
      "still reach Learned on day 3",
    () => {
      expect(verdicts([...world([K1], D0 + 20 * HOUR), answer(D0 + DAY + 19 * HOUR)])).toEqual([["cold", null]]);
      // Before the gap has passed, the first answer that day counts all the same (for the gap it survived).
      expect(verdicts([...world([K1], D0 + 20 * HOUR), answer(D0 + DAY + 11 * HOUR)])).toEqual([["cold", null]]);
      const drifting = [
        ...world([K1], D0 + 20 * HOUR),
        answer(D0 + DAY + 21 * HOUR, { form: "typed" }),
        answer(D0 + 3 * DAY + 13 * HOUR),
      ];
      expect(learn(drifting, D0 + 3 * DAY + 22 * HOUR).level).toBe("learned");
    },
  );

  it("a guessed tap fails an I already know this run", () => {
    expect(learn(run(), D0 + 3 * HOUR).level).toBe("holding");
    expect(learn(run({ guess: true }), D0 + 3 * HOUR).level).toBe("learning");
  });

  it(
    "a passed run takes each point to Holding's step and it comes back at the 14-day gap; " +
      "remembered for waits for a real recall",
    () => {
      const s = learn(run(), D0 + 10 * DAY);
      expect(s.points.map((p) => p.step)).toEqual([2, 2]);
      expect(s).toMatchObject({ level: "holding", worthRevisiting: false });
      expect(s.points[0]!.readyAt).toBeGreaterThan(D0 + 13 * DAY);
      expect(s.points[0]!.readyAt).toBeLessThan(D0 + 15 * DAY);
      expect(s.rememberedFor).toBeNull(); // until a real recall across a gap
    },
  );

  it("a run on an already Learned idea changes neither its level nor its schedule", () => {
    const e = [
      ...toLearned(),
      transfer(902),
      answer(D0 + 6 * DAY, { sitting: "r2", via: "knowIt" }),
      answer(D0 + 6 * DAY, { form: "typed", sitting: "r2", via: "knowIt", q: 902 }),
    ];
    expect(learn(e, D0 + 7 * DAY)).toMatchObject({ level: "learned", points: [{ step: 2 }] });
  });

  it("read on day 0, right on day 1, right with the transfer case on day 22: Learned and Holding on day 22", () => {
    const e = [...world(), transfer(900), answer(D0 + DAY), answer(D0 + 22 * DAY, { form: "typed", q: 900 })];
    expect(learn(e, D0 + 22 * DAY)).toMatchObject({ level: "holding", transferPassed: true, rememberedFor: 21 * DAY });
  });

  it("daily practice between days 6 and 18 means day 19's answer is not a long-gap success", () => {
    const practice = Array.from({ length: 13 }, (_, i) =>
      answer(D0 + (6 + i) * DAY, { counts: "practice", why: "notesOpen" }),
    );
    const e = [...toLearned(), ...practice, transfer(900), answer(D0 + 19 * DAY, { form: "typed", q: 900 })];
    expect(make(e).areas[0]!.ideas[0]!.keyPoints[0]!.evidence.at(-1)).toMatchObject({ counts: "cold", survived: DAY });
    expect(learn(e, D0 + 19 * DAY)).toMatchObject({ level: "learned", transferPassed: true });
  });

  it("the first read of a card of a new lesson is an exposure; reading a card again is not", () => {
    const FILE2 = hashText("two");
    const relesson = ev(
      { kind: "lesson.set", idea: I1, file: FILE2, opener: "hook", cards: [{ card: C1, keyPoints: [K1] }], by: MODEL },
      at(D0 + 9 * DAY),
    );
    const reads = [
      ev({ kind: "read", idea: I1, lesson: FILE2, card: C1 }, at(D0 + 10 * DAY)),
      ev({ kind: "read", idea: I1, lesson: FILE, card: C1 }, at(D0 + 12 * DAY)),
    ];
    const e = [...toLearned(), relesson, ...reads, answer(D0 + 20 * DAY)];
    expect(make(e).areas[0]!.ideas[0]!.keyPoints[0]!.evidence.at(-1)).toMatchObject({
      counts: "cold",
      survived: 10 * DAY,
    });
  });

  it("Partly on day 19 then right on day 20 is not Holding", () => {
    const e = [
      ...toLearned(),
      answer(D0 + 19 * DAY, { marks: "partly" }),
      transfer(900),
      answer(D0 + 20 * DAY, { form: "typed", q: 900 }),
    ];
    expect(learn(e, D0 + 20 * DAY)).toMatchObject({ level: "learned", transferPassed: true });
  });

  it("a Holding point whose last answers were all Partly is worth revisiting, and stays Holding", () => {
    const partlys = (k: number) =>
      Array.from({ length: k }, (_, i) => answer(D0 + (80 + i) * DAY, { marks: "partly" }));
    expect(learn([...toHolding(), ...partlys(1)], D0 + 80 * DAY).worthRevisiting).toBe(false);
    expect(learn([...toHolding(), ...partlys(2)], D0 + 81 * DAY)).toMatchObject({
      level: "holding",
      worthRevisiting: true,
    });
    expect(learn([...toHolding(), ...partlys(6)], D0 + 85 * DAY)).toMatchObject({
      level: "holding",
      worthRevisiting: true,
    });
    expect(learn([...toHolding(), ...partlys(6), answer(D0 + 86 * DAY)], D0 + 86 * DAY).worthRevisiting).toBe(false);
  });

  it("a transfer case answered as practice does not pass", () => {
    // The same day as the point's last cold answer: practice.
    const e = [...toLearned(), transfer(900), answer(D0 + 3 * DAY + 2 * HOUR, { form: "typed", q: 900 })];
    expect(verdicts(e).at(-1)).toEqual(["practice", "notFirstToday"]);
    expect(learn(e, D0 + 6 * DAY)).toMatchObject({ level: "learned", transferPassed: false });
  });

  it("after a drop from Holding the long-gap success is needed again, counted from the recovery", () => {
    const dropped = [
      ...toHolding(),
      answer(D0 + 80 * DAY, { marks: "notYet" }),
      answer(D0 + 81 * DAY + HOUR, { marks: "notYet" }),
    ];
    expect(learn(dropped, D0 + 82 * DAY).level).toBe("learned");
    const recovered = [...dropped, answer(D0 + 82 * DAY + 2 * HOUR)];
    expect(learn(recovered, D0 + 83 * DAY).level).toBe("learned");
    expect(learn([...recovered, answer(D0 + 97 * DAY)], D0 + 97 * DAY).level).toBe("holding");
  });

  it("misses made before the idea reached its level are forgotten when it does", () => {
    const e = [
      ...world(),
      answer(D0 + DAY, { marks: "notYet" }),
      answer(D0 + 3 * DAY, { form: "typed" }),
      answer(D0 + 5 * DAY),
      answer(D0 + 7 * DAY),
    ];
    expect(learn(e, D0 + 7 * DAY)).toMatchObject({ level: "learned", worthRevisiting: false });
  });

  it("a Mastered idea does not drop", () => {
    const m = [
      ...toHolding(),
      ev({ kind: "mastered", idea: I1, on: true }, { h: D0 + 30 * DAY }),
      answer(D0 + 80 * DAY, { marks: "notYet" }),
      answer(D0 + 82 * DAY, { marks: "notYet" }),
    ];
    expect(learn(m, D0 + 83 * DAY).level).toBe("mastered");
  });

  it("a model's untested against a learner's mark settles, and does not wait for a grade", () => {
    const e = [
      ...world(),
      answer(D0 + DAY, { form: "typed", grades: [learner({ [K1]: "gotIt" }), model({ [K1]: "untested" })] }),
    ];
    expect(learn(e, D0 + 2 * DAY).points[0]).toMatchObject({ last: { mark: "gotIt", confirmed: false } });
    const two = [
      ...world(),
      answer(D0 + DAY, { form: "typed", grades: [learner({ [K1]: "gotIt" }), model({ [K1]: "untested" })] }),
      answer(D0 + 3 * DAY, { form: "typed", grades: [learner({ [K1]: "gotIt" }), model({ [K1]: "untested" })] }),
    ];
    expect(learn(two, D0 + 4 * DAY).points[0]!.needsTyped).toBe(false);
    const left = [...world(), answer(D0 + DAY, { form: "typed", grades: [model({ [K1]: "untested" })] })];
    expect(verdicts(left)).toEqual([["practice", null]]);
  });

  it("the quote check: swaps are one typo, tiny quotes are refused, and a huge answer is bounded", () => {
    expect(quoted("the cache is written first", "the cahce is written")).toBe(true);
    expect(quoted("write through the cache", "wirte through")).toBe(true);
    expect(quoted("banana", "a")).toBe(false);
    expect(quoted("this is wrong", "is")).toBe(false);
    expect(quoted("photosynthesis is how plants eat", "photosynthesis")).toBe(true);
    const huge = "word ".repeat(40_000);
    const t = performance.now();
    expect(quoted(huge, "something the learner never said at all, quite long indeed")).toBe(false);
    expect(performance.now() - t).toBeLessThan(200);
  });

  it("a split idea showing its inherited lesson starts the clock when a card of it is read there", () => {
    const e: Event[] = [
      ...world([K1, K2], null),
      ev(
        {
          kind: "idea.split",
          from: I1,
          into: [
            { idea: I2, pos: "y", title: "J", kind: "concept", afterThis: "", keyPoints: [{ keyPoint: K1, pos: "a" }] },
            {
              idea: tid("i", 3),
              pos: "z",
              title: "K",
              kind: "concept",
              afterThis: "",
              keyPoints: [{ keyPoint: K2, pos: "a" }],
            },
          ],
        } as never,
        { h: D0 - DAY },
      ),
      ev({ kind: "read", idea: I2, lesson: FILE, card: C1 } as never, at(D0)),
      answer(D0 + HOUR, { idea: I2 }),
    ];
    const kp = make(e).areas[0]!.ideas.find((i) => i.id === I2)!.keyPoints[0]!;
    expect(kp.readAt).toBe(D0);
    expect(kp.evidence[0]).toMatchObject({ counts: "cold", survived: HOUR });
  });

  it('"This wasn\'t taught" on an answer cancels it, like an error', () => {
    const e = [
      ...world(),
      answer(D0 + DAY, { id: "nt" }),
      ev({ kind: "report", what: "notTaught", idea: I1, attempt: tid("e", "nt") } as never, at(D0 + DAY + 1)),
    ];
    expect(make(e).areas[0]!.ideas[0]!.keyPoints[0]!.evidence[0]).toMatchObject({
      cancelled: true,
      counts: "practice",
    });
  });

  it("a practice claim for a reason the record can work out is worked out again", () => {
    expect(verdicts([...world(), answer(D0 + DAY, { counts: "practice", why: "seenRecently" })])).toEqual([
      ["cold", null],
    ]);
    expect(verdicts([...world(), answer(D0 + DAY, { counts: "practice", why: "reAsk" })])).toEqual([
      ["practice", "reAsk"],
    ]);
  });
});

describe("an I already know this run", () => {
  const failed = (): Event[] => [
    ...world([K1, K2], null),
    transfer(901),
    answer(D0 + 2 * HOUR, { points: [K1], sitting: "r1", via: "knowIt", q: 11 }),
    answer(D0 + 2 * HOUR, { points: [K2], sitting: "r1", via: "knowIt", q: 12, marks: "notYet" }),
    answer(D0 + 2 * HOUR, { form: "typed", points: [K1], sitting: "r1", via: "knowIt", q: 901 }),
  ];

  it("a failed run, retaken on the same questions, passes on nothing: its answers are practice", () => {
    expect(learn(failed(), D0 + 3 * HOUR).level).toBe("learning");
    const again = [
      ...failed(),
      answer(D0 + 2 * HOUR + 10 * 60_000, { points: [K1], sitting: "r2", via: "knowIt", q: 11 }),
      answer(D0 + 2 * HOUR + 10 * 60_000, { points: [K2], sitting: "r2", via: "knowIt", q: 12 }),
      answer(D0 + 2 * HOUR + 10 * 60_000, { form: "typed", points: [K1], sitting: "r2", via: "knowIt", q: 901 }),
    ];
    const kp = make(again).areas[0]!.ideas[0]!.keyPoints;
    expect(kp[0]!.evidence.slice(2).map((x) => x.counts)).toEqual(["practice", "practice"]);
    expect(learn(again, D0 + 3 * HOUR).level).toBe("learning");
  });

  it("a retake on new questions can pass", () => {
    const again = [
      ...failed(),
      answer(D0 + DAY, { points: [K1], sitting: "r2", via: "knowIt", q: 21 }),
      answer(D0 + DAY, { points: [K2], sitting: "r2", via: "knowIt", q: 22 }),
      answer(D0 + DAY, { form: "typed", points: [K1], sitting: "r2", via: "knowIt", q: 902 }),
    ];
    expect(learn([...again, transfer(902)], D0 + DAY + HOUR).level).toBe("holding");
  });

  it("a point the run put at Holding's step stays there on its next right answer", () => {
    const base = [
      ...world([K1, K2], null),
      transfer(901),
      answer(D0 + 8 * HOUR, { points: [K1], marks: "notYet", q: 5 }),
      answer(D0 + 9 * HOUR, { points: [K1], sitting: "run", via: "knowIt", q: 11 }),
      answer(D0 + 9 * HOUR, { points: [K2], sitting: "run", via: "knowIt", q: 12 }),
      answer(D0 + 9 * HOUR, { form: "typed", points: [K1], sitting: "run", via: "knowIt", q: 901 }),
    ];
    const after = learn(base, D0 + 10 * HOUR);
    expect(after.level).toBe("holding");
    expect(after.points.map((p) => p.step)).toEqual([2, 2]);
    const s = learn([...base, answer(D0 + 20 * DAY, { points: [K1], q: 6 })], D0 + 20 * DAY);
    expect(s.points[0]!.step).toBe(3);
  });
});

describe("an exposure that arrives late", () => {
  it(
    "an answer that happened earlier, arriving from another device, shortens the gap a later " +
      "recall survived, and a level can go down",
    () => {
      // Events in the order they happened never lower a level without a confirmed miss; an earlier one arriving late
      // does (on every device that holds it).
      const holding = [
        ...world(),
        answer(D0 + DAY, { form: "typed", q: 1 }),
        transfer(900),
        answer(D0 + 22 * DAY, { form: "typed", q: 900 }),
      ];
      expect(learn(holding, D0 + 23 * DAY).level).toBe("holding");
      const late = answer(D0 + 21 * DAY, { counts: "practice", why: "notesOpen", q: 3, dev: "d_bbbbbbbb" });
      const after = learn([...holding, late], D0 + 23 * DAY);
      expect(after.level).toBe("learning");
      expect(after.points[0]!.last).toMatchObject({ mark: "gotIt", confirmed: true }); // no miss anywhere

      const learned = [...world(), answer(D0 + DAY, { form: "typed", q: 1 }), answer(D0 + 3 * DAY, { q: 2 })];
      expect(learn(learned, D0 + 4 * DAY).level).toBe("learned");
      const lateOne = answer(D0 + 2 * DAY + 12 * HOUR, {
        counts: "practice",
        why: "notesOpen",
        q: 3,
        dev: "d_bbbbbbbb",
      });
      expect(learn([...learned, lateOne], D0 + 4 * DAY).level).toBe("learning");
    },
  );
});

describe("a dispute", () => {
  const EID = tid("e", "d1");
  const modelOnly = (): Event =>
    answer(D0 + DAY, { form: "typed", points: [K1, K2], id: EID, grades: [model({ [K1]: "notYet", [K2]: "notYet" })] });
  const outcomes = (e: Event[]) => make(e).areas[0]!.ideas[0]!.keyPoints.map((k) => k.evidence[0]!.outcome);

  it("that names a key point times only that point by the learner's claim; the other keeps the model's mark", () => {
    const [one, two] = outcomes([
      ...world([K1, K2]),
      modelOnly(),
      ev({ kind: "dispute", attempt: EID as never, keyPoint: K1 }, { h: D0 + DAY + 1 }),
    ]);
    expect(one).toMatchObject({ mark: "notYet", confirmed: false, timing: "gotIt" });
    expect(two).toMatchObject({ mark: "notYet", confirmed: true, timing: "notYet" });
  });
});
