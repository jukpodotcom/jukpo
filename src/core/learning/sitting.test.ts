import { describe, expect, it } from "vitest";
import type { IdeaId, KeyPointId } from "../ids";
import { fakePort } from "../testing/fake-port";
import { openRecord } from "../record/record";
import type { SpaceState } from "../record/replay";
import type { Grade } from "../types";
import { learningOf, type SpaceLearning } from "./index";
import { DEFAULT_RULES } from "./rules";
import {
  awayFor,
  canSit,
  chooseSpace,
  closeOf,
  createVisit,
  lessonNext,
  practisable,
  type Context,
  type Intent,
  type Item,
  type Visit,
} from "./sitting";

const DAY = 86_400_000;
const NOW = 1_000 * DAY;
const MODEL = { provider: "openai", model: "m" } as const;
const R = DEFAULT_RULES;

interface Spec {
  title: string;
  /** The area it is in (default "A"). */
  area?: string;
  points?: number;
  /** The lesson's cards were read this many days ago (null: never opened). */
  readDaysAgo: number | null;
  /** Cards read (of 3) when the lesson is half read. */
  half?: boolean;
  /** Cold answers on every point: how many days ago each, each a success. */
  successesDaysAgo?: number[];
  /** The titles of the ideas it builds on (made before it). */
  buildsOn?: string[];
}

/**
 * One Space, ideas as specified, on the real record and the fake clock. A point read days ago and never answered is
 * ready; one read today is not.
 */
async function world(specs: Spec[]) {
  const port = fakePort({}, { now: NOW });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const areas = new Map<string, Awaited<ReturnType<typeof space.outline.addArea>>>();
  const ideas: { id: IdeaId; points: KeyPointId[] }[] = [];
  const byTitle = new Map<string, IdeaId>();
  for (const spec of specs) {
    if (!areas.has(spec.area ?? "A"))
      areas.set(spec.area ?? "A", await space.outline.addArea({ title: spec.area ?? "A" }));
    const idea = await space.outline.addIdea(areas.get(spec.area ?? "A")!, { title: spec.title, kind: "concept" });
    byTitle.set(spec.title, idea);
    for (const on of spec.buildsOn ?? []) await space.outline.buildOn(idea, byTitle.get(on)!);
    const points: KeyPointId[] = [];
    for (let i = 0; i < (spec.points ?? 1); i++)
      points.push(await space.outline.addKeyPoint(idea, `${spec.title} point ${i + 1}`));
    const tap = (kp: KeyPointId, n: number) => ({
      keyPoints: [kp],
      asks: (["classify", "predict", "explain"] as const)[n % 3]!,
      form: "tap" as const,
      shape: "choose" as const,
      taughtBy: { sentence: "t" },
      prompt: `${spec.title} ${kp} q${n}`,
      options: [{ text: "right" }, { text: "wrong" }],
      key: [0],
    });
    await space.teaching.setTeaching(idea, {
      lesson: {
        opener: { kind: "problem", text: "o" },
        cards: [
          { text: "c1", keyPoints: points },
          { text: "c2", keyPoints: points },
          { text: "c3", keyPoints: points },
        ],
        by: MODEL,
      },
      criteria: points.map((keyPoint) => ({
        keyPoint,
        mustHaves: ["m"],
        wrongs: [],
        targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
      })),
      checklist: [],
      questions: [
        {
          questions: [
            ...points.flatMap((kp) => [0, 1, 2, 3, 4, 5].map((n) => tap(kp, n))),
            ...(points.length > 1
              ? [
                  {
                    keyPoints: points,
                    asks: "predict" as const,
                    form: "typed" as const,
                    taughtBy: { sentence: "t" },
                    prompt: `${spec.title} whole`,
                    reference: "r",
                  },
                ]
              : []),
          ],
          by: MODEL,
        },
      ],
    });
    if (spec.readDaysAgo !== null) {
      port.time.now = NOW - spec.readDaysAgo * DAY;
      await space.outline.set(idea, { opened: true });
      const lesson = (await space.teaching.lesson(idea))!;
      const cards = spec.half ? lesson.cards.slice(0, 1) : lesson.cards;
      for (const c of cards) await space.outline.set(idea, { progress: { lesson: lesson.id, card: c.card } });
    }
    const state = await space.state();
    const view = state.areas.flatMap((a) => a.ideas).find((i) => i.id === idea)!;
    for (const [n, ago] of (spec.successesDaysAgo ?? []).entries()) {
      port.time.now = NOW - ago * DAY;
      for (const kp of points) {
        const id = view.keyPoints.find((k) => k.id === kp)!.bank.filter((b) => b.form === "tap")[n % 6]!.id;
        await space.evidence.recordAttempt({
          idea,
          keyPoints: [kp],
          question: id,
          prompt: "p",
          form: "tap",
          answer: { options: [] },
          counts: "cold",
          via: "free",
          grades: [{ by: { kind: "code" }, points: { [kp]: { mark: "gotIt" } } }],
        });
      }
    }
    ideas.push({ id: idea, points });
    port.time.now = NOW;
  }
  const state = await space.state();
  return { port, space, spaceId, state, ideas, learning: learningOf(state, R, NOW) };
}

