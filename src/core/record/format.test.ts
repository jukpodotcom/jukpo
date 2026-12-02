import { describe, expect, it } from "vitest";
import { ev, parsedOf, tid } from "../testing/testkit";
import { pack, parseLine, type Draft, type Event } from "./events";
import { arr, hash, id, obj, str } from "./schema";
import { replay, type IdeaView } from "./replay";
import { hashText } from "./sha256";

const S = tid("s", 1),
  A1 = tid("a", 1),
  I1 = tid("i", 1),
  I2 = tid("i", 2),
  K1 = tid("k", 1),
  C1 = tid("c", 1),
  C2 = tid("c", 2);
const H = 3_600_000;
const MODEL = { provider: "openai", model: "m" } as const;
const L1 = hashText("lesson one"),
  L2 = hashText("lesson two");

const base = (): Event[] => [
  ev({ kind: "space.create", space: S, title: "T" }, { h: 1 }),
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
  ev({ kind: "keyPoint.create", keyPoint: K1, idea: I1, pos: "m", text: "P", by: "learner" }, { h: 4 }),
];
const idea = (events: Event[]): IdeaView => replay(parsedOf(events), S).areas[0]!.ideas[0]!;
const lesson = (file: string, at: number): Event =>
  ev(
    {
      kind: "lesson.set",
      idea: I1,
      file: file as never,
      opener: "hook",
      cards: [{ card: C1, keyPoints: [K1] }],
      by: MODEL,
    },
    { h: at, at },
  );
const read = (card: string, at: number, file = L1): Event =>
  ev({ kind: "read", idea: I1, lesson: file as never, card: card as never }, { h: at, at });
const check = (ok: boolean, at: number, file = L1, extra: Partial<Draft> = {}): Event =>
  ev({ kind: "checked", idea: I1, lesson: file as never, by: MODEL, ok, independent: true, ...extra } as Draft, {
    h: at,
    at,
  });
const report = (draft: Partial<Draft>, at: number): Event =>
  ev({ kind: "report", what: "error", idea: I1, ...draft } as Draft, { h: at, at });

describe("checked", () => {
  const full: Draft = {
    kind: "checked",
    idea: I1,
    lesson: L1,
    by: MODEL,
    ok: false,
    independent: false,
    keyPoints: [K1],
    why: "a step is wrong",
  };

  it("parses and round-trips, with and without its optional fields", () => {
    const e = ev(full, { h: 5 });
    const parsed = parseLine(JSON.stringify(e));
    expect(parsed).toEqual({ kind: "event", event: e });
    const bare = ev({ kind: "checked", idea: I1, lesson: L1, by: MODEL, ok: true, independent: true } as Draft, {
      h: 5,
    });
    expect(parseLine(JSON.stringify(bare))).toEqual({ kind: "event", event: bare });
  });

  it("is skipped as damaged only when its shape is wrong", () => {
    const good = JSON.parse(JSON.stringify(ev(full, { h: 5 })));
    expect(parseLine(JSON.stringify({ ...good, ok: "yes" }))).toEqual({ kind: "skip" });
    expect(parseLine(JSON.stringify({ ...good, lesson: "x" }))).toEqual({ kind: "skip" });
  });

  it("is not structural: it carries no map, so a reader that does not know it ignores the line", () => {
    const line = JSON.parse(JSON.stringify(ev(full, { h: 5 })));
    expect(line.map).toBeUndefined();
    // What an older reader sees: a valid envelope of a kind it lacks.
    expect(parseLine(JSON.stringify({ ...line, kind: "checked", v: 2 }))).toEqual({
      kind: "unknown",
      structural: false,
    });
  });

  it("is kept per lesson, and the earliest in the order stands", () => {
    const i = idea([...base(), lesson(L1, 10), check(true, 11), check(false, 12)]);
    expect(i.lesson?.checked).toMatchObject({ ok: true, independent: true, keyPoints: [], why: null });
    expect(idea([...base(), lesson(L1, 10)]).lesson?.checked).toBeNull();
  });
});

