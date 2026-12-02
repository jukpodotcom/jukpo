import { describe, expect, it } from "vitest";
import { ev, parsedOf, tid, type At } from "../testing/testkit";
import { parseLine, type Draft, type Event } from "./events";
import { ideaIn, lessonHomes, placeOf, replay, type IdeaView, type SpaceState } from "./replay";

const S = tid("s", 1);
const A1 = tid("a", 1),
  A2 = tid("a", 2),
  A3 = tid("a", 3);
const I1 = tid("i", 1),
  I2 = tid("i", 2),
  I3 = tid("i", 3);
const K1 = tid("k", 1),
  K2 = tid("k", 2);

const make = (events: Event[]): SpaceState => replay(parsedOf(events), S);
const ideas = (s: SpaceState): IdeaView[] => s.areas.flatMap((a) => a.ideas);
const titles = (s: SpaceState, area = 0) => s.areas[area]?.ideas.map((i) => i.title);

const space = (at: At = { h: 1 }): Event => ev({ kind: "space.create", space: S, title: "Stoicism" }, at);
const area = (a = A1, pos = "m", at: At = { h: 2 }, title = "Area"): Event =>
  ev({ kind: "area.create", area: a, space: S, pos, title, afterThis: "", by: "learner" }, at);
const idea = (i = I1, a = A1, pos = "m", at: At = { h: 3 }, title = "Idea"): Event =>
  ev({ kind: "idea.create", idea: i, area: a, pos, title, ideaKind: "concept", afterThis: "", by: "learner" }, at);
const kp = (k = K1, i = I1, pos = "m", at: At = { h: 4 }, text = "Point"): Event =>
  ev({ kind: "keyPoint.create", keyPoint: k, idea: i, pos, text, by: "learner" }, at);
const base = () => [space(), area(), idea(), kp()];

describe("registers", () => {
  it("the latest event in the order wins, and a tie of time falls to the counter, then the device", () => {
    const s = make([
      ...base(),
      ev({ kind: "idea.set", idea: I1, set: { title: "from b" } }, { dev: "b", h: 10 }),
      ev({ kind: "idea.set", idea: I1, set: { title: "from a" } }, { dev: "a", h: 9 }),
    ]);
    expect(titles(s)).toEqual(["from b"]);
    const tie = make([
      ...base(),
      ev({ kind: "idea.set", idea: I1, set: { title: "a" } }, { dev: "a", h: [10, 0] }),
      ev({ kind: "idea.set", idea: I1, set: { title: "b" } }, { dev: "b", h: [10, 0] }),
    ]);
    expect(titles(tie)).toEqual(["b"]);
    const counter = make([
      ...base(),
      ev({ kind: "idea.set", idea: I1, set: { title: "a" } }, { dev: "a", h: [10, 1] }),
      ev({ kind: "idea.set", idea: I1, set: { title: "b" } }, { dev: "b", h: [10, 0] }),
    ]);
    expect(titles(counter)).toEqual(["a"]);
  });

  it("each field is its own register: two devices editing different fields lose nothing", () => {
    const s = make([
      ...base(),
      ev({ kind: "idea.set", idea: I1, set: { title: "T" } }, { dev: "a", h: 10 }),
      ev({ kind: "idea.set", idea: I1, set: { afterThis: "then" } }, { dev: "b", h: 9 }),
    ]);
    expect(ideas(s)[0]).toMatchObject({ title: "T", afterThis: "then" });
  });

  it("an idea has one place: moving it sets area and position together, the later move wins", () => {
    const s = make([
      ...base(),
      area(A2, "n", { h: 5 }),
      ev({ kind: "idea.place", idea: I1, area: A2, pos: "c" }, { dev: "b", h: 20 }),
      ev({ kind: "idea.place", idea: I1, area: A1, pos: "z" }, { dev: "a", h: 19 }),
    ]);
    expect(s.areas.map((a) => a.ideas.length)).toEqual([0, 1]);
  });
});