const ctx = (
  w: { state: SpaceState; learning: SpaceLearning },
  intent: Intent = "review",
  extra: Partial<Context> = {},
): Context => ({
  state: w.state,
  learning: w.learning,
  rules: R,
  now: NOW,
  dayStart: NOW - DAY / 2,
  request: { intent },
  overviewToShow: false,
  ...extra,
});

/**
 * Runs a visit the way the service does, without answering anything: each item is given and done, up to "everything".
 */
function run(c: Context, plan: Visit = createVisit(), limit = 80): Item[] {
  const items: Item[] = [];
  for (let i = 0; i < limit; i++) {
    const item = plan.next(c);
    items.push(item);
    plan.done(item, item.kind === "question" ? item.points : []);
    if (item.kind === "everything") break;
  }
  return items;
}
const kinds = (items: Item[]) => items.map((i) => i.kind);
const ideaOf = (item: Item): IdeaId | null => ("idea" in item ? item.idea : null);

/**
 * Runs a visit on the record, answering each question as `mark` says (a miss is Not yet), the record read again after
 * each: what the service does with a learner who answers. Returns the items, as `kind:title`.
 */
async function visit(
  w: Awaited<ReturnType<typeof world>>,
  intent: Intent,
  mark: (item: Item, n: number) => "gotIt" | "notYet",
  plan: Visit = createVisit(),
): Promise<string[]> {
  const seen: string[] = [];
  for (let n = 0; n < 40; n++) {
    const state = await w.space.state();
    const item = plan.next(ctx({ state, learning: learningOf(state, R, NOW) }, intent));
    const title = ideaOf(item) ? state.areas.flatMap((a) => a.ideas).find((i) => i.id === ideaOf(item))!.title : "";
    seen.push(title ? `${item.kind}:${title}` : item.kind);
    if (item.kind === "everything") break;
    const point = item.kind === "question" ? item.points[0]! : "point" in item ? item.point : null;
    if (point && item.kind !== "reteach") {
      const k = state.areas
        .flatMap((a) => a.ideas)
        .flatMap((i) => i.keyPoints)
        .find((x) => x.id === point)!;
      // A re-ask is practice; a review question and practice count as any answer does.
      const reask = item.kind === "reask";
      const why = reask ? { why: "reAsk" as const } : {};
      await w.space.evidence.recordAttempt({
        idea: ideaOf(item)!,
        keyPoints: [point],
        question: k.bank[n % k.bank.length]!.id,
        prompt: "p",
        form: "tap",
        answer: { options: [] },
        counts: reask ? "practice" : "cold",
        ...why,
        via: "sitting",
        grades: [{ by: { kind: "code" }, points: { [point]: { mark: mark(item, n) } } }],
      });
      plan.done(item, [point]);
    } else plan.done(item);
  }
  return seen;
}

