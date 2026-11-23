import { describe, expect, it } from "vitest";
import type { IdeaId, KeyPointId } from "../ids";
import { fakePort } from "../fake-port";
import { openRecord } from "../record";
import type { SpaceState } from "../replay";
import { learningOf } from "./index";
import { DEFAULT_RULES } from "./rules";
import { awayFor, canSit, chooseSpace, closeOf, newProgress, nextItem, owedReasks, secondsOf, type Context, type Item, type Length, type Progress } from "./sitting";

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
}

/** One Space, one area, ideas as specified, on the real record and the fake clock. */
async function world(specs: Spec[]) {
  const port = fakePort({}, { now: NOW });
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const areas = new Map<string, Awaited<ReturnType<typeof space.addArea>>>();
  const ideas: { id: IdeaId; points: KeyPointId[] }[] = [];
  for (const spec of specs) {
    if (!areas.has(spec.area ?? "A")) areas.set(spec.area ?? "A", await space.addArea({ title: spec.area ?? "A" }));
    const idea = await space.addIdea(areas.get(spec.area ?? "A")!, { title: spec.title, kind: "concept" });
    const points: KeyPointId[] = [];
    for (let i = 0; i < (spec.points ?? 1); i++) points.push(await space.addKeyPoint(idea, `${spec.title} point ${i + 1}`));
    const tap = (kp: KeyPointId, n: number, card?: number) => ({
      keyPoints: [kp], type: (["recall", "apply", "tellApart"] as const)[n % 3]!, form: "tap" as const, shape: "choose" as const, taughtBy: { sentence: "t" }, ...(card === undefined ? {} : { card }),
      prompt: `${spec.title} ${kp} q${n}`, options: [{ text: "right" }, { text: "wrong" }], key: [0],
    });
    await space.setTeaching(idea, {
      lesson: { opener: { kind: "problem", text: "o" }, cards: [{ text: "c1", keyPoints: points }, { text: "c2", keyPoints: points }, { text: "c3", keyPoints: points }], by: MODEL },
      criteria: points.map((keyPoint) => ({ keyPoint, mustHaves: ["m"], wrongs: [] })), checklist: [],
      questions: [...points.flatMap((kp) => [0, 1, 2, 3, 4, 5].map((n) => tap(kp, n))), ...(points.length > 1 ? [{ keyPoints: points, type: "apply" as const, form: "typed" as const, taughtBy: { sentence: "t" }, prompt: `${spec.title} whole`, reference: "r" }] : [])],
      questionsBy: MODEL,
    });
    if (spec.readDaysAgo !== null) {
      port.time.now = NOW - spec.readDaysAgo * DAY;
      await space.set(idea, { opened: true });
      const lesson = (await space.lesson(idea))!;
      const cards = spec.half ? lesson.cards.slice(0, 1) : lesson.cards;
      for (const c of cards) await space.set(idea, { progress: { lesson: lesson.file, card: c.card } });
    }
    const state = await space.state();
    const view = state.areas.flatMap((a) => a.ideas).find((i) => i.id === idea)!;
    for (const [n, ago] of (spec.successesDaysAgo ?? []).entries()) {
      port.time.now = NOW - ago * DAY;
      for (const kp of points) {
        const q = view.keyPoints.find((k) => k.id === kp)!.bank.find((b) => b.form === "tap")!;
        const id = view.keyPoints.find((k) => k.id === kp)!.bank.filter((b) => b.form === "tap")[n % 6]!.id;
        void q;
        await space.recordAttempt({ idea, keyPoints: [kp], question: id, prompt: "p", form: "tap", answer: { options: [] }, counts: "cold", via: "free", grades: [{ by: { kind: "code" }, points: { [kp]: { mark: "gotIt" } } }] });
      }
    }
    ideas.push({ id: idea, points });
    port.time.now = NOW;
  }
  const state = await space.state();
  return { port, space, spaceId, state, ideas, learning: learningOf(state, R, NOW) };
}