describe("existence", () => {
  it("a delete wins over every edit, earlier or later, and the Space shows nothing of the idea", () => {
    const edit = (h: number) => ev({ kind: "idea.set", idea: I1, set: { title: `edit ${h}` } }, { h });
    const s = make([...base(), edit(5), ev({ kind: "idea.delete", idea: I1 }, { h: 6 }), edit(7)]);
    expect(ideas(s)).toEqual([]);
    const early = make([...base(), ev({ kind: "idea.delete", idea: I1 }, { h: 1 }), edit(50)]);
    expect(ideas(early)).toEqual([]);
  });

  it("an event about an entity whose create has not arrived waits, inert, and shows when it does", () => {
    const early = ev({ kind: "idea.set", idea: I2, set: { title: "set first" } }, { dev: "b", h: 10 });
    const without = make([...base(), early]);
    expect(ideas(without).map((i) => i.id)).toEqual([I1]);
    const withCreate = make([...base(), early, idea(I2, A1, "n", { h: 5 }, "created later in time")]);
    expect(
      ideas(withCreate)
        .map((i) => i.title)
        .sort(),
    ).toEqual(["Idea", "set first"]);
  });

  it("a Space whose create has not arrived is waiting; a deleted one shows nothing", () => {
    expect(make([area(), idea()])).toMatchObject({ status: "waiting", areas: [] });
    expect(make([...base(), ev({ kind: "space.delete", space: S }, { h: 9 })])).toMatchObject({
      status: "deleted",
      areas: [],
    });
  });
});

describe("order is positions", () => {
  it("siblings are sorted by position, and equal positions fall to the id", () => {
    const s = make([
      space(),
      area(),
      idea(I2, A1, "b", { h: 3 }, "two"),
      idea(I1, A1, "a", { h: 3 }, "one"),
      idea(I3, A1, "a", { h: 3 }, "three"),
    ]);
    expect(titles(s)).toEqual(["one", "three", "two"]);
  });

  it("two devices moving different ideas touch different registers", () => {
    const s = make([
      space(),
      area(),
      idea(I1, A1, "a"),
      idea(I2, A1, "b"),
      ev({ kind: "idea.place", idea: I1, area: A1, pos: "z" }, { dev: "a", h: 9 }),
      ev({ kind: "idea.place", idea: I2, area: A1, pos: "y" }, { dev: "b", h: 9 }),
    ]);
    expect(titles(s)).toEqual(["Idea", "Idea"]);
    expect(ideas(s).map((i) => i.id)).toEqual([I2, I1]);
  });
});

describe("repair: Unsorted", () => {
  it("an idea whose area is deleted goes to Unsorted, shown last; moving it out is an ordinary place", () => {
    const deleted = [...base(), area(A2, "z", { h: 5 }, "Other"), ev({ kind: "area.delete", area: A1 }, { h: 6 })];
    const s = make(deleted);
    expect(s.areas.map((a) => a.id)).toEqual([A2, "unsorted"]);
    expect(s.areas[1]?.ideas.map((i) => i.id)).toEqual([I1]);
    const moved = make([...deleted, ev({ kind: "idea.place", idea: I1, area: A2, pos: "m" }, { h: 7 })]);
    expect(moved.areas.map((a) => a.id)).toEqual([A2]);
    expect(moved.areas[0]?.ideas.map((i) => i.id)).toEqual([I1]);
  });

  it("an idea whose area was never created is in Unsorted until it arrives", () => {
    const s = make([space(), idea(I1, A3, "m")]);
    expect(s.areas.map((a) => a.id)).toEqual(["unsorted"]);
    expect(make([space(), idea(I1, A3, "m"), area(A3, "a", { h: 2 })]).areas.map((a) => a.id)).toEqual([A3]);
  });

  it(
    "ideaIn finds an idea in whichever area it sits, Unsorted included, and nothing " +
      "for an id the Space does not show",
    () => {
      const s = make([space(), area(), idea(I1), idea(I2, A3, "n")]);
      expect(ideaIn(s, I1)?.title).toBe("Idea");
      expect(ideaIn(s, I2)).toBe(s.areas.find((a) => a.id === "unsorted")?.ideas[0]);
      expect(ideaIn(s, I3)).toBeUndefined();
    },
  );

  it("placeOf gives an idea's area, and the area's title for a breadcrumb only when it is not Unsorted", () => {
    const s = make([space(), area(), idea(I1), idea(I2, A3, "n")]);
    expect(placeOf(s, I1)).toMatchObject({ idea: { id: I1 }, area: { id: A1 }, areaTitle: "Area" });
    expect(placeOf(s, I2)).toMatchObject({ idea: { id: I2 }, area: { id: "unsorted" }, areaTitle: null });
    expect(placeOf(s, I3)).toBeNull();
  });

  it("there is no Unsorted while it has no ideas", () => {
    expect(make([space(), area()]).areas.map((a) => a.id)).toEqual([A1]);
  });
});