describe("choosing the Space", () => {
  it(
    "for review or both, the one with the most at-risk ready points; to learn, the first with " +
      "a lesson; none if nothing fits",
    async () => {
      const calm = await world([{ title: "A", readDaysAgo: 1.1 }]);
      const risky = await world([{ title: "B", readDaysAgo: 30 }]);
      const fresh = await world([{ title: "C", readDaysAgo: null }]);
      const empty = await world([]);
      expect(
        chooseSpace(
          [
            { id: "calm", ...calm },
            { id: "risky", ...risky },
          ],
          "both",
        ),
      ).toBe("risky");
      expect(
        chooseSpace(
          [
            { id: "calm", ...calm },
            { id: "risky", ...risky },
          ],
          "review",
        ),
      ).toBe("risky");
      expect(
        chooseSpace(
          [
            { id: "calm", ...calm },
            { id: "fresh", ...fresh },
          ],
          "both",
        ),
      ).toBe("calm");
      expect(
        chooseSpace(
          [
            { id: "calm", ...calm },
            { id: "fresh", ...fresh },
          ],
          "learn",
        ),
      ).toBe("fresh");
      expect(chooseSpace([{ id: "fresh", ...fresh }], "review")).toBeNull();
      expect(
        chooseSpace(
          [
            { id: "empty", ...empty },
            { id: "fresh", ...fresh },
          ],
          "both",
        ),
      ).toBe("fresh");
      expect(chooseSpace([{ id: "empty", ...empty }], "both")).toBeNull();
    },
  );

  it(
    "review needs a ready point, learn a lesson to go on with or begin, both either, practice " +
      "a begun idea with questions",
    async () => {
      const calm = await world([{ title: "A", readDaysAgo: 3 }]);
      const fresh = await world([{ title: "C", readDaysAgo: null }]);
      const today = await world([{ title: "T", readDaysAgo: 0.1 }]);
      const empty = await world([]);
      const can = (w: Awaited<ReturnType<typeof world>>) =>
        (["review", "learn", "both", "practice"] as const).map((i) => canSit(w.learning, i, w.state));
      expect(can(calm)).toEqual([true, false, true, true]);
      expect(can(fresh)).toEqual([false, true, true, false]);
      // Read today: nothing ready, no lesson left, but it can be practised.
      expect(can(today)).toEqual([false, false, false, true]);
      for (const intent of ["review", "learn", "both", "practice"] as const)
        expect(canSit(empty.learning, intent, empty.state)).toBe(false);
    },
  );

  it(
    "review needs a ready point with a question to ask: a due point whose every question was " +
      "withdrawn starts no review",
    async () => {
      const w = await world([{ title: "A", readDaysAgo: 3 }]);
      for (const q of w.state.areas[0]!.ideas[0]!.keyPoints[0]!.bank)
        await w.space.teaching.retireQuestion(q.id, "reported");
      const state = await w.space.state();
      const after = { state, learning: learningOf(state, R, NOW) };
      expect(after.learning.ready).toHaveLength(1);
      expect(canSit(after.learning, "review", state)).toBe(false);
      expect(chooseSpace([{ id: "S", ...after }], "review")).toBeNull();
      expect(createVisit().next(ctx(after))).toMatchObject({ kind: "everything", more: { review: false } });
    },
  );

  it("the lesson Learn gives is the half-finished idea, else the next new one", async () => {
    const w = await world([
      { title: "Unread", readDaysAgo: null },
      { title: "Half", readDaysAgo: 0.1, half: true },
    ]);
    expect(lessonNext(w.state, w.learning)).toEqual({ kind: "continue", idea: w.ideas[1]!.id });
    expect(lessonNext(w.state, w.learning, new Set([w.ideas[1]!.id]))).toEqual({ kind: "new", idea: w.ideas[0]!.id });
  });
});

describe("a visit to review", () => {
  it("asks every ready point, riskiest first, however many, and gives no lesson", async () => {
    const w = await world([
      ...Array.from({ length: 12 }, (_, i) => ({ title: `Idea ${i}`, readDaysAgo: 3 + i * 0.5 })),
      { title: "Half", readDaysAgo: 0.1, half: true },
      { title: "Unread", readDaysAgo: null },
    ]);
    const items = run(ctx(w, "review"));
    expect(kinds(items)).toEqual([...Array(12).fill("question"), "everything"]);
    expect(ideaOf(items[0]!)).toBe(w.ideas[11]!.id);
    expect(items.at(-1)).toMatchObject({ more: { review: false, newIdea: true } });
  });

  it("nothing ready and nothing new: everything, at once", async () => {
    const w = await world([{ title: "Done", readDaysAgo: 0.1 }]);
    expect(run(ctx(w, "review"))).toEqual([
      { kind: "everything", more: { review: false, newIdea: false, manyNewToday: false, practice: true } },
    ]);
  });
});