const ctx = (w: { state: SpaceState; learning: ReturnType<typeof learningOf> }, length: Length, extra: Partial<Context> = {}): Context => ({
  state: w.state, learning: w.learning, rules: R, now: NOW, dayStart: NOW - DAY / 2, request: { length, revisitsOnly: false }, overviewToShow: false, away: null, silence: null, elapsed: 0, ...extra,
});

/** Runs a sitting the way the service does, without answering anything wrong: each question item is asked, answered, and counted. */
function run(c: Context, limit = 80): Item[] {
  const progress = newProgress();
  const items: Item[] = [];
  for (let i = 0; i < limit; i++) {
    const item = nextItem(c, progress);
    items.push(item);
    done(c, progress, item);
    if (item.kind === "close") break;
  }
  return items;
}
function done(c: Context, p: Progress, item: Item): void {
  const s = secondsOf(item, c.state, c.learning, R);
  switch (item.kind) {
    case "overview": p.overviewShown = true; p.seconds.fresh += s; break;
    case "refresher": p.refreshed.add(item.point); p.seconds.revisit += s; break;
    case "question": for (const k of item.points) p.asked.add(k); p.questions++; p.seconds.revisit += s; break;
    case "reask": p.reasked.add(item.point); p.seconds.reask += s; break;
    case "continue":
    case "new": p.done.add(item.idea); p.seconds.fresh += R.secondsPer.card * 2; break;
    case "close": break;
  }
}
const kinds = (items: Item[]) => items.map((i) => i.kind);

describe("choosing the Space", () => {
  it("is the one with the most at-risk ready points, else the first with work, else none", async () => {
    const calm = await world([{ title: "A", readDaysAgo: 1.1 }]);
    const risky = await world([{ title: "B", readDaysAgo: 30 }]);
    const fresh = await world([{ title: "C", readDaysAgo: null }]);
    const empty = await world([]);
    expect(chooseSpace([{ id: "calm", ...calm }, { id: "risky", ...risky }])).toBe("risky");
    expect(chooseSpace([{ id: "calm", ...calm }, { id: "fresh", ...fresh }])).toBe("calm");
    expect(chooseSpace([{ id: "empty", ...empty }, { id: "fresh", ...fresh }])).toBe("fresh");
    expect(chooseSpace([{ id: "empty", ...empty }])).toBeNull();
    expect(canSit(empty.learning)).toBe(false);
  });
});

describe("a two-minute sitting", () => {
  it("is three questions, most at risk first, and the close: no cards, no new material", async () => {
    const w = await world([{ title: "Old", readDaysAgo: 20 }, { title: "Mid", readDaysAgo: 5 }, { title: "Recent", readDaysAgo: 2 }, { title: "Newer", readDaysAgo: 1.5 }, { title: "Unread", readDaysAgo: null }]);
    const items = run(ctx(w, 2));
    expect(kinds(items)).toEqual(["question", "question", "question", "close"]);
    expect((items[0] as { idea: string }).idea).toBe(w.ideas[0]!.id);
  });

  it("with fewer ready, it ends early", async () => {
    const w = await world([{ title: "Old", readDaysAgo: 5 }, { title: "Unread", readDaysAgo: null }]);
    expect(kinds(run(ctx(w, 2)))).toEqual(["question", "close"]);
  });
});

describe("a longer sitting", () => {
  it("revisits first, then the half-finished idea, then a miss asked again, then the close", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 3 }, { title: "Half", readDaysAgo: 0.1, half: true }, { title: "Unread", readDaysAgo: null }]);
    const c = ctx(w, 10);
    const progress = newProgress();
    const first = nextItem(c, progress);
    expect(first).toMatchObject({ kind: "question", idea: w.ideas[0]!.id });
    done(c, progress, first);
    expect(nextItem(c, progress)).toMatchObject({ kind: "continue", idea: w.ideas[1]!.id });
    progress.done.add(w.ideas[1]!.id);
    // The half-finished one is over; the next new idea comes after it.
    expect(nextItem(c, progress)).toMatchObject({ kind: "new", idea: w.ideas[2]!.id });
  });

  it("with nothing half-finished, the next new idea follows the revisits", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 3 }, { title: "Unread", readDaysAgo: null }]);
    expect(kinds(run(ctx(w, 5)))).toEqual(["question", "new", "close"]);
  });

  it("no revisits and nothing new: the close at once", async () => {
    const w = await world([{ title: "Done", readDaysAgo: 0.1 }]);
    expect(kinds(run(ctx(w, 5)))).toEqual(["close"]);
  });

  it("revisits come before any lesson card, whatever the backlog, so they stay cold", async () => {
    const w = await world([{ title: "Half", readDaysAgo: 0.1, half: true }, { title: "Due", readDaysAgo: 4 }]);
    const items = run(ctx(w, 5));
    expect(items.findIndex((i) => i.kind === "question")).toBeLessThan(items.findIndex((i) => i.kind === "continue"));
  });
});

