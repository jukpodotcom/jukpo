import { describe, expect, it } from "vitest";
import type { IdeaId, KeyPointId } from "../ids";
import { fakePort } from "../testing/fake-port";
import { openRecord } from "../record/record";
import type { SpaceState } from "../record/replay";
import { learningOf } from "./index";
import { DEFAULT_RULES } from "./rules";
import { awayFor, canSit, chooseSpace, closeOf, newProgress, nextItem, owedReasks, type Context, type Item, type Progress } from "./sitting";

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

const ctx = (w: { state: SpaceState; learning: ReturnType<typeof learningOf> }, extra: Partial<Context> = {}): Context => ({
  state: w.state, learning: w.learning, rules: R, now: NOW, dayStart: NOW - DAY / 2, request: { revisitsOnly: false }, overviewToShow: false, readyAtStart: w.learning.ready.length, away: null, silence: null, ...extra,
});

/** Runs a sitting the way the service does, without answering anything wrong: each item is given, done and counted, up to "everything due today". */
function run(c: Context, progress: Progress = newProgress(), limit = 80): Item[] {
  const items: Item[] = [];
  for (let i = 0; i < limit; i++) {
    const item = nextItem(c, progress);
    items.push(item);
    done(progress, item);
    if (item.kind === "everything") break;
  }
  return items;
}
/** What the service does when an item is over; it also clears what Keep going chose once that is given. */
function done(p: Progress, item: Item): void {
  if (item.kind === "continue" || item.kind === "new" || item.kind === "everything") p.more = null;
  switch (item.kind) {
    case "overview": p.overviewShown = true; break;
    case "refresher": p.refreshed.add(item.point); break;
    case "question": for (const k of item.points) p.asked.add(k); break;
    case "reask": p.reasked.add(item.point); break;
    case "continue":
    case "new": p.done.add(item.idea); break;
    case "everything": break;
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

describe("a sitting", () => {
  it("asks every ready revisit, riskiest first, however many, then the half-finished idea, then says everything counts is done", async () => {
    const w = await world([...Array.from({ length: 12 }, (_, i) => ({ title: `Idea ${i}`, readDaysAgo: 3 + i * 0.5 })), { title: "Half", readDaysAgo: 0.1, half: true }, { title: "Unread", readDaysAgo: null }]);
    const items = run(ctx(w));
    expect(kinds(items)).toEqual([...Array(12).fill("question"), "continue", "everything"]);
    expect((items[0] as { idea: string }).idea).toBe(w.ideas[11]!.id);
  });

  it("revisits, then the half-finished idea, then a miss asked again, then everything", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 3 }, { title: "Half", readDaysAgo: 0.1, half: true }, { title: "Unread", readDaysAgo: null }]);
    const c = ctx(w);
    const progress = newProgress();
    const first = nextItem(c, progress);
    expect(first).toMatchObject({ kind: "question", idea: w.ideas[0]!.id });
    done(progress, first);
    expect(nextItem(c, progress)).toMatchObject({ kind: "continue", idea: w.ideas[1]!.id });
    progress.done.add(w.ideas[1]!.id);
    // One idea is given: the next new idea waits for Keep going.
    expect(nextItem(c, progress).kind).toBe("everything");
  });

  it("with nothing half-finished, the next new idea follows the revisits", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 3 }, { title: "Unread", readDaysAgo: null }]);
    expect(kinds(run(ctx(w)))).toEqual(["question", "new", "everything"]);
  });

  it("nothing ready and nothing new: everything, at once", async () => {
    const w = await world([{ title: "Done", readDaysAgo: 0.1 }]);
    expect(run(ctx(w))).toEqual([{ kind: "everything", more: { newIdea: false, manyNewToday: false, practice: true } }]);
  });

  it("revisits come before any lesson card, whatever the backlog, so they stay cold", async () => {
    const w = await world([{ title: "Half", readDaysAgo: 0.1, half: true }, { title: "Due", readDaysAgo: 4 }]);
    const items = run(ctx(w));
    expect(items.findIndex((i) => i.kind === "question")).toBeLessThan(items.findIndex((i) => i.kind === "continue"));
  });

  it("revisits only never gives new material", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 3 }, { title: "Half", readDaysAgo: 0.1, half: true }, { title: "Unread", readDaysAgo: null }]);
    const items = run(ctx(w, { request: { revisitsOnly: true } }));
    expect(kinds(items)).toEqual(["question", "everything"]);
    expect(items[1]).toMatchObject({ more: { newIdea: true } });
  });
});