describe("repair: key points", () => {
  it("a key point has one place: it is never in two ideas, and the later place wins", () => {
    const s = make([
      ...base(),
      idea(I2, A1, "n", { h: 5 }),
      ev({ kind: "keyPoint.place", keyPoint: K1, idea: I2, pos: "a" }, { dev: "b", h: 8 }),
      ev({ kind: "keyPoint.place", keyPoint: K1, idea: I1, pos: "a" }, { dev: "a", h: 7 }),
    ]);
    const holders = ideas(s).filter((i) => i.keyPoints.some((k) => k.id === K1));
    expect(holders.map((i) => i.id)).toEqual([I2]);
  });

  it("a key point goes with its idea when the idea is deleted, and a must-have with its key point", () => {
    const withCriteria = [
      ...base(),
      ev({ kind: "mustHave.create", mustHave: tid("m", 1), keyPoint: K1, pos: "m", text: "must" }, { h: 5 }),
      ev({ kind: "wrong.create", wrong: tid("w", 1), keyPoint: K1, pos: "m", text: "wrong", why: "because" }, { h: 5 }),
    ];
    expect(ideas(make(withCriteria))[0]?.keyPoints[0]).toMatchObject({
      mustHaves: [{ text: "must" }],
      wrongs: [{ text: "wrong", why: "because" }],
    });
    expect(
      ideas(make([...withCriteria, ev({ kind: "keyPoint.delete", keyPoint: K1 }, { h: 6 })]))[0]?.keyPoints,
    ).toEqual([]);
    expect(ideas(make([...withCriteria, ev({ kind: "idea.delete", idea: I1 }, { h: 6 })]))).toEqual([]);
  });
});