describe("revisits are about 60% of the time, with a large backlog", () => {
  it("20 ready points in 10 minutes: revisits stop at 60% (360 s of taps) and the new idea gets the rest", async () => {
    const w = await world([...Array.from({ length: 20 }, (_, i) => ({ title: `Idea ${i}`, readDaysAgo: 3 + i * 0.1 })), { title: "Fresh", readDaysAgo: null }]);
    const items = run(ctx(w, 10));
    const questions = items.filter((i) => i.kind === "question").length;
    const at = kinds(items).indexOf("new");
    expect(at).toBe((R.revisitShare * 600) / R.secondsPer.tap);
    expect(questions).toBeGreaterThanOrEqual(at);
  });

  it("with no new material to give, revisits take the whole sitting", async () => {
    const w = await world(Array.from({ length: 35 }, (_, i) => ({ title: `Idea ${i}`, readDaysAgo: 3 + i * 0.1 })));
    const items = run(ctx(w, 10));
    expect(items.filter((i) => i.kind === "question").length).toBe(600 / R.secondsPer.tap);
  });

  it("revisits only never gives new material", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 3 }, { title: "Half", readDaysAgo: 0.1, half: true }, { title: "Unread", readDaysAgo: null }]);
    const items = run(ctx(w, 10, { request: { length: 10, revisitsOnly: true } }));
    expect(kinds(items)).toEqual(["question", "close"]);
  });
});

describe("the first sitting back", () => {
  it("is revisits only, even with a new idea waiting", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 30 }, { title: "Unread", readDaysAgo: null }]);
    const away = awayFor({ ...w.state, lastActivity: NOW - 21 * DAY }, R, NOW);
    expect(away).toBe(21);
    expect(kinds(run(ctx(w, 10, { away })))).toEqual(["question", "close"]);
  });

  it("but if nothing is ready it still has something to do", async () => {
    const w = await world([{ title: "Unread", readDaysAgo: null }]);
    expect(kinds(run(ctx(w, 5, { away: 21 })))).toEqual(["new", "close"]);
  });

  it("is not first back within the rules' days, or with no answer ever", async () => {
    const w = await world([]);
    expect(awayFor({ ...w.state, lastActivity: NOW - 3 * DAY }, R, NOW)).toBeNull();
    expect(awayFor({ ...w.state, lastActivity: null }, R, NOW)).toBeNull();
  });
});

