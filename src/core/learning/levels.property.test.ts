/**
 * Property tests of the derived learning: whatever the answers, on whatever
 * devices, in whatever order they arrive, every device derives the same
 * levels; moving a key point between ideas loses no evidence; for answers
 * added in the order they happened (the record's order: by time, and at one
 * moment by device), nothing lowers a level but a confirmed miss (an earlier
 * answer arriving late may: it shortens the gap a later recall survived, or is
 * the day's cold answer in place of a later one); an idea is never Holding while a target of a key point has not been
 * passed, and a lesson written afresh never lowers a level; and deriving writes nothing.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ev, parsedOf, tid } from "../testing/testkit";
import { compareEvents, type Draft, type Event } from "../record/events";
import { fakePort } from "../testing/fake-port";
import { openRecord } from "../record/record";
import { replay, type SpaceState } from "../record/replay";
import { hashText } from "../record/sha256";
import type { Grade, Mark } from "../types";
import { learningOf } from "./index";
import { succeeded } from "./evidence";
import { DEFAULT_RULES } from "./rules";

/** JUKPO_PROP_RUNS=2000 for a long soak. Failures found are kept as `examples` of their property below. */
const RUNS = Number(process.env["JUKPO_PROP_RUNS"] ?? 200);

const DAY = 86_400_000;
const D0 = 1_000 * DAY;
const S = tid("s", 1),
  A1 = tid("a", 1),
  I1 = tid("i", 1),
  I2 = tid("i", 2);
const KS = [tid("k", 1), tid("k", 2), tid("k", 3)];
const FILE = hashText("lesson");
const model = { provider: "openai", model: "m" } as const;

interface Step {
  day: number;
  hour: number;
  points: number[];
  typed: boolean;
  mark: Mark;
  dev: string;
  guess: boolean;
}
const stepArb = (marks: Mark[]): fc.Arbitrary<Step> =>
  fc.record({
    day: fc.integer({ min: 0, max: 120 }),
    hour: fc.integer({ min: 0, max: 23 }),
    points: fc.uniqueArray(fc.nat(2), { minLength: 1, maxLength: 3 }),
    typed: fc.boolean(),
    mark: fc.constantFrom(...marks),
    dev: fc.constantFrom("a", "b"),
    guess: fc.boolean(),
  });

const base = (): Event[] => [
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
  ...KS.map((k, i) =>
    ev(
      {
        kind: "keyPoint.create",
        keyPoint: k,
        idea: I1,
        pos: String.fromCharCode(97 + i),
        text: `P${i}`,
        by: "learner",
      },
      { h: 4 + i },
    ),
  ),
  ev({ kind: "open", idea: I1 }, { h: 10 }),
  ev(
    {
      kind: "lesson.set",
      idea: I1,
      file: FILE,
      opener: "hook",
      cards: [{ card: tid("c", 1), keyPoints: KS }],
      by: model,
    },
    { h: 11 },
  ),
  ev({ kind: "read", idea: I1, lesson: FILE, card: tid("c", 1) }, { h: D0, at: D0, id: "read1" }),
];

const attempts = (steps: Step[]): Event[] =>
  steps.map((s, i) => {
    const points = s.points.map((p) => KS[p]!);
    const marks = Object.fromEntries(points.map((k) => [k, { mark: s.mark, quote: "my own words" }]));
    const plain = Object.fromEntries(points.map((k) => [k, { mark: s.mark }]));
    const grades: Grade[] = s.typed
      ? [
          { by: { kind: "learner" }, points: plain },
          { by: { kind: "model", ...model }, points: marks },
        ]
      : [{ by: { kind: "code" }, points: plain }];
    const when = D0 + s.day * DAY + s.hour * 3_600_000;
    return ev(
      {
        kind: "attempt",
        idea: I1,
        keyPoints: points,
        question: tid("q", 1 + (i % 7)),
        prompt: "p",
        form: s.typed ? "typed" : "tap",
        answer: s.typed ? { text: "here are my own words" } : { options: [tid("o", 1)] },
        counts: "cold",
        via: "sitting",
        grades,
        ...(s.guess && !s.typed ? { guessing: true } : {}),
      } as Draft,
      { h: when, at: when, dev: s.dev, id: `p${i}` },
    );
  });