describe("splits and merges", () => {
  const split = (): Event =>
    ev(
      {
        kind: "idea.split",
        from: I1,
        into: [
          {
            idea: I2,
            pos: "a",
            title: "first",
            kind: "concept",
            afterThis: "",
            keyPoints: [{ keyPoint: K1, pos: "m" }],
          },
          { idea: I3, pos: "b", title: "second", kind: "concept", afterThis: "", keyPoints: [] },
        ],
      },
      { h: 10 },
    );

  it("an idea split into two retires the source, makes both where it was, and moves the named key points", () => {
    const s = make([...base(), split()]);
    expect(ideas(s).map((i) => i.title)).toEqual(["first", "second"]);
    expect(ideas(s)[0]?.keyPoints.map((k) => k.id)).toEqual([K1]);
  });

  it("a key point added on a device that had not seen the split follows the source's first successor", () => {
    const s = make([...base(), split(), kp(K2, I1, "n", { dev: "b", h: 5 }, "late")]);
    expect(
      ideas(s)[0]
        ?.keyPoints.map((k) => k.id)
        .sort(),
    ).toEqual([K1, K2].sort());
  });

  it("a merge puts the named key points in the target and retires the sources", () => {
    const s = make([
      ...base(),
      idea(I2, A1, "n", { h: 5 }),
      kp(K2, I2, "m", { h: 5 }),
      ev(
        {
          kind: "idea.merge",
          from: [I1, I2],
          into: I3,
          keyPoints: [
            { keyPoint: K1, pos: "a" },
            { keyPoint: K2, pos: "b" },
          ],
        },
        { h: 10 },
      ),
      idea(I3, A1, "o", { h: 9 }, "target"),
    ]);
    expect(ideas(s).map((i) => i.title)).toEqual(["target"]);
    expect(ideas(s)[0]?.keyPoints.map((k) => k.id)).toEqual([K1, K2]);
  });

  it("an idea placed in an area that was split goes to the split's first area; in a merged one, to the target", () => {
    const areaSplit = ev(
      {
        kind: "area.split",
        from: A1,
        into: [
          { area: A2, pos: "a", title: "A two", afterThis: "", ideas: [] },
          { area: A3, pos: "b", title: "A three", afterThis: "", ideas: [] },
        ],
      },
      { h: 10 },
    );
    const s = make([...base(), areaSplit, idea(I2, A1, "n", { dev: "b", h: 5 }, "stale device")]);
    expect(s.areas.map((a) => [a.title, a.ideas.map((i) => i.title)])).toEqual([
      ["A two", ["Idea", "stale device"]],
      ["A three", []],
    ]);
    const merge = ev({ kind: "area.merge", from: [A1, A2], into: A3, ideas: [] }, { h: 10 });
    const m = make([
      space(),
      area(A1),
      area(A2, "n", { h: 2 }),
      area(A3, "z", { h: 2 }, "target"),
      idea(I1, A1),
      idea(I2, A2, "m", { h: 3 }),
      merge,
    ]);
    expect(m.areas.map((a) => [a.title, a.ideas.length])).toEqual([["target", 2]]);
  });

  it("an area-split area has the Space of its source, and an idea named in it is placed there", () => {
    const areaSplit = ev(
      {
        kind: "area.split",
        from: A1,
        into: [{ area: A2, pos: "a", title: "A two", afterThis: "", ideas: [{ idea: I1, pos: "q" }] }],
      },
      { h: 10 },
    );
    expect(make([...base(), areaSplit]).areas.map((a) => a.id)).toEqual([A2]);
  });

  it(
    "a successor chain is followed 16 steps at most; a loop is ignored; one that ends " + "nowhere ends in Unsorted",
    () => {
      const chain = (n: number): Event[] => {
        const out: Event[] = [space(), area(tid("a", 100)), idea(I1, tid("a", 100))];
        for (let k = 0; k < n; k++)
          out.push(
            area(tid("a", 101 + k), "m", { h: 2 }),
            ev({ kind: "area.merge", from: [tid("a", 100 + k)], into: tid("a", 101 + k), ideas: [] }, { h: 10 + k }),
          );
        return out;
      };
      expect(make(chain(10)).areas.map((a) => a.id)).toEqual([tid("a", 110)]);
      expect(make(chain(20)).areas.map((a) => a.id)).toEqual([tid("a", 120), "unsorted"]);
      const loop = make([
        space(),
        area(A1),
        area(A2, "n", { h: 2 }),
        idea(I1, A1),
        ev({ kind: "area.merge", from: [A1], into: A2, ideas: [] }, { h: 10 }),
        ev({ kind: "area.merge", from: [A2], into: A1, ideas: [] }, { h: 11 }),
      ]);
      // the later merge would close a loop, so it is ignored and nothing vanishes
      expect(loop.areas.map((a) => a.id)).toEqual([A2]);
    },
  );

  it("an idea made by a split inherits its source's lesson, marked stale, with no copy, until its own is set", () => {
    const lesson = (idea: typeof I1, h: number, file: string) =>
      ev({ kind: "lesson.set", idea, file, opener: "hook", cards: [], by: { provider: "openai", model: "m" } }, { h });
    const f1 = "a".repeat(32),
      f2 = "b".repeat(32);
    const s = make([...base(), lesson(I1, 6, f1), split()]);
    expect(ideas(s)[0]?.lesson).toMatchObject({ id: f1, stale: true });
    const own = make([...base(), lesson(I1, 6, f1), split(), lesson(I2, 11, f2)]);
    expect(ideas(own)[0]?.lesson).toMatchObject({ id: f2, stale: false });
  });

  it(
    "a lesson's folder is found by its id: the source's for a split part's inherited " +
      "lesson, and still after the state or the lesson is copied",
    () => {
      const lesson = (idea: typeof I1, h: number, file: string) =>
        ev(
          { kind: "lesson.set", idea, file, opener: "hook", cards: [], by: { provider: "openai", model: "m" } },
          { h },
        );
      const f1 = "a".repeat(32),
        f2 = "b".repeat(32);
      const s = make([...base(), lesson(I1, 6, f1), split(), lesson(I2, 11, f2)]);
      const [part1, part2] = ideas(s);
      expect(part1!.lesson!.id).toBe(f2);
      expect(lessonHomes(s, part1!.lesson!.id)).toEqual([I2]);
      // the other part shows its source's lesson: the source's folder, not its own
      expect(part2!.lesson).toMatchObject({ id: f1, stale: true });
      expect(lessonHomes(s, part2!.lesson!.id)).toEqual([I1]);
      // a copy of the state, or of the lesson, loses nothing: the answer hangs on the id, not on any object
      const copy = structuredClone({ ...part2!.lesson! });
      expect(lessonHomes({ ...s }, copy.id)).toEqual([I1]);
      expect(lessonHomes(s, "c".repeat(32) as never)).toEqual([]);
    },
  );

  it(
    "a Space split gives each named area its new Space, in the listed order, and the " +
      "source's others follow the first",
    () => {
      const S2 = tid("s", 2),
        S3 = tid("s", 3);
      const events = [
        space(),
        area(A1, "a"),
        area(A2, "b", { h: 2 }),
        area(A3, "c", { h: 2 }),
        idea(I1, A1),
        idea(I2, A2, "m", { h: 3 }),
        idea(I3, A3, "m", { h: 3 }),
      ];
      const splitS = ev(
        {
          kind: "space.split",
          from: S,
          into: [
            { space: S2, title: "Part one", areas: [A1] },
            { space: S3, title: "Part two", areas: [A2, A3] },
          ],
        },
        { h: 10 },
      );
      const all = [...events, splitS];
      expect(replay(parsedOf(all), S)).toMatchObject({ status: "retired", successor: S2 });
      expect(replay(parsedOf(all), S2).areas.map((a) => a.id)).toEqual([A1]);
      expect(replay(parsedOf(all), S3).areas.map((a) => a.id)).toEqual([A2, A3]);
      const late = [...all, area(tid("a", 9), "z", { dev: "b", h: 5 }, "late")];
      expect(replay(parsedOf(late), S2).areas.map((a) => a.title)).toEqual(["Area", "late"]);
    },
  );
});