describe("refreshers", () => {
  const gone = [{ title: "Gone", readDaysAgo: 230, successesDaysAgo: [220] }];

  it("come before the question of a point after a break longer than its gap, and the question after is practice, on the reminded points only", async () => {
    const w = await world([{ ...gone[0]!, points: 2 }]);
    const c = ctx(w, 5, { silence: 200 * DAY, away: 200 });
    const items = run(c);
    expect(items[0]).toMatchObject({ kind: "refresher" });
    const q = items.find((i) => i.kind === "question") as Extract<Item, { kind: "question" }>;
    expect(q).toMatchObject({ afterRefresher: true });
    // Every point asked was reminded of first; none that was not is made practice with it.
    expect(items.filter((i) => i.kind === "refresher")).toHaveLength(q.points.length);
  });

  it("are not given without a break: a point long past its gap is asked cold when the learner was here yesterday", async () => {
    const w = await world(gone);
    expect(kinds(run(ctx(w, 5, { silence: DAY / 2 })))).toEqual(["question", "close"]);
  });

  it("are not given twice on consecutive days: the first sitting's answers end the break", async () => {
    const w = await world(gone);
    // Day one: back after a long break.
    expect(kinds(run(ctx(w, 5, { silence: 200 * DAY, away: 200 })))).toEqual(["refresher", "question", "close"]);
    // Day two: the learner answered yesterday, so no break; the point is asked cold.
    expect(kinds(run(ctx(w, 5, { silence: DAY })))).toEqual(["question", "close"]);
  });

  it("are not in a two-minute sitting, and at most the rules' number in one sitting", async () => {
    const w = await world(Array.from({ length: 6 }, (_, i) => ({ title: `Gone ${i}`, readDaysAgo: 230, successesDaysAgo: [220] })));
    expect(kinds(run(ctx(w, 2, { silence: 200 * DAY })))).toEqual(["question", "question", "question", "close"]);
    expect(run(ctx(w, 20, { silence: 200 * DAY })).filter((i) => i.kind === "refresher").length).toBe(R.maxRefreshers);
  });

  it("are not for a point never answered cold", async () => {
    const w = await world([{ title: "Read", readDaysAgo: 30 }]);
    expect(kinds(run(ctx(w, 5, { silence: 200 * DAY })))).toEqual(["question", "close"]);
  });
});

describe("an idea's points together", () => {
  it("ask one combined typed question for the points that are ready, and not again for them", async () => {
    const w = await world([{ title: "Two", points: 3, readDaysAgo: 3 }]);
    const c = ctx(w, 5);
    const items = run(c);
    expect(items[0]).toMatchObject({ kind: "question", points: w.ideas[0]!.points });
    expect(secondsOf(items[0]!, w.state, w.learning, R)).toBe(R.secondsPer.typed);
    expect(kinds(items)).toEqual(["question", "close"]);
  });
});

describe("a two-minute sitting with nothing ready", () => {
  it("teaches the first card of the next idea rather than closing empty", async () => {
    const w = await world([{ title: "Unread", readDaysAgo: null }]);
    expect(kinds(run(ctx(w, 2)))).toEqual(["new", "close"]);
    expect(kinds(run(ctx(w, 2, { request: { length: 2, revisitsOnly: true } })))).toEqual(["close"]);
  });
});

describe("the big picture", () => {
  it("is the first item, once", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 3 }]);
    expect(kinds(run(ctx(w, 5, { overviewToShow: true })))).toEqual(["overview", "question", "close"]);
  });
});

describe("misses asked again", () => {
  it("are today's Partly or Not yet answers that nothing has been asked of since", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 3 }]);
    const view = w.state.areas[0]!.ideas[0]!;
    const k = view.keyPoints[0]!;
    await w.space.recordAttempt({ idea: view.id, keyPoints: [k.id], question: k.bank[0]!.id, prompt: "p", form: "tap", answer: { options: [] }, counts: "cold", via: "sitting", grades: [{ by: { kind: "code" }, points: { [k.id]: { mark: "notYet" } } }] });
    const state = await w.space.state();
    expect(owedReasks(state, NOW - DAY / 2).map((o) => o.point)).toEqual([k.id]);
    expect(owedReasks(state, NOW + 1)).toEqual([]);
    const c = ctx({ state, learning: learningOf(state, R, NOW) }, 5);
    expect(kinds(run(c))).toContain("reask");
  });
});