describe("a kind this app does not know", () => {
  const line = JSON.parse(JSON.stringify(ev({ kind: "open", idea: I1 }, { h: 5 })));

  it("is unknown, never a crash, whatever its name: one an object inherits is no kind", () => {
    for (const kind of ["notYetKnown", "constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(parseLine(JSON.stringify({ ...line, kind })), kind).toEqual({ kind: "unknown", structural: false });
      expect(parseLine(JSON.stringify({ ...line, kind, map: true })), kind).toEqual({
        kind: "unknown",
        structural: true,
      });
    }
  });
});

describe("a batch", () => {
  // One change as the log writes it: its events' clocks in order, one device, one time.
  const events = base().map((e, n) => ({ ...e, at: 7, tz: 60, h: [7, n] as [number, number] }) as Event);
  const line = JSON.parse(JSON.stringify(pack(events)));

  it("is one line that replays as its events would as lines of their own, and an event alone is itself", () => {
    expect(line).toMatchObject({ kind: "batch", id: events[3]!.id, h: [7, 3], at: 7, tz: 60, map: true });
    const parsed = parseLine(JSON.stringify(line));
    expect(parsed.kind).toBe("event");
    expect(replay([parsed], S)).toEqual(replay(parsedOf(events), S));
    expect(pack(events.slice(0, 1))).toBe(events[0]);
  });

  it(
    "is whole or nothing: a part of a kind or version this app does not know makes it " +
      "unknown, a damaged part skips it",
    () => {
      const [first, ...rest] = line.events;
      expect(
        parseLine(
          JSON.stringify({ ...line, events: [first, ...rest, { ...first, id: tid("e", "new"), kind: "notYetKnown" }] }),
        ),
      ).toEqual({ kind: "unknown", structural: true });
      expect(parseLine(JSON.stringify({ ...line, events: [{ ...first, v: 2 }, ...rest] }))).toEqual({
        kind: "unknown",
        structural: true,
      });
      expect(parseLine(JSON.stringify({ ...line, events: [{ ...first, title: 7 }, ...rest] }))).toEqual({
        kind: "skip",
      });
      expect(parseLine(JSON.stringify({ ...line, events: [{ ...first, h: "now" }, ...rest] }))).toEqual({
        kind: "skip",
      });
    },
  );

  it(
    "is structural if any part is, so a reader that predates batches opens the Space " +
      "read-only; one of acts only it ignores",
    () => {
      expect(parseLine(JSON.stringify({ ...line, v: 2 }))).toEqual({ kind: "unknown", structural: true });
      const acts = pack([ev({ kind: "open", idea: I1 }, { h: 5 }), ev({ kind: "open", idea: I1 }, { h: [5, 1] })]);
      expect(parseLine(JSON.stringify({ ...acts, v: 2 }))).toEqual({ kind: "unknown", structural: false });
    },
  );
});

describe("a tap option's side", () => {
  const option = { id: tid("o", 1), text: "x", side: "left" };
  const question = (options: object[]) =>
    ev(
      {
        kind: "question.add",
        by: MODEL,
        question: {
          id: tid("q", 1),
          keyPoints: [K1],
          type: "recall",
          taughtBy: { sentence: "s" },
          form: "tap",
          shape: "match",
          prompt: "p",
          options,
          key: [],
        },
      } as Draft,
      { h: 5 },
    );

  it("parses and round-trips, and an option without it still parses", () => {
    for (const options of [[option], [{ id: tid("o", 1), text: "x" }], [{ ...option, side: "right" }]]) {
      const e = question(options);
      expect(parseLine(JSON.stringify(e))).toEqual({ kind: "event", event: e });
    }
  });

  it("is damaged only when it is neither left nor right", () => {
    expect(() => question([{ ...option, side: "middle" }])).toThrow(/does not parse/);
  });

  it("is an unknown key to a reader of the old option shape, which accepts the line", () => {
    const old = obj({ id: id("o"), text: str }, {});
    const options = arr(old);
    expect(options.check([option, { id: tid("o", 2), text: "y", side: "right" }])).toBe(true);
  });
});

describe("a run of I already know this", () => {
  it("is grouped by the sitting its answers share", () => {
    const attempt = (n: string, sitting: string, at: number) =>
      ev(
        {
          kind: "attempt",
          idea: I1,
          keyPoints: [K1],
          question: tid("q", 1),
          prompt: "p",
          form: "typed",
          answer: { text: "t" },
          counts: "cold",
          via: "knowIt",
          grades: [],
          sitting: tid("t", sitting),
        },
        { id: n, h: at, at },
      );
    const evidence = idea([
      ...base(),
      attempt("a1", "1", 100 * H),
      attempt("a2", "1", 200 * H),
      attempt("a3", "2", 300 * H),
    ]).keyPoints[0]!.evidence;
    expect(evidence.map((e) => [e.via, e.sitting])).toEqual([
      ["knowIt", tid("t", 1)],
      ["knowIt", tid("t", 1)],
      ["knowIt", tid("t", 2)],
    ]);
    expect(idea([...base()]).keyPoints[0]!.evidence).toEqual([]);
  });
});

describe("card read times", () => {
  it("keep the first read of each card of each lesson, not just the latest progress", () => {
    const i = idea([
      ...base(),
      lesson(L1, 10),
      read(C1, 20 * H),
      read(C2, 30 * H),
      read(C1, 40 * H),
      read(C1, 50 * H, L2),
    ]);
    expect(i.cardReads).toEqual([
      { lesson: L1, card: C1, at: 20 * H },
      { lesson: L1, card: C2, at: 30 * H },
      { lesson: L2, card: C1, at: 50 * H },
    ]);
    expect(i.progress).toEqual({ lesson: L2, card: C1 });
  });

  it("do not depend on the order the events arrive in", () => {
    const events = [...base(), read(C1, 40 * H), read(C1, 20 * H)];
    expect(idea(events).cardReads).toEqual(idea([...events].reverse()).cardReads);
    expect(idea(events).cardReads).toEqual([{ lesson: L1, card: C1, at: 20 * H }]);
  });

  it("an idea never read has none", () => {
    expect(idea(base()).cardReads).toEqual([]);
  });
});

describe("frozen", () => {
  it("is not set by default", () => {
    expect(idea([...base(), lesson(L1, 10)]).frozen).toBe(false);
  });

  it("a report of an error or not taught on a card, or on no question, freezes the idea", () => {
    for (const what of ["error", "notTaught"] as const) {
      expect(idea([...base(), lesson(L1, 10), report({ what, card: C1 }, 20)]).frozen).toBe(true);
      expect(idea([...base(), lesson(L1, 10), report({ what }, 20)]).frozen).toBe(true);
    }
  });

  it("a report on a question or an answer does not", () => {
    expect(idea([...base(), lesson(L1, 10), report({ question: tid("q", 1) }, 20)]).frozen).toBe(false);
    expect(idea([...base(), lesson(L1, 10), report({ attempt: tid("e", "a1") }, 20)]).frozen).toBe(false);
  });

  it("a failed check freezes it; a passed one does not", () => {
    expect(idea([...base(), lesson(L1, 10), check(false, 20)]).frozen).toBe(true);
    expect(idea([...base(), lesson(L1, 10), check(true, 20)]).frozen).toBe(false);
  });

  it("ends with a new lesson, and only a later report freezes it again", () => {
    const frozen = [...base(), lesson(L1, 10), report({ card: C1 }, 20), check(false, 21)];
    expect(idea(frozen).frozen).toBe(true);
    expect(idea([...frozen, lesson(L2, 30)]).frozen).toBe(false);
    expect(idea([...frozen, lesson(L2, 30), report({ card: C1 }, 40)]).frozen).toBe(true);
  });

  it("is the same whichever order the events arrive in", () => {
    const events = [...base(), lesson(L1, 10), report({ card: C1 }, 20), lesson(L2, 30)];
    expect(idea(events).frozen).toBe(false);
    expect(idea([...events].reverse()).frozen).toBe(false);
  });

  it("a failed check of an older lesson does not freeze an idea that now shows a newer one", () => {
    const i = idea([...base(), lesson(L1, 10), lesson(L2, 20), check(false, 30, L1)]);
    expect(i.lesson?.id).toBe(L2);
    expect(i.frozen).toBe(false);
    expect(idea([...base(), lesson(L1, 10), lesson(L2, 20), check(false, 30, L2)]).frozen).toBe(true);
  });

  describe("across a split", () => {
    const I3 = tid("i", 3),
      K2 = tid("k", 2);
    const split = (h: number): Event =>
      ev(
        {
          kind: "idea.split",
          from: I1,
          into: [
            { idea: I2, pos: "a", title: "x", kind: "concept", afterThis: "", keyPoints: [{ keyPoint: K1, pos: "m" }] },
            { idea: I3, pos: "b", title: "y", kind: "concept", afterThis: "", keyPoints: [{ keyPoint: K2, pos: "m" }] },
          ],
        },
        { h },
      );
    const withK2 = (): Event[] => [
      ...base(),
      ev({ kind: "keyPoint.create", keyPoint: K2, idea: I1, pos: "n", text: "Q", by: "learner" }, { h: 4 }),
    ];
    const children = (events: Event[]) => {
      const s = replay(parsedOf(events), S);
      const all = s.areas.flatMap((a) => a.ideas);
      return [all.find((i) => i.id === I2)?.frozen, all.find((i) => i.id === I3)?.frozen];
    };

    it("a report cleared by a new lesson before the split freezes neither child", () => {
      expect(children([...withK2(), lesson(L1, 10), report({ card: C1 }, 20), lesson(L2, 30), split(40)])).toEqual([
        false,
        false,
      ]);
    });

    it("a frozen idea that is split freezes both children, which share its lesson", () => {
      expect(children([...withK2(), lesson(L1, 10), report({ card: C1 }, 20), split(40)])).toEqual([true, true]);
    });
  });

  it("holds for one idea only", () => {
    const other = [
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
        { h: 5 },
      ),
    ];
    const s = replay(parsedOf([...base(), ...other, lesson(L1, 10), report({ card: C1 }, 20)]), S);
    expect(s.areas[0]!.ideas.map((i) => [i.id, i.frozen])).toEqual([
      [I1, true],
      [I2, false],
    ]);
  });
});