describe("builds-on", () => {
  const on = (idea: typeof I1, target: typeof I1, h: number, value = true): Event =>
    ev({ kind: "buildsOn.set", idea, on: target, value }, { h });
  const two = () => [...base(), idea(I2, A1, "n", { h: 5 })];
  it("a builds-on that would close a cycle is ignored, the later in the order first", () => {
    const s = make([...two(), on(I1, I2, 6), on(I2, I1, 7)]);
    expect(ideas(s).map((i) => i.buildsOn)).toEqual([[I2], []]);
  });
  it("one to a gone idea is not shown, and one to an idea outside the Space is listed apart", () => {
    const outside = tid("i", 99);
    const s = make([...two(), on(I1, I2, 6), on(I1, outside, 6), ev({ kind: "idea.delete", idea: I2 }, { h: 8 })]);
    expect(ideas(s)[0]).toMatchObject({ buildsOn: [], buildsOnElsewhere: [outside] });
    expect(ideas(make([...two(), on(I1, I2, 6), on(I1, I2, 7, false)]))[0]?.buildsOn).toEqual([]);
  });
});

describe("evidence and the cold rule", () => {
  const H = 3_600_000;
  const attempt = (id: string, at: number, counts: "cold" | "practice" = "cold", keyPoints = [K1]): Event =>
    ev(
      {
        kind: "attempt",
        idea: I1,
        keyPoints,
        question: tid("q", 1),
        prompt: "p",
        form: "typed",
        answer: { text: "t" },
        counts,
        via: "sitting",
        grades: [],
      },
      { id, h: at, at, dev: id.startsWith("b") ? "b" : "a" },
    );
  const counts = (s: SpaceState) => ideas(s)[0]?.keyPoints[0]?.evidence.map((e) => [e.id, e.counts]);

  it(
    "of two cold attempts on one key point within 16 hours the later in the order is " +
      "practice, whichever device's arrive first",
    () => {
      const first = attempt("a1", 100 * H),
        second = attempt("b1", 110 * H);
      expect(counts(make([...base(), first, second]))).toEqual([
        [tid("e", "a1"), "cold"],
        [tid("e", "b1"), "practice"],
      ]);
      expect(counts(make([...base(), second, first]))).toEqual([
        [tid("e", "a1"), "cold"],
        [tid("e", "b1"), "practice"],
      ]);
      expect(counts(make([...base(), first, attempt("b2", 117 * H)]))?.map((c) => c[1])).toEqual(["cold", "cold"]);
    },
  );

  it("is per key point, and a practice claim stays practice", () => {
    const s = make([
      ...base(),
      idea(I2, A1, "n", { h: 5 }),
      kp(K2, I2, "m", { h: 5 }),
      attempt("a1", 100 * H, "cold", [K1]),
      attempt("a2", 101 * H, "cold", [K2]),
      attempt("a3", 102 * H, "practice", [K1]),
    ]);
    expect(ideas(s).map((i) => i.keyPoints[0]?.evidence.map((e) => e.counts))).toEqual([
      ["cold", "practice"],
      ["cold"],
    ]);
  });

  it("a reported error cancels only that answer, which then neither counts nor makes the next one practice", () => {
    const s = make([
      ...base(),
      attempt("a1", 100 * H),
      attempt("b1", 101 * H),
      ev({ kind: "report", what: "error", idea: I1, attempt: tid("e", "a1") }, { h: 102 * H }),
    ]);
    expect(ideas(s)[0]?.keyPoints[0]?.evidence.map((e) => [e.counts, e.cancelled])).toEqual([
      ["practice", true],
      ["cold", false],
    ]);
  });

  it("evidence follows its key point across a split, and later model grades join the attempt's own", () => {
    const grade = ev(
      {
        kind: "grade",
        attempt: tid("e", "a1"),
        grade: { by: { kind: "model", provider: "openai", model: "m" }, points: { [K1]: { mark: "gotIt" } } },
      },
      { h: 200 * H },
    );
    const s = make([...base(), attempt("a1", 100 * H), grade]);
    expect(ideas(s)[0]?.keyPoints[0]?.evidence[0]?.grades).toHaveLength(1);
  });
});