describe("everything due today, and Keep going", () => {
  it("Keep going with a new idea gives one (the half-finished first), then says everything again", async () => {
    const w = await world([{ title: "Half", readDaysAgo: 0.1, half: true }, { title: "Unread", readDaysAgo: null }, { title: "Later", readDaysAgo: null }]);
    const c = ctx(w);
    const progress = newProgress();
    expect(kinds(run(c, progress))).toEqual(["continue", "everything"]);
    progress.more = "new";
    // The half-finished one is over; the next new one is given, once.
    expect(kinds(run(c, progress))).toEqual(["new", "everything"]);
  });

  it("the offer says whether a new idea, practice, or a quiet note about several new ideas today is there", async () => {
    const w = await world([{ title: "One", readDaysAgo: 0.2 }, { title: "Two", readDaysAgo: 0.1 }, { title: "Unread", readDaysAgo: null }]);
    const end = run(ctx(w, { request: { revisitsOnly: true } })).at(-1)!;
    expect(end).toEqual({ kind: "everything", more: { newIdea: true, manyNewToday: true, practice: true } });
    const one = await world([{ title: "One", readDaysAgo: 0.2 }, { title: "Unread", readDaysAgo: null }]);
    expect(run(ctx(one, { request: { revisitsOnly: true } })).at(-1)).toMatchObject({ more: { newIdea: true, manyNewToday: false, practice: true } });
  });

  it("Keep going with practice asks today's ideas' points again, each once, then everything", async () => {
    const w = await world([{ title: "One", points: 2, readDaysAgo: 0.2 }, { title: "Old", readDaysAgo: 9, successesDaysAgo: [1.8] }]);
    const c = ctx(w);
    const progress = newProgress();
    expect(kinds(run(c, progress))).toEqual(["question", "everything"]);
    progress.more = "practice";
    const items = run(c, progress);
    expect(kinds(items)).toEqual(["reask", "reask", "everything"]);
    expect(items.slice(0, 2).map((i) => (i as { idea: string }).idea)).toEqual([w.ideas[0]!.id, w.ideas[0]!.id]);
  });

  it("the planner never closes a sitting: only the learner stops it", async () => {
    const w = await world([{ title: "Done", readDaysAgo: 0.1 }]);
    expect(nextItem(ctx(w), newProgress()).kind).toBe("everything");
  });
});