describe("a visit for both", () => {
  const wide = [
    { title: "Pre", readDaysAgo: 3 },
    ...Array.from({ length: 7 }, (_, i) => ({ title: `Other ${i}`, readDaysAgo: 5 + i })),
    { title: "Next", readDaysAgo: null, buildsOn: ["Pre"], points: 2 },
  ];

  it(
    "asks what the next lesson builds on first, then `reviewBlock` other ready points, " +
      "riskiest first; then the lesson (whose wrap-up is the idea session's)",
    async () => {
      const w = await world(wide);
      const items = run(ctx(w, "both"));
      expect(kinds(items)).toEqual(["question", ...Array(R.reviewBlock).fill("question"), "new", "everything"]);
      // The prerequisite, though the least at risk, is first; then the riskiest others.
      expect(ideaOf(items[0]!)).toBe(w.ideas[0]!.id);
      expect(items.slice(1, 1 + R.reviewBlock).map(ideaOf)).toEqual([7, 6, 5, 4, 3].map((i) => w.ideas[i]!.id));
      // Two ready points were left: Keep going offers more review.
      expect(items.at(-1)).toMatchObject({ more: { review: true } });
    },
  );

  it("Keep going with review asks the ready points left, then says everything again", async () => {
    const w = await world(wide);
    const c = ctx(w, "both");
    const plan = createVisit();
    run(c, plan);
    plan.keepGoing("review");
    const items = run(c, plan);
    expect(kinds(items)).toEqual(["question", "question", "everything"]);
    expect(items.slice(0, 2).map(ideaOf)).toEqual([2, 1].map((i) => w.ideas[i]!.id));
    expect(items.at(-1)).toMatchObject({ more: { review: false } });
  });

  it("with no lesson to give, reviews everything ready", async () => {
    const w = await world(Array.from({ length: 8 }, (_, i) => ({ title: `Idea ${i}`, readDaysAgo: 3 + i })));
    expect(kinds(run(ctx(w, "both")))).toEqual([...Array(8).fill("question"), "everything"]);
  });

  it("with nothing ready, goes straight to the half-finished idea", async () => {
    const w = await world([
      { title: "Half", readDaysAgo: 0.1, half: true },
      { title: "Unread", readDaysAgo: null },
    ]);
    const items = run(ctx(w, "both"));
    expect(kinds(items)).toEqual(["continue", "everything"]);
    expect(items[0]).toMatchObject({ idea: w.ideas[0]!.id });
  });
});

describe("a visit to learn", () => {
  it("warms up only on what the lesson builds on, then gives the lesson", async () => {
    const w = await world([
      { title: "Pre", readDaysAgo: 3 },
      { title: "Other", readDaysAgo: 9 },
      { title: "Next", readDaysAgo: null, buildsOn: ["Pre"] },
    ]);
    const items = run(ctx(w, "learn"));
    expect(kinds(items)).toEqual(["question", "new", "everything"]);
    expect(ideaOf(items[0]!)).toBe(w.ideas[0]!.id);
    expect(items.at(-1)).toMatchObject({ more: { review: true } });
  });

  it("is not held back by a long time away: the intent decides", async () => {
    const w = await world([
      { title: "Due", readDaysAgo: 30 },
      { title: "Unread", readDaysAgo: null },
    ]);
    expect(kinds(run(ctx(w, "learn")))).toEqual(["new", "everything"]);
  });
});

describe("a miss", () => {
  it(
    "is taught again next, then asked again once `relearnSpacing` other questions came " + "between, until right once",
    async () => {
      const w = await world([
        { title: "A", readDaysAgo: 6 },
        { title: "B", readDaysAgo: 5 },
        { title: "C", readDaysAgo: 4 },
        { title: "D", readDaysAgo: 3 },
      ]);
      // A is missed the first time it is asked, and right when asked again.
      const firstAsk = new Set<string>();
      const seen = await visit(w, "review", (item) => {
        const first = !firstAsk.has(ideaOf(item)!);
        firstAsk.add(ideaOf(item)!);
        return item.kind === "question" && ideaOf(item) === w.ideas[0]!.id && first ? "notYet" : "gotIt";
      });
      expect(R.relearnSpacing).toBe(2);
      expect(seen).toEqual([
        "question:A",
        "reteach:A",
        "question:B",
        "question:C",
        "reask:A",
        "question:D",
        "everything",
      ]);
    },
  );

  it(
    "missed again on its re-ask is asked again (not taught again) up to `relearnTries` times, " +
      "the last ones when nothing else is left",
    async () => {
      const w = await world([
        { title: "A", readDaysAgo: 6 },
        { title: "B", readDaysAgo: 5 },
        { title: "C", readDaysAgo: 4 },
        { title: "D", readDaysAgo: 3 },
      ]);
      const seen = await visit(w, "review", (item) => (ideaOf(item) === w.ideas[0]!.id ? "notYet" : "gotIt"));
      expect(R.relearnTries).toBe(3);
      expect(seen).toEqual([
        "question:A",
        "reteach:A",
        "question:B",
        "question:C",
        "reask:A",
        "question:D",
        "reask:A",
        "reask:A",
        "everything",
      ]);
    },
  );

  it(
    "left by an earlier visit today is asked again without a lesson first, unless it was " + "itself a re-ask",
    async () => {
      const w = await world([
        { title: "A", readDaysAgo: 3 },
        { title: "B", readDaysAgo: 0.1 },
      ]);
      const [a, b] = w.state.areas[0]!.ideas;
      const miss = (idea: typeof a, why?: "reAsk") =>
        w.space.evidence.recordAttempt({
          idea: idea!.id,
          keyPoints: [idea!.keyPoints[0]!.id],
          question: idea!.keyPoints[0]!.bank[0]!.id,
          prompt: "p",
          form: "tap",
          answer: { options: [] },
          counts: why ? "practice" : "cold",
          ...(why ? { why } : {}),
          via: "sitting",
          grades: [{ by: { kind: "code" }, points: { [idea!.keyPoints[0]!.id]: { mark: "notYet" } } }],
        });
      await miss(a);
      await miss(b, "reAsk");
      // Answered right: the visit goes on.
      expect(await visit(w, "review", () => "gotIt")).toEqual(["reask:A", "everything"]);
    },
  );
});