describe("a highlight's place", () => {
  const place = { n: 1, before: "Each hop, ", after: " forwards them." };
  const made = (extra: object) =>
    ev({ kind: "highlight", idea: I1, lesson: L1, card: C1, quote: "the network", ...extra } as Draft, { h: 5 });

  it("parses and round-trips, and a highlight without it still parses", () => {
    for (const e of [made({ place }), made({})])
      expect(parseLine(JSON.stringify(e))).toEqual({ kind: "event", event: e });
  });

  it("is damaged only when its shape is wrong", () => {
    expect(() => made({ place: { ...place, n: -1 } })).toThrow(/does not parse/);
    expect(() => made({ place: { n: 1, before: "x" } })).toThrow(/does not parse/);
  });

  it("replays onto the idea's highlights; one made without it has none", () => {
    const old = ev({ kind: "highlight", idea: I1, lesson: L1, card: C1, quote: "the network" }, { h: 6 });
    expect(idea([...base(), made({ place }), old]).highlights.map((h) => h.place)).toEqual([place, undefined]);
  });

  it("is a key an older reader does not know, so it reads the highlight, at the words' first appearance", () => {
    // The highlight as a reader that predates `place` declares it.
    const older = obj({ idea: id("i"), lesson: hash, card: id("c"), quote: str }, { note: str });
    expect(older.check(JSON.parse(JSON.stringify(made({ place }))))).toBe(true);
    // And this reader reads a key it does not know in the same way.
    const later = { ...JSON.parse(JSON.stringify(made({ place }))), side: "left" };
    expect(parseLine(JSON.stringify(later))).toMatchObject({ kind: "event", event: { kind: "highlight", place } });
  });
});