const shuffled = <T>(list: T[], seed: number): T[] => {
  const out = [...list];
  let x = seed + 1;
  for (let i = out.length - 1; i > 0; i--) {
    x = (x * 1103515245 + 12345) % 2147483648;
    const j = x % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};
const plain = (s: SpaceState, now: number) => {
  const l = learningOf(s, DEFAULT_RULES, now);
  return JSON.stringify({ ...l, ideas: [...l.ideas] });
};
const run = <Ts>(property: fc.IRawProperty<Ts>, examples: Ts[] = []) =>
  fc.assert(property, { numRuns: RUNS, examples });

describe("derived learning, as properties", () => {
  it("is the same on every device after full delivery, and for any permutation or repeat of the events", () => {
    run(
      fc.property(
        fc.array(stepArb(["gotIt", "mostly", "partly", "notYet"]), { minLength: 1, maxLength: 25 }),
        fc.nat(1000),
        fc.integer({ min: 0, max: 200 }),
        (steps, seed, nowDays) => {
          const events = [...base(), ...attempts(steps)];
          const now = D0 + nowDays * DAY;
          const a = plain(replay(parsedOf(events), S), now);
          expect(plain(replay(parsedOf(shuffled(events, seed)), S), now)).toBe(a);
          expect(
            plain(replay(parsedOf(shuffled([...events, ...events.filter((_, i) => i % 3 === 0)], seed + 1)), S), now),
          ).toBe(a);
        },
      ),
    );
  });

  it("is the same whether the events arrive in time order, in reverse, or one device's after the other's", () => {
    run(
      fc.property(
        fc.array(stepArb(["gotIt", "mostly", "partly", "notYet"]), { minLength: 1, maxLength: 25 }),
        fc.integer({ min: 0, max: 200 }),
        (steps, nowDays) => {
          const events = attempts(steps);
          const when = (e: Event) => e.at;
          const byTime = [...events].sort((a, b) => when(a) - when(b));
          const byDevice = [
            ...events.filter((e) => e.dev === tid("d", "a")),
            ...events.filter((e) => e.dev !== tid("d", "a")),
          ];
          const now = D0 + nowDays * DAY;
          const a = plain(replay(parsedOf([...base(), ...byTime]), S), now);
          expect(plain(replay(parsedOf([...base(), ...[...byTime].reverse()]), S), now)).toBe(a);
          expect(plain(replay(parsedOf([...base(), ...byDevice]), S), now)).toBe(a);
        },
      ),
    );
  });

  it("a split or merge never changes the count of confirmed cold successes across the moved points", () => {
    const count = (s: SpaceState) =>
      s.areas
        .flatMap((a) => a.ideas.flatMap((i) => i.keyPoints))
        .flatMap((k) =>
          k.evidence.filter(
            (e) => e.counts === "cold" && e.outcome !== null && e.outcome.confirmed && succeeded(e.outcome.mark),
          ),
        ).length;
    run(
      fc.property(
        fc.array(stepArb(["gotIt", "mostly", "partly", "notYet"]), { minLength: 1, maxLength: 25 }),
        fc.option(fc.integer({ min: 0, max: 130 }), { nil: null }),
        (steps, reportDay) => {
          // Some runs have the idea's card reported (so it is frozen from then), whatever is merged or split after.
          const report =
            reportDay === null
              ? []
              : [
                  ev(
                    { kind: "report", what: "error", idea: I1, card: tid("c", 1) },
                    { h: D0 + reportDay * DAY, at: D0 + reportDay * DAY, id: "rpt" },
                  ),
                ];
          const events = [...base(), ...attempts(steps), ...report];
          const before = count(replay(parsedOf(events), S));
          const split = ev(
            {
              kind: "idea.split",
              from: I1,
              into: [
                {
                  idea: I2,
                  pos: "y",
                  title: "J",
                  kind: "concept",
                  afterThis: "",
                  keyPoints: [
                    { keyPoint: KS[0]!, pos: "a" },
                    { keyPoint: KS[1]!, pos: "b" },
                  ],
                },
                {
                  idea: tid("i", 3),
                  pos: "z",
                  title: "K",
                  kind: "concept",
                  afterThis: "",
                  keyPoints: [{ keyPoint: KS[2]!, pos: "a" }],
                },
              ],
            },
            { h: D0 + 500 * DAY },
          );
          const after = replay(parsedOf([...events, split]), S);
          expect(after.areas.flatMap((a) => a.ideas).length).toBe(2);
          expect(count(after)).toBe(before);
          const merge = ev(
            { kind: "idea.merge", from: [tid("i", 3)], into: I2, keyPoints: [{ keyPoint: KS[2]!, pos: "c" }] },
            { h: D0 + 501 * DAY },
          );
          expect(count(replay(parsedOf([...events, split, merge]), S))).toBe(before);
        },
      ),
    );
  });

  it(
    "without a confirmed miss, an idea's level never goes down as answers are added in the " + "order they happened",
    () => {
      const rank = { new: 0, learning: 1, learned: 2, holding: 3, mastered: 4 } as const;
      const step = (day: number, hour: number, points: number[], typed: boolean, mark: Mark, dev: string): Step => ({
        day,
        hour,
        points,
        typed,
        mark,
        dev,
        guess: false,
      });
      // Seed 321531957: two taps on one point at the same moment from two devices. Device a's Partly is first in the
      // record's order, so it is the day's cold answer and device b's Got it is practice: added after the Got it, it is
      // an earlier answer arriving late.
      const sameMoment = [
        step(34, 7, [0], false, "gotIt", "b"),
        step(34, 7, [0], false, "partly", "a"),
        step(0, 0, [2, 1, 0], true, "gotIt", "a"),
        step(2, 0, [1, 2], false, "gotIt", "a"),
        step(0, 0, [0], false, "gotIt", "a"),
      ];
      run(
        fc.property(fc.array(stepArb(["gotIt", "mostly", "partly"]), { minLength: 1, maxLength: 25 }), (steps) => {
          const events = attempts(steps).sort(compareEvents);
          let last = 0;
          for (let n = 0; n <= events.length; n++) {
            const level = learningOf(
              replay(parsedOf([...base(), ...events.slice(0, n)]), S),
              DEFAULT_RULES,
              D0 + 130 * DAY,
            ).ideas.get(I1)!.level;
            expect(rank[level]).toBeGreaterThanOrEqual(last);
            last = rank[level];
          }
        }),
        [[sameMoment]],
      );
    },
  );

  it("deriving writes nothing", async () => {
    const port = fakePort();
    const record = await openRecord(port);
    const handle = record.space(await record.createSpace({ title: "S" }));
    const state = await handle.state();
    const calls = port.record.calls.length;
    const device = port.device.paths?.() ?? [];
    for (let i = 0; i < 3; i++) learningOf(state, DEFAULT_RULES, D0 + i * DAY);
    expect(port.record.calls.length).toBe(calls);
    expect(port.device.paths?.() ?? []).toEqual(device);
  });

  describe("with targets", () => {
    const rank = { new: 0, learning: 1, learned: 2, holding: 3, mastered: 4 } as const;
    /** Questions 1 to 6 each written for a target of their own, two a key point; question 7 is a transfer case. */
    const pointOf = (q: number) => (q - 1) % 3;
    const targeted = (file = FILE, first = 1): Event[] =>
      [1, 2, 3, 4, 5, 6].flatMap((q) => {
        const target = tid("g", first + q - 1);
        return [
          ev(
            {
              kind: "target.create",
              target,
              keyPoint: KS[pointOf(q)]!,
              pos: String.fromCharCode(96 + q),
              content: "term",
              claim: `T${q}`,
              taughtBy: { sentence: "s" },
              shows: [],
              lesson: file,
            },
            { h: 12 },
          ),
          ...(file === FILE
            ? [
                ev(
                  {
                    kind: "question.add",
                    question: {
                      id: tid("q", q),
                      keyPoints: [KS[pointOf(q)]!],
                      asks: "recall",
                      target,
                      taughtBy: { sentence: "s" },
                      form: "typed",
                      prompt: `p${q}`,
                      reference: "r",
                    },
                    by: model,
                    lesson: FILE,
                  } as Draft,
                  { h: 12 },
                ),
              ]
            : []),
        ];
      });
    const transferCase = ev(
      {
        kind: "question.add",
        question: {
          id: tid("q", 7),
          keyPoints: [KS[0]!],
          asks: "transfer",
          taughtBy: { sentence: "s" },
          form: "typed",
          prompt: "t",
          reference: "r",
        },
        by: model,
        lesson: FILE,
      } as Draft,
      { h: 12 },
    );
    const levelOf = (events: Event[], now: number) =>
      learningOf(replay(parsedOf(events), S), DEFAULT_RULES, now).ideas.get(I1)!.level;

    it("an idea is never Holding while a target of a key point has had no success on its question", () => {
      run(
        fc.property(
          fc.array(stepArb(["gotIt", "mostly", "partly", "notYet"]), { minLength: 1, maxLength: 40 }),
          (steps) => {
            const events = [...base(), ...targeted(), transferCase, ...attempts(steps)];
            const level = levelOf(events, D0 + 200 * DAY);
            const passed = (q: number) =>
              steps.some((s, i) => 1 + (i % 7) === q && succeeded(s.mark) && s.points.includes(pointOf(q)));
            if (![1, 2, 3, 4, 5, 6].every(passed)) expect(rank[level]).toBeLessThan(rank.holding);
          },
        ),
        [[thorough], [missing]],
      );
    });

    /** Every question answered right, typed, on all three key points, a day apart, then again three weeks on. */
    const thorough: Step[] = [0, 21].flatMap((from) =>
      [0, 1, 2, 3, 4, 5, 6].map((d) => ({
        day: from + d,
        hour: 10,
        points: [0, 1, 2],
        typed: true,
        mark: "gotIt" as const,
        dev: "a",
        guess: false,
      })),
    );
    const missing = thorough.map((s, i) => (1 + (i % 7) === 6 ? { ...s, mark: "partly" as const } : s));

    it("reaches Holding once every target is passed, which the properties below rely on", () => {
      const events = [...base(), ...targeted(), transferCase, ...attempts(thorough)];
      expect(levelOf(events, D0 + 200 * DAY)).toBe("holding");
      // Without the last target's question ever answered right, it stays Learned.
      expect(levelOf([...base(), ...targeted(), transferCase, ...attempts(missing)], D0 + 200 * DAY)).toBe("learned");
    });

    it("a lesson written afresh, with targets never passed, never lowers a level", () => {
      run(
        fc.property(fc.array(stepArb(["gotIt", "mostly"]), { minLength: 1, maxLength: 40 }), (steps) => {
          const events = [...base(), ...targeted(), transferCase, ...attempts(steps)];
          const now = D0 + 200 * DAY;
          const FILE2 = hashText("lesson again");
          const afresh = [
            ...events,
            ev(
              {
                kind: "lesson.set",
                idea: I1,
                file: FILE2,
                opener: "hook",
                cards: [{ card: tid("c", 2), keyPoints: KS }],
                by: model,
              },
              { h: D0 + 150 * DAY, at: D0 + 150 * DAY },
            ),
            ...targeted(FILE2, 7),
          ];
          expect(rank[levelOf(afresh, now)]).toBeGreaterThanOrEqual(rank[levelOf(events, now)]);
        }),
        [[thorough]],
      );
    });
  });
});