describe("everything, and Keep going", () => {
  it("Keep going with a new idea gives one (the half-finished first), then says everything again", async () => {
    const w = await world([
      { title: "Half", readDaysAgo: 0.1, half: true },
      { title: "Unread", readDaysAgo: null },
      { title: "Later", readDaysAgo: null },
    ]);
    const c = ctx(w, "both");
    const plan = createVisit();
    expect(kinds(run(c, plan))).toEqual(["continue", "everything"]);
    plan.keepGoing("new");
    // The half-finished one is over; the next new one is given, once.
    expect(kinds(run(c, plan))).toEqual(["new", "everything"]);
  });

  it(
    "the offer says whether more review, a new idea, practice, or a quiet note about several " +
      "new ideas today is there",
    async () => {
      const w = await world([
        { title: "One", readDaysAgo: 0.2 },
        { title: "Two", readDaysAgo: 0.1 },
        { title: "Unread", readDaysAgo: null },
      ]);
      const end = run(ctx(w, "review")).at(-1)!;
      expect(end).toEqual({
        kind: "everything",
        more: { review: false, newIdea: true, manyNewToday: true, practice: true },
      });
      const one = await world([
        { title: "One", readDaysAgo: 0.2 },
        { title: "Unread", readDaysAgo: null },
      ]);
      expect(run(ctx(one, "review")).at(-1)).toMatchObject({
        more: { newIdea: true, manyNewToday: false, practice: true },
      });
    },
  );

  it("Keep going with practice practises what is begun, round and round, as a practice visit does", async () => {
    const w = await world([
      { title: "One", points: 2, readDaysAgo: 0.2 },
      { title: "Old", readDaysAgo: 9 },
    ]);
    const c = ctx(w, "review");
    const plan = createVisit();
    expect(kinds(run(c, plan))).toEqual(["question", "everything"]);
    expect(createVisit().next(c)).toMatchObject({ kind: "question" });
    plan.keepGoing("practice");
    expect(kinds(run(c, plan, 7))).toEqual(Array(7).fill("practice"));
  });
});

describe("a practice visit", () => {
  it(
    "asks the begun ideas' points, the weakest first, mixed across ideas, round and round; an " +
      "idea not begun is not asked",
    async () => {
      // Old: read 9 days ago, at step 0. Strong: two successes, a step up. One: read today, two points. New: never
      // read.
      const w = await world([
        { title: "One", points: 2, readDaysAgo: 0.2 },
        { title: "Old", readDaysAgo: 9 },
        { title: "Strong", readDaysAgo: 12, successesDaysAgo: [11, 8] },
        { title: "New", readDaysAgo: null },
      ]);
      const items = run(ctx(w, "practice"), createVisit(), 8);
      expect(kinds(items)).toEqual(Array(8).fill("practice"));
      const title = (i: Item) => ["One", "Old", "Strong", "New"][w.ideas.findIndex((x) => x.id === ideaOf(i))];
      // Step 0 before the stronger point, the longest unseen first; then the next idea, never the same one twice
      // running while another of the least asked is there; every point once before any twice.
      expect(items.slice(0, 4).map(title)).toEqual(["Old", "One", "Strong", "One"]);
      expect(new Set(items.slice(0, 4).map((i) => (i as { point: string }).point)).size).toBe(4);
      expect(items.map(title)).not.toContain("New");
    },
  );

  it("a miss in a practice visit is re-taught and asked again, as in any visit", async () => {
    const w = await world([
      { title: "A", readDaysAgo: 0.2 },
      { title: "B", readDaysAgo: 0.2 },
    ]);
    const seen = await visit(w, "practice", (item, n) => (n === 0 ? "notYet" : "gotIt"));
    expect(seen.slice(0, 3)).toEqual(["practice:A", "reteach:A", "practice:B"]);
    // Asked again once others came between (the round reaches it first here), and the visit goes round and round.
    expect(seen.slice(3).some((s) => s.endsWith(":A"))).toBe(true);
    expect(seen).not.toContain("everything");
  });

  it("the planner never closes a visit: only the learner stops it", async () => {
    const w = await world([{ title: "Done", readDaysAgo: 0.1 }]);
    expect(createVisit().next(ctx(w, "both")).kind).toBe("everything");
  });
});

