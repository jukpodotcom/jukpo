import { describe, expect, it } from "vitest";
import { ev, parsedOf, tid, type At } from "../testing/testkit";
import type { Draft, Event } from "./events";
import { replay } from "./replay";

const S = tid("s", 1),
  A = tid("a", 1),
  I = tid("i", 1),
  K = tid("k", 1);
const F1 = "1".repeat(32),
  F2 = "2".repeat(32),
  F3 = "3".repeat(32);
const BY = { provider: "claude-code", model: "m" } as const;

const base = (): Event[] => [
  ev({ kind: "space.create", space: S, title: "S" }, { h: 1 }),
  ev({ kind: "area.create", area: A, space: S, pos: "m", title: "A", afterThis: "", by: "learner" }, { h: 2 }),
  ev(
    { kind: "idea.create", idea: I, area: A, pos: "m", title: "I", ideaKind: "concept", afterThis: "", by: "learner" },
    { h: 3 },
  ),
  ev({ kind: "keyPoint.create", keyPoint: K, idea: I, pos: "m", text: "P", by: "learner" }, { h: 4 }),
];
const lesson = (file: string, at: At): Event =>
  ev({ kind: "lesson.set", idea: I, file, opener: "problem", cards: [], by: BY }, at);
const must = (n: number, file: string | undefined, at: At): Event =>
  ev(
    {
      kind: "mustHave.create",
      mustHave: tid("m", n),
      keyPoint: K,
      pos: "m",
      text: `must ${n}`,
      ...(file ? { lesson: file } : {}),
    } as Draft,
    at,
  );
const wrong = (n: number, file: string | undefined, at: At): Event =>
  ev(
    {
      kind: "wrong.create",
      wrong: tid("w", n),
      keyPoint: K,
      pos: "m",
      text: `wrong ${n}`,
      why: "y",
      ...(file ? { lesson: file } : {}),
    } as Draft,
    at,
  );
const q = (n: number, file: string | undefined, at: At): Event =>
  ev(
    {
      kind: "question.add",
      question: {
        id: tid("q", n),
        keyPoints: [K],
        asks: "recall",
        taughtBy: { sentence: "s" },
        form: "typed",
        prompt: `q${n}`,
        reference: "r",
      },
      by: BY,
      ...(file ? { lesson: file } : {}),
    } as Draft,
    at,
  );
const point = (events: Event[]) => replay(parsedOf(events), S).areas[0]!.ideas[0]!.keyPoints[0]!;

describe("reading an answer against the criteria it was made under", () => {
  it("exposes every must-have and wrong answer by id, active or not, and each answered question's lesson", () => {
    const answer = ev(
      {
        kind: "attempt",
        idea: I,
        keyPoints: [K],
        question: tid("q", 1),
        prompt: "q1",
        form: "typed",
        answer: { text: "x" },
        counts: "practice",
        via: "free",
        grades: [],
      } as Draft,
      { h: 15 },
    );
    const s = replay(
      parsedOf([
        ...base(),
        lesson(F1, { h: 10 }),
        must(1, F1, { h: 10 }),
        wrong(1, F1, { h: 10 }),
        q(1, F1, { h: 10 }),
        answer,
        lesson(F2, { h: 20 }),
        must(2, F2, { h: 20 }),
        must(9, undefined, { h: 20 }),
        q(2, F2, { h: 20 }),
      ]),
      S,
    );
    expect(s.areas[0]!.ideas[0]!.keyPoints[0]!.mustHaves.map((m) => m.text)).toEqual(["must 2", "must 9"]);
    expect(s.criteria[tid("m", 1)]).toEqual({ kind: "mustHave", keyPoint: K, text: "must 1", why: null, lesson: F1 });
    expect(s.criteria[tid("w", 1)]).toEqual({ kind: "wrong", keyPoint: K, text: "wrong 1", why: "y", lesson: F1 });
    expect(s.criteria[tid("m", 9)]).toMatchObject({ lesson: null });
    expect(Object.keys(s.criteria)).toHaveLength(4);
    expect(s.areas[0]!.ideas[0]!.keyPoints[0]!.evidence[0]!.questionLesson).toBe(F1);
  });
});