describe("the close", () => {
  it("leads with what stuck from confirmed grades, names what is pending, and counts practice by reason", async () => {
    const w = await world([{ title: "A", readDaysAgo: 3 }, { title: "B", readDaysAgo: 3 }]);
    const before = w.learning;
    const [a, b] = w.state.areas[0]!.ideas;
    const sitting = "t_000000000001" as never;
    const k = (i: typeof a) => i!.keyPoints[0]!;
    await w.space.recordAttempt({ idea: a!.id, keyPoints: [k(a).id], question: k(a).bank[0]!.id, prompt: "p", form: "tap", answer: { options: [] }, counts: "cold", via: "sitting", sitting, grades: [{ by: { kind: "code" }, points: { [k(a).id]: { mark: "gotIt" } } }] });
    await w.space.recordAttempt({ idea: b!.id, keyPoints: [k(b).id], question: k(b).bank[1]!.id, prompt: "p", form: "tap", answer: { options: [] }, counts: "practice", why: "notesOpen", via: "sitting", sitting, grades: [{ by: { kind: "code" }, points: { [k(b).id]: { mark: "gotIt" } } }] });
    const state = await w.space.state();
    const close = closeOf({ id: sitting, state, before, after: learningOf(state, R, NOW), now: NOW, away: 21 });
    expect(close.stuck).toBe("Back after 3 weeks: you still had 1 of 1 point.");
    expect(close.practice).toEqual(["1 answer was practice because notes were open."]);
    expect(close.pending).toBeNull();
    expect(close.answered).toBe(2);
  });

  it("says nothing of a count of what waits", async () => {
    const w = await world([{ title: "A", readDaysAgo: 3 }]);
    const close = closeOf({ id: "t_000000000009" as never, state: w.state, before: w.learning, after: w.learning, now: NOW, away: null });
    expect(close).toMatchObject({ stuck: null, answered: 0 });
    expect(JSON.stringify(close)).not.toMatch(/waiting|overdue|streak/);
  });
});

describe("time", () => {
  it("is the larger of the estimates and the clock: a slow reader's sitting ends when its length has passed", async () => {
    const w = await world(Array.from({ length: 10 }, (_, i) => ({ title: `Idea ${i}`, readDaysAgo: 3 + i * 0.1 })));
    const c = ctx(w, 5, { elapsed: 300 });
    expect(nextItem(c, newProgress()).kind).toBe("close");
    expect(nextItem({ ...c, elapsed: 60 }, newProgress()).kind).toBe("question");
  });
});

describe("the close, on answers not yet settled", () => {
  async function typed(grades: (kp: KeyPointId) => import("../types").Grade[]) {
    const w = await world([{ title: "A", points: 2, readDaysAgo: 3 }]);
    const idea = w.state.areas[0]!.ideas[0]!;
    const sitting = "t_000000000002" as never;
    const whole = idea.keyPoints[0]!.bank.find((q) => q.form === "typed")!;
    for (const k of idea.keyPoints) {
      await w.space.recordAttempt({ idea: idea.id, keyPoints: [k.id], question: whole.id, prompt: "p", form: "typed", answer: { text: "my words here" }, counts: "cold", via: "sitting", sitting, grades: grades(k.id) });
    }
    const state = await w.space.state();
    return closeOf({ id: sitting, state, before: w.learning, after: learningOf(state, R, NOW), now: NOW, away: null });
  }
  const learner = (kp: KeyPointId, mark: "gotIt" | "notYet"): import("../types").Grade => ({ by: { kind: "learner" }, points: { [kp]: { mark, ticked: [] } } });

  it("names an answer the model has not read yet as still being read, and does not count it", async () => {
    const close = await typed((kp) => [learner(kp, "gotIt")]);
    expect(close.stuck).toBeNull();
    expect(close.pending).toBe("2 answers are still being read, and are not counted yet.");
  });

  it("names an answer the learner and the grader read differently as being looked at again", async () => {
    const close = await typed((kp) => [learner(kp, "gotIt"), { by: { kind: "model", provider: "openai", model: "m" }, points: { [kp]: { mark: "notYet", error: "wrong" } } }]);
    expect(close.stuck).toBeNull();
    expect(close.pending).toBe("2 answers are being looked at again: you and the grader read them differently.");
  });
});

describe("mixing", () => {
  it("takes points from different areas by risk, not area by area", async () => {
    const w = await world([
      { title: "A1", area: "One", readDaysAgo: 9 }, { title: "A2", area: "One", readDaysAgo: 4 },
      { title: "B1", area: "Two", readDaysAgo: 7 }, { title: "B2", area: "Two", readDaysAgo: 3 },
    ]);
    const first = run(ctx(w, 5)).filter((i): i is Extract<Item, { kind: "question" }> => i.kind === "question").map((q) => w.state.areas.find((a) => a.ideas.some((i) => i.id === q.idea))!.title);
    expect(first.join()).toBe("One,Two,One,Two");
  });
});