describe("back after a break", () => {
  it("is said for the close's first line only, and not within the rules' days or with no answer ever", async () => {
    const w = await world([]);
    expect(awayFor({ ...w.state, lastActivity: NOW - 21 * DAY }, R, NOW)).toBe(21);
    expect(awayFor({ ...w.state, lastActivity: NOW - 3 * DAY }, R, NOW)).toBeNull();
    expect(awayFor({ ...w.state, lastActivity: null }, R, NOW)).toBeNull();
  });
});

describe("an idea's points together", () => {
  it("ask one combined typed question for the points that are ready, and not again for them", async () => {
    const w = await world([{ title: "Two", points: 3, readDaysAgo: 3 }]);
    const items = run(ctx(w));
    expect(items[0]).toMatchObject({ kind: "question", points: w.ideas[0]!.points });
    expect(kinds(items)).toEqual(["question", "everything"]);
  });
});

describe("the big picture", () => {
  it("is the first item, once", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 3 }]);
    expect(kinds(run(ctx(w, "review", { overviewToShow: true })))).toEqual(["overview", "question", "everything"]);
  });
});

describe("the close", () => {
  it("leads with what stuck from confirmed grades, names what is pending, and counts practice by reason", async () => {
    const w = await world([
      { title: "A", readDaysAgo: 3 },
      { title: "B", readDaysAgo: 3 },
    ]);
    const before = w.learning;
    const [a, b] = w.state.areas[0]!.ideas;
    const sitting = "t_000000000001" as never;
    const k = (i: typeof a) => i!.keyPoints[0]!;
    await w.space.evidence.recordAttempt({
      idea: a!.id,
      keyPoints: [k(a).id],
      question: k(a).bank[0]!.id,
      prompt: "p",
      form: "tap",
      answer: { options: [] },
      counts: "cold",
      via: "sitting",
      sitting,
      grades: [{ by: { kind: "code" }, points: { [k(a).id]: { mark: "gotIt" } } }],
    });
    await w.space.evidence.recordAttempt({
      idea: b!.id,
      keyPoints: [k(b).id],
      question: k(b).bank[1]!.id,
      prompt: "p",
      form: "tap",
      answer: { options: [] },
      counts: "practice",
      why: "notesOpen",
      via: "sitting",
      sitting,
      grades: [{ by: { kind: "code" }, points: { [k(b).id]: { mark: "gotIt" } } }],
    });
    const state = await w.space.state();
    const close = closeOf({ id: sitting, state, before, after: learningOf(state, R, NOW), now: NOW, away: 21 });
    expect(close.stuck).toBe("Back after 3 weeks: you still had 1 of 1 point.");
    expect(close.practice).toEqual(["1 answer was practice, because notes were open just before."]);
    expect(close.pending).toBeNull();
    expect(close.answered).toBe(2);
  });

  it("says nothing of a count of what waits", async () => {
    const w = await world([{ title: "A", readDaysAgo: 3 }]);
    const close = closeOf({
      id: "t_000000000009" as never,
      state: w.state,
      before: w.learning,
      after: w.learning,
      now: NOW,
      away: null,
    });
    expect(close).toMatchObject({ stuck: null, answered: 0 });
    expect(JSON.stringify(close)).not.toMatch(/waiting|overdue|streak|remind/);
  });
});