describe("criteria and questions belong to their lesson", () => {
  it("only those of the lesson the idea shows are active; untagged ones belong to every lesson", () => {
    const events = [
      ...base(),
      lesson(F1, { h: 10 }),
      must(1, F1, { h: 10 }),
      wrong(1, F1, { h: 10 }),
      q(1, F1, { h: 10 }),
      must(9, undefined, { h: 10 }),
      q(9, undefined, { h: 10 }),
    ];
    const p = point(events);
    expect(p.mustHaves.map((m) => m.text)).toEqual(["must 1", "must 9"]);
    expect(p.wrongs.map((w) => w.text)).toEqual(["wrong 1"]);
    expect(p.bank.map((x) => x.prompt)).toEqual(["q1", "q9"]);
  });

  it("a regeneration shows its own set and deletes nothing: the old ones are only inactive", () => {
    const events = [
      ...base(),
      lesson(F1, { h: 10 }),
      must(1, F1, { h: 10 }),
      wrong(1, F1, { h: 10 }),
      q(1, F1, { h: 10 }),
      lesson(F2, { h: 20 }),
      must(2, F2, { h: 20 }),
      wrong(2, F2, { h: 20 }),
      q(2, F2, { h: 20 }),
    ];
    const p = point(events);
    expect(p.mustHaves.map((m) => m.text)).toEqual(["must 2"]);
    expect(p.wrongs.map((w) => w.text)).toEqual(["wrong 2"]);
    expect(p.bank.map((x) => x.prompt)).toEqual(["q2"]);
  });

  it(
    "two devices preparing one idea: whichever lesson.set wins shows its own criteria " + "and bank, with no doubling",
    () => {
      const a = [lesson(F1, { dev: "a", h: 10 }), must(1, F1, { dev: "a", h: 10 }), q(1, F1, { dev: "a", h: 10 })];
      const b = [lesson(F2, { dev: "b", h: 11 }), must(2, F2, { dev: "b", h: 11 }), q(2, F2, { dev: "b", h: 11 })];
      for (const events of [
        [...base(), ...a, ...b],
        [...base(), ...b, ...a],
      ]) {
        const p = point(events);
        expect(p.mustHaves.map((m) => m.text)).toEqual(["must 2"]);
        expect(p.bank.map((x) => x.prompt)).toEqual(["q2"]);
      }
    },
  );

  it("an answer to an old question stays readable after a regeneration", () => {
    const answer = ev(
      {
        kind: "attempt",
        idea: I,
        keyPoints: [K],
        question: tid("q", 1),
        prompt: "q1",
        form: "typed",
        answer: { text: "x" },
        counts: "practice",
        via: "free",
        grades: [{ by: { kind: "learner" }, points: { [K]: { mark: "gotIt", ticked: [tid("m", 1)] } } }],
      } as Draft,
      { h: 15 },
    );
    const p = point([
      ...base(),
      lesson(F1, { h: 10 }),
      must(1, F1, { h: 10 }),
      q(1, F1, { h: 10 }),
      answer,
      lesson(F2, { h: 20 }),
      must(2, F2, { h: 20 }),
      q(2, F2, { h: 20 }),
    ]);
    expect(p.evidence).toHaveLength(1);
    expect(p.evidence[0]).toMatchObject({ prompt: "q1", grades: [{ points: { [K]: { ticked: [tid("m", 1)] } } }] });
    expect(p.mustHaves.map((m) => m.text)).toEqual(["must 2"]);
  });

  it("a tagged thing is inactive while the idea shows no lesson, or another one", () => {
    expect(point([...base(), must(1, F1, { h: 10 }), q(1, F1, { h: 10 })]).mustHaves).toEqual([]);
    expect(point([...base(), lesson(F3, { h: 10 }), must(1, F1, { h: 10 })]).mustHaves).toEqual([]);
  });
});

describe("a teaching written as one line", () => {
  const C = tid("c", 1),
    X0 = tid("x", 0),
    X1 = tid("x", 1),
    T = tid("e", "told");
  const question = {
    id: tid("q", 1),
    keyPoints: [K],
    asks: "recall" as const,
    taughtBy: { card: C, sentence: "s" },
    form: "typed" as const,
    prompt: "q1",
    reference: "r",
  };
  const before = [...base(), ev({ kind: "checklist.create", item: X0, idea: I, pos: "m", text: "old item" }, { h: 5 })];

  it("replays exactly as the lines that said the same before it existed, which still replay as they did", () => {
    const target = {
      target: tid("g", 1),
      keyPoint: K,
      pos: "m",
      content: "mechanism",
      claim: "Why it holds.",
      taughtBy: { card: C, sentence: "Taught." },
      shows: [tid("m", 1)],
      guards: tid("w", 1),
    };
    const lines: Draft[] = [
      {
        kind: "lesson.set",
        idea: I,
        file: F1,
        opener: "problem",
        cards: [{ card: C, keyPoints: [K] }],
        by: BY,
        told: [T],
      },
      { kind: "mustHave.create", mustHave: tid("m", 1), keyPoint: K, pos: "m", text: "must", lesson: F1 },
      { kind: "wrong.create", wrong: tid("w", 1), keyPoint: K, pos: "m", text: "wrong", why: "y", lesson: F1 },
      { kind: "target.create", ...target, lesson: F1 },
      { kind: "checklist.delete", item: X0 },
      { kind: "checklist.create", item: X1, idea: I, pos: "m", text: "new item" },
      { kind: "question.add", question, by: BY, lesson: F1 },
    ];
    const old = lines.map((draft, n) => ev(draft, { h: [10, n], at: 10 }));
    const one = ev(
      {
        kind: "teaching.set",
        idea: I,
        file: F1,
        opener: "problem",
        cards: [{ card: C, keyPoints: [K] }],
        by: BY,
        told: [T],
        mustHaves: [{ mustHave: tid("m", 1), keyPoint: K, pos: "m", text: "must" }],
        wrongs: [{ wrong: tid("w", 1), keyPoint: K, pos: "m", text: "wrong", why: "y" }],
        targets: [target],
        checklist: { removed: [X0], added: [{ item: X1, pos: "m", text: "new item" }] },
        questions: [{ question, by: BY }],
      },
      { h: 10 },
    );
    const fromLines = replay(parsedOf([...before, ...old]), S);
    expect(replay(parsedOf([...before, one]), S)).toEqual(fromLines);
    expect(fromLines.areas[0]!.ideas[0]!.lesson?.id).toBe(F1);
    expect(fromLines.areas[0]!.ideas[0]!.checklist.map((x) => x.text)).toEqual(["new item"]);
    expect(fromLines.areas[0]!.ideas[0]!.keyPoints[0]!.mustHaves.map((m) => m.text)).toEqual(["must"]);
    expect(fromLines.areas[0]!.ideas[0]!.keyPoints[0]!.targets).toEqual([
      {
        id: tid("g", 1),
        kind: "mechanism",
        claim: "Why it holds.",
        shows: [tid("m", 1)],
        guards: tid("w", 1),
        taughtBy: { card: C, sentence: "Taught." },
      },
    ]);
  });
});