describe("the first sitting back", () => {
  it("is revisits only, even with a new idea waiting", async () => {
    const w = await world([{ title: "Due", readDaysAgo: 30 }, { title: "Unread", readDaysAgo: null }]);
    const away = awayFor({ ...w.state, lastActivity: NOW - 21 * DAY }, R, NOW);
    expect(away).toBe(21);
    expect(kinds(run(ctx(w, { away })))).toEqual(["question", "everything"]);
  });

  it("but if nothing is ready it still has something to do", async () => {
    const w = await world([{ title: "Unread", readDaysAgo: null }]);
    expect(kinds(run(ctx(w, { away: 21 })))).toEqual(["new", "everything"]);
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
    const c = ctx(w, { silence: 200 * DAY, away: 200 });
    const items = run(c);
    expect(items[0]).toMatchObject({ kind: "refresher" });
    const q = items.find((i) => i.kind === "question") as Extract<Item, { kind: "question" }>;
    expect(q).toMatchObject({ afterRefresher: true });
    // Every point asked was reminded of first; none that was not is made practice with it.
    expect(items.filter((i) => i.kind === "refresher")).toHaveLength(q.points.length);
  });

  it("are not given without a break: a point long past its gap is asked cold when the learner was here yesterday", async () => {
    const w = await world(gone);
    expect(kinds(run(ctx(w, { silence: DAY / 2 })))).toEqual(["question", "everything"]);
  });

  it("are not given twice on consecutive days: the first sitting's answers end the break", async () => {
    const w = await world(gone);
    // Day one: back after a long break.
    expect(kinds(run(ctx(w, { silence: 200 * DAY, away: 200 })))).toEqual(["refresher", "question", "everything"]);
    // Day two: the learner answered yesterday, so no break; the point is asked cold.
    expect(kinds(run(ctx(w, { silence: DAY })))).toEqual(["question", "everything"]);
  });

  it("are at most the rules' number in one sitting", async () => {
    const w = await world(Array.from({ length: 6 }, (_, i) => ({ title: `Gone ${i}`, readDaysAgo: 230, successesDaysAgo: [220] })));
    expect(run(ctx(w, { silence: 200 * DAY })).filter((i) => i.kind === "refresher").length).toBe(R.maxRefreshers);
  });

  it("are not for a point never answered cold", async () => {
    const w = await world([{ title: "Read", readDaysAgo: 30 }]);
    expect(kinds(run(ctx(w, { silence: 200 * DAY })))).toEqual(["question", "everything"]);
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
    expect(kinds(run(ctx(w, { overviewToShow: true })))).toEqual(["overview", "question", "everything"]);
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
    const c = ctx({ state, learning: learningOf(state, R, NOW) });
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
    expect(close.practice).toEqual(["1 answer was practice, because notes were open just before."]);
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
    expect(close.pending).toBe("2 answers are still being read; your levels move once they are.");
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
    const first = run(ctx(w)).filter((i): i is Extract<Item, { kind: "question" }> => i.kind === "question").map((q) => w.state.areas.find((a) => a.ideas.some((i) => i.id === q.idea))!.title);
    expect(first.join()).toBe("One,Two,One,Two");
  });
});

describe("the first sitting back, re-reading the record after each answer", () => {
  for (const mark of ["gotIt", "notYet"] as const) {
    it(`gives no new idea by itself once the last revisit is answered (${mark}): only Keep going does`, async () => {
      const w = await world([{ title: "Due", readDaysAgo: 40, successesDaysAgo: [30] }, { title: "Unread", readDaysAgo: null }]);
      const progress = newProgress();
      const seen: string[] = [];
      for (let i = 0; i < 10; i++) {
        const state = await w.space.state();
        const item = nextItem({ ...ctx(w, { away: 21 }), state, learning: learningOf(state, R, NOW) }, progress);
        seen.push(item.kind);
        if (item.kind === "question") {
          const view = state.areas[0]!.ideas.find((x) => x.id === item.idea)!;
          const kp = item.points[0]!;
          const q = view.keyPoints.find((k) => k.id === kp)!.bank.filter((b) => b.form === "tap")[3]!.id;
          await w.space.recordAttempt({ idea: item.idea, keyPoints: [kp], question: q, prompt: "p", form: "tap", answer: { options: [] }, counts: "cold", via: "free", grades: [{ by: { kind: "code" }, points: { [kp]: { mark } } }] });
          for (const k of item.points) progress.asked.add(k);
        } else if (item.kind === "reask") progress.reasked.add(item.point);
        else break;
      }
      expect(seen.at(-1)).toBe("everything");
      expect(seen).not.toContain("new");
      progress.more = "new";
      const state = await w.space.state();
      expect(nextItem({ ...ctx(w, { away: 21 }), state, learning: learningOf(state, R, NOW) }, progress).kind).toBe("new");
    });
  }
});

describe("the next new idea", () => {
  it("skips an idea this sitting has given even if it is still New, and goes on to the next", async () => {
    const w = await world([{ title: "U1", readDaysAgo: null }, { title: "U2", readDaysAgo: null }]);
    const progress = newProgress();
    expect(nextItem(ctx(w), progress)).toMatchObject({ kind: "new", idea: w.ideas[0]!.id });
    progress.done.add(w.ideas[0]!.id);
    progress.more = "new";
    expect(nextItem(ctx(w), progress)).toMatchObject({ kind: "new", idea: w.ideas[1]!.id });
    progress.done.add(w.ideas[1]!.id);
    progress.more = "new";
    expect(nextItem(ctx(w), progress).kind).toBe("everything");
  });
});