describe("the close, on answers not yet settled", () => {
  async function typed(grades: (kp: KeyPointId) => Grade[]) {
    const w = await world([{ title: "A", points: 2, readDaysAgo: 3 }]);
    const idea = w.state.areas[0]!.ideas[0]!;
    const sitting = "t_000000000002" as never;
    const whole = idea.keyPoints[0]!.bank.find((q) => q.form === "typed")!;
    for (const k of idea.keyPoints) {
      await w.space.evidence.recordAttempt({
        idea: idea.id,
        keyPoints: [k.id],
        question: whole.id,
        prompt: "p",
        form: "typed",
        answer: { text: "my words here" },
        counts: "cold",
        via: "sitting",
        sitting,
        grades: grades(k.id),
      });
    }
    const state = await w.space.state();
    return closeOf({ id: sitting, state, before: w.learning, after: learningOf(state, R, NOW), now: NOW, away: null });
  }
  const learner = (kp: KeyPointId, mark: "gotIt" | "notYet"): Grade => ({
    by: { kind: "learner" },
    points: { [kp]: { mark, ticked: [] } },
  });

  it("names an answer the model has not read yet as still being read, and does not count it", async () => {
    const close = await typed((kp) => [learner(kp, "gotIt")]);
    expect(close.stuck).toBeNull();
    expect(close.pending).toBe("2 answers are still being read; your levels move once they are.");
  });

  it("names an answer the learner and the grader read differently as being looked at again", async () => {
    const close = await typed((kp) => [
      learner(kp, "gotIt"),
      { by: { kind: "model", provider: "openai", model: "m" }, points: { [kp]: { mark: "notYet", error: "wrong" } } },
    ]);
    expect(close.stuck).toBeNull();
    expect(close.pending).toBe("2 answers are being looked at again: you and the grader read them differently.");
  });

  it(
    "counts answers, not the points they speak to: one whole-idea answer on two points waiting " + "is one answer",
    async () => {
      const w = await world([{ title: "A", points: 2, readDaysAgo: 3 }]);
      const idea = w.state.areas[0]!.ideas[0]!;
      const sitting = "t_000000000003" as never;
      const both = idea.keyPoints.map((k) => k.id);
      const whole = idea.keyPoints[0]!.bank.find((q) => q.keyPoints.length > 1)!;
      const marks: Grade[] = [
        { by: { kind: "learner" }, points: Object.fromEntries(both.map((k) => [k, { mark: "gotIt", ticked: [] }])) },
      ];
      await w.space.evidence.recordAttempt({
        idea: idea.id,
        keyPoints: both,
        question: whole.id,
        prompt: "p",
        form: "typed",
        answer: { text: "my words here" },
        counts: "cold",
        via: "sitting",
        sitting,
        grades: marks,
      });
      const state = await w.space.state();
      const close = closeOf({
        id: sitting,
        state,
        before: w.learning,
        after: learningOf(state, R, NOW),
        now: NOW,
        away: null,
      });
      expect(close.pending).toBe("1 answer is still being read; your levels move once it is.");
      expect(close.answered).toBe(1);
    },
  );
});

describe("mixing", () => {
  it("takes points from different areas by risk, not area by area", async () => {
    const w = await world([
      { title: "A1", area: "One", readDaysAgo: 9 },
      { title: "A2", area: "One", readDaysAgo: 4 },
      { title: "B1", area: "Two", readDaysAgo: 7 },
      { title: "B2", area: "Two", readDaysAgo: 3 },
    ]);
    const first = run(ctx(w))
      .filter((i): i is Extract<Item, { kind: "question" }> => i.kind === "question")
      .map((q) => w.state.areas.find((a) => a.ideas.some((i) => i.id === q.idea))!.title);
    expect(first.join()).toBe("One,Two,One,Two");
  });
});

describe("the next new idea", () => {
  it("skips an idea this visit has given even if it is still New, and goes on to the next", async () => {
    const w = await world([
      { title: "U1", readDaysAgo: null },
      { title: "U2", readDaysAgo: null },
    ]);
    const plan = createVisit();
    const first = plan.next(ctx(w, "learn"));
    expect(first).toMatchObject({ kind: "new", idea: w.ideas[0]!.id });
    plan.done(first);
    plan.keepGoing("new");
    const second = plan.next(ctx(w, "learn"));
    expect(second).toMatchObject({ kind: "new", idea: w.ideas[1]!.id });
    plan.done(second);
    plan.keepGoing("new");
    // No new idea is left: the visit is full (each lesson's wrap-up was its own).
    expect(plan.next(ctx(w, "learn"))).toMatchObject({ kind: "everything" });
  });
});