describe("what is read", () => {
  const line = (draft: Draft, at: At = {}) => JSON.stringify(ev(draft, at));

  it("a repeated event id counts once", () => {
    const one = line({ kind: "space.create", space: S, title: "T" }, { id: "dup", h: 1 });
    const copy = one.replace('"title":"T"', '"title":"Other"');
    const parsed = [one, copy].map(parseLine);
    expect(replay(parsed, S).title).toBe("T");
  });

  it(
    "an unknown kind with map: true makes the Space read-only; without it, it is only " +
      "ignored; a newer version counts as unknown",
    () => {
      const env = { id: tid("e", "u1"), v: 1, h: [5, 0], dev: tid("d", "a"), at: 5, tz: 0 };
      const unknownStructural = parseLine(JSON.stringify({ ...env, kind: "idea.explode", map: true, idea: I1 }));
      const unknownEvidence = parseLine(JSON.stringify({ ...env, kind: "telemetry", n: 1 }));
      const newer = parseLine(JSON.stringify({ ...env, kind: "idea.set", v: 2, map: true, idea: I1, set: {} }));
      const base1 = parsedOf(base());
      expect(unknownStructural).toEqual({ kind: "unknown", structural: true });
      expect(unknownEvidence).toEqual({ kind: "unknown", structural: false });
      expect(newer).toEqual({ kind: "unknown", structural: true });
      expect(replay([...base1, unknownStructural], S).readOnly).toBe(true);
      expect(replay([...base1, newer], S).readOnly).toBe(true);
      expect(replay([...base1, unknownEvidence], S).readOnly).toBe(false);
    },
  );

  it("a line that is not JSON, not an envelope, or a known kind with the wrong shape is skipped", () => {
    const good = JSON.parse(line({ kind: "idea.set", idea: I1, set: { title: "x" } }));
    expect(parseLine("{ torn")).toEqual({ kind: "skip" });
    expect(parseLine("[]")).toEqual({ kind: "skip" });
    expect(parseLine(JSON.stringify({ ...good, idea: "not-an-id" }))).toEqual({ kind: "skip" });
    expect(parseLine(JSON.stringify({ ...good, set: { title: 5 } }))).toEqual({ kind: "skip" });
    expect(parseLine(JSON.stringify({ ...good, h: [1] }))).toEqual({ kind: "skip" });
    expect(parseLine(JSON.stringify({ ...good, v: 0 }))).toEqual({ kind: "skip" });
    expect(parseLine(JSON.stringify({ ...good, extraFieldFromANewerJukpo: 1 })).kind).toBe("event");
  });
});