describe("a step passed over (no question to give)", () => {
  it("is not given again in the visit, whatever its kind: a review question, a re-ask, practice", async () => {
    const w = await world([{ title: "A", readDaysAgo: 3 }]);
    const c = ctx(w, "review");
    const plan = createVisit();
    const question = plan.next(c);
    expect(question.kind).toBe("question");
    plan.done(question, null);
    expect(plan.next(c)).not.toEqual(question);

    // A point missed today is owed a re-ask; with no question to ask it with, it is owed nothing more.
    await w.space.evidence.recordAttempt({
      idea: w.ideas[0]!.id,
      keyPoints: [w.ideas[0]!.points[0]!],
      question: w.state.areas[0]!.ideas[0]!.keyPoints[0]!.bank[0]!.id,
      prompt: "p",
      form: "tap",
      answer: { options: [] },
      counts: "cold",
      via: "sitting",
      grades: [{ by: { kind: "code" }, points: { [w.ideas[0]!.points[0]!]: { mark: "notYet" } } }],
    });
    const state = await w.space.state();
    const later = ctx({ state, learning: learningOf(state, R, NOW) }, "review");
    const again = createVisit();
    const reask = again.next(later);
    expect(reask.kind).toBe("reask");
    again.done(reask, null);
    expect(again.next(later)).not.toMatchObject({ kind: "reask" });
  });
});

describe("a practice step with no question to give", () => {
  /**
   * One begun idea read 3 days ago, whose bank holds exactly `questions` (a card's check, a practice question, a
   * transfer case).
   */
  async function begun(questions: ("check" | "practice" | "transfer")[]) {
    const port = fakePort({}, { now: NOW });
    const record = await openRecord(port);
    const space = record.space(await record.createSpace({ title: "S" }));
    const idea = await space.outline.addIdea(await space.outline.addArea({ title: "A" }), {
      title: "Idea",
      kind: "concept",
    });
    const kp = await space.outline.addKeyPoint(idea, "Point");
    const tap = (n: number, what: "check" | "practice" | "transfer") => ({
      keyPoints: [kp],
      asks: what === "transfer" ? ("transfer" as const) : (["classify", "predict", "explain"] as const)[n % 3]!,
      form: "tap" as const,
      shape: "choose" as const,
      taughtBy: { sentence: "t" },
      ...(what === "check" ? { card: 0 } : {}),
      prompt: `q${n}`,
      options: [{ text: "right" }, { text: "wrong" }],
      key: [0],
    });
    await space.teaching.setTeaching(idea, {
      lesson: { opener: { kind: "problem", text: "o" }, cards: [{ text: "c1", keyPoints: [kp] }], by: MODEL },
      criteria: [
        {
          keyPoint: kp,
          mustHaves: ["m"],
          wrongs: [],
          targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
        },
      ],
      checklist: [],
      questions: [{ questions: questions.map((q, n) => tap(n, q)), by: MODEL }],
    });
    port.time.now = NOW - 3 * DAY;
    await space.outline.set(idea, { opened: true });
    const lesson = (await space.teaching.lesson(idea))!;
    await space.outline.set(idea, { progress: { lesson: lesson.id, card: lesson.cards[0]!.card } });
    port.time.now = NOW;
    const state = await space.state();
    return { space, state, learning: learningOf(state, R, NOW), kp, view: state.areas[0]!.ideas[0]! };
  }

  it(
    "is passed over for the rest of the visit, as the other kinds are: the planner moves on to " + "the full visit",
    async () => {
      const w = await begun(["practice"]);
      const c = ctx(w, "practice");
      const plan = createVisit();
      const item = plan.next(c);
      expect(item).toMatchObject({ kind: "practice", point: w.kp });
      plan.done(item, null);
      expect(plan.next(c)).toMatchObject({ kind: "everything", more: { practice: false } });
    },
  );

  it("is not practisable when its only questions are a card's check or a transfer case", async () => {
    const w = await begun(["check", "transfer"]);
    expect(practisable(w.state, w.learning)).toEqual([]);
    expect(canSit(w.learning, "practice", w.state)).toBe(false);
    const more = await begun(["check", "practice"]);
    expect(practisable(more.state, more.learning).map((p) => p.point)).toEqual([more.kp]);
  });

  it("is not practisable when its ordinary question is held back by a report that it was not taught", async () => {
    const w = await begun(["practice", "transfer"]);
    const question = w.view.keyPoints[0]!.bank.find((q) => q.asks !== "transfer")!;
    await w.space.evidence.report({ what: "notTaught", idea: w.view.id, question: question.id });
    const state = await w.space.state();
    expect(state.areas[0]!.ideas[0]!.keyPoints[0]!.held).toEqual([question.id]);
    expect(practisable(state, learningOf(state, R, NOW))).toEqual([]);
  });
});