describe("retirements that cannot stand", () => {
  const areaMerge = (from: (typeof A1)[], into: typeof A1, h: number, dev = "a") =>
    ev({ kind: "area.merge", from, into, ideas: [] }, { h, dev });

  it(
    "a retirement that would close a successor loop is ignored, the later in the " + "order first, so nothing vanishes",
    () => {
      const s = make([
        space(),
        area(A1),
        area(A2, "n", { h: 2 }),
        idea(I1, A1),
        idea(I2, A2, "m", { h: 3 }),
        areaMerge([A1], A2, 10),
        areaMerge([A2], A1, 11, "b"),
      ]);
      expect(s.areas.map((a) => [a.id, a.ideas.length])).toEqual([[A2, 2]]);
      const flipped = make([
        space(),
        area(A1),
        area(A2, "n", { h: 2 }),
        idea(I1, A1),
        idea(I2, A2, "m", { h: 3 }),
        areaMerge([A1], A2, 11),
        areaMerge([A2], A1, 10, "b"),
      ]);
      expect(flipped.areas.map((a) => [a.id, a.ideas.length])).toEqual([[A1, 2]]);
    },
  );

  it("a merge of a thing into itself retires nothing", () => {
    const s = make([space(), area(A1), idea(I1, A1), areaMerge([A1], A1, 10)]);
    expect(s.areas.map((a) => [a.id, a.ideas.length])).toEqual([[A1, 1]]);
    const m = make([
      ...base(),
      idea(I2, A1, "n", { h: 5 }),
      ev({ kind: "idea.merge", from: [I2], into: I2, keyPoints: [] }, { h: 10 }),
    ]);
    expect(ideas(m).map((i) => i.id)).toEqual([I1, I2]);
  });

  it("crossed Space merges leave one Space standing", () => {
    const S2 = tid("s", 2);
    const merge = (from: typeof S, into: typeof S, h: number, dev: string) =>
      ev({ kind: "space.merge", from: [from], into }, { h, dev });
    const one = [
      ev({ kind: "space.create", space: S2, title: "Y" }, { h: 1 }),
      merge(S, S2, 10, "a"),
      merge(S2, S, 11, "b"),
    ];
    const all = [...base(), ...one];
    expect([replay(parsedOf(all), S).status, replay(parsedOf(all), S2).status].sort()).toEqual(["live", "retired"]);
  });

  it(
    "a merge into something deleted concurrently does not retire its sources: ideas, " + "areas and Spaces stay live",
    () => {
      const ia = [...base(), idea(I2, A1, "n", { h: 5 }), kp(K2, I2, "m", { h: 5 })];
      const m = make([
        ...ia,
        ev({ kind: "idea.merge", from: [I1], into: I2, keyPoints: [{ keyPoint: K1, pos: "a" }] }, { h: 10 }),
        ev({ kind: "idea.delete", idea: I2 }, { h: 9, dev: "b" }),
      ]);
      expect(ideas(m).map((i) => i.id)).toEqual([I1]);
      expect(ideas(m)[0]?.keyPoints.map((k) => k.id)).toContain(K1);
      const a = make([
        space(),
        area(A1),
        area(A2, "n", { h: 2 }),
        idea(I1, A1),
        areaMerge([A1], A2, 10),
        ev({ kind: "area.delete", area: A2 }, { h: 9, dev: "b" }),
      ]);
      expect(a.areas.map((x) => x.id)).toEqual([A1]);
      const S2 = tid("s", 2);
      const spaces = [
        ...base(),
        ev({ kind: "space.create", space: S2, title: "Y" }, { h: 1 }),
        ev({ kind: "space.merge", from: [S], into: S2 }, { h: 10 }),
        ev({ kind: "space.delete", space: S2 }, { h: 9, dev: "b" }),
      ];
      expect(replay(parsedOf(spaces), S).status).toBe("live");
    },
  );
});
