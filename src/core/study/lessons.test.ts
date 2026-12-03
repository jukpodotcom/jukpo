import { describe, expect, it, vi } from "vitest";
import { fakePort } from "../testing/fake-port";
import type { CompleteRequest, Completion } from "../port";
import type { IdeaKind } from "../types";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";
import { fileOf, lessonId } from "../record/lesson-id";
import { openRecord } from "../record/record";
import { parseLine, unpack } from "../record/events";
import { RETRY_FIRST_MS } from "./backoff";
import { createLessons, type LessonReport, type Lessons } from "./lessons";
import { createLessonWork } from "./lesson-work";
import { nextNewIdeas } from "../learning";
import { DEFAULT_RULES } from "../learning/rules";
import { createTeaching, CHECK_TASK, LESSON_TASK } from "../teaching";
import { nextQuestion } from "../learning/bank";

/** What a key point's first bank holds: a question on each of its first `firstBank` targets, and a spare. */
const sizeOf = (k: { readonly targets: readonly unknown[] }): number =>
  Math.min(k.targets.length, DEFAULT_RULES.firstBank) + 1;
import {
  CONTEXTS,
  FIRST,
  bankReply,
  firstBankReply,
  forSlots,
  slotsIn,
  lessonReply,
  question,
  refillAnswer,
  transfer,
  whole,
} from "../teaching/fixtures";
import { settle, until } from "../../../tests/support/settle";

/** A report on the lesson as a whole: what answers it is a rewrite, as far as the day's rewrites allow. */
const ON_LESSON: LessonReport = { what: "error", on: "lesson", retired: false, note: null };

let refills = 0;
const refillFor = (request: CompleteRequest): string => refillAnswer(request.messages[0]!.content, ` #${++refills}`);

interface Options {
  /** What a task is answered with; the default is a good lesson, a good bank and a passing check. */
  reply?: (request: CompleteRequest) => string | Error | undefined;
  tiers?: "one" | "two";
  /** Hold every reply until released: lets a test see what is under way. */
  gate?: boolean;
  /** Hold only these tasks' replies until released. */
  hold?: readonly string[];
}

async function world(options: Options = {}) {
  const port = fakePort({}, { now: 1_000_000_000_000 });
  if (options.tiers !== ("none" as unknown)) {
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    if (options.tiers === "two") await port.models.setTier("deep", { provider: "codex", model: "gpt" });
  }
  const calls: { task: string; model: unknown; text: string }[] = [];
  let active = 0;
  const stops: string[] = [];
  let most = 0;
  const waiting: (() => void)[] = [];
  const base = port.models.complete.bind(port.models);
  port.models.script = (request) => {
    const given = options.reply?.(request);
    if (given instanceof Error) return given;
    if (given !== undefined) return [given];
    if (request.task === "idea.lesson") {
      const kind = /Kind: (\w+)/.exec(request.messages[0]!.content)?.[1] ?? "concept";
      const opener = {
        fact: { kind: "hook", text: "A fact to wonder at." },
        procedure: { kind: "worked", text: "Step one." },
        viewpoint: { kind: "take", text: "What is your take?" },
      }[kind];
      return [lessonReply(opener ? { opener } : {})];
    }
    if (request.task === "idea.bank") return [firstBankReply(request.messages[0]!.content)];
    if (request.task === "bank.refill") return [refillFor(request)];
    if (request.task === "idea.check") return ['{"ok": true}'];
    if (request.task === "bank.whole")
      return [JSON.stringify({ questions: [whole({ prompt: `Whole question ${++refills}: use all three.` })] })];
    return ["{}"];
  };
  port.models.complete = (request, onText, onStatus): Completion => {
    calls.push({ task: request.task, model: request.model, text: request.messages[0]!.content });
    active++;
    most = Math.max(most, active);
    const inner = base(request, onText, onStatus);
    const gate =
      options.gate || options.hold?.includes(request.task)
        ? new Promise<void>((r) => waiting.push(r))
        : Promise.resolve();
    // A held call that is stopped ends at once, as a model's does.
    let stop = () => {};
    const stopping = new Promise<never>((_, reject) => (stop = () => reject(new Error("STOPPED: Stopped."))));
    const result = Promise.race([gate.then(() => inner.result), stopping]).finally(() => active--);
    result.catch(() => undefined);
    return {
      result,
      stop: () => {
        stops.push(request.task);
        inner.stop();
        stop();
      },
    };
  };
  const record = await openRecord(port);
  const models = createModels(port.models, TASKS);
  await models.work.setSettings({ callsAtOnce: 2, prepareAhead: true });
  let changes = 0;
  /** What reading the record again sets off, besides counting it (the workspace's settle, a screen's ensure). */
  let onChange: (() => Promise<void>) | null = null;
  const make = (): Lessons =>
    createLessons({
      modelWork: models.work,
      teaching: createTeaching(models.asking),
      record: () => record,
      rules: () => DEFAULT_RULES,
      now: () => port.clock.now(),
      changed: async () => {
        changes++;
        await onChange?.();
      },
    });
  const lessons = make();
  const sid = await record.createSpace({ title: "Photosynthesis", kind: "knowledge", areas: [{ title: "Light" }] });
  const space = record.space(sid);
  await space.outline.set(sid, { contexts: CONTEXTS });
  const area = (await space.state()).areas[0]!.id as never;
  const idea = async (title: string, kind: IdeaKind = "concept", on?: string) => {
    const id = await space.outline.addIdea(area, { title, kind, afterThis: `Do ${title}.` });
    for (const n of [1, 2, 3]) await space.outline.addKeyPoint(id, `${title} key point ${n}`);
    if (on) await space.outline.buildOn(id, (await space.state()).areas[0]!.ideas.find((i) => i.title === on)!.id);
    return id;
  };
  const view = async (id: string) => (await space.state()).areas.flatMap((a) => a.ideas).find((i) => i.id === id)!;
  const tick = settle;
  const releaseOnce = async () => {
    while (waiting.length) waiting.shift()!();
    await settle();
  };
  const release = async () => {
    for (let i = 0; i < 40; i++) {
      while (waiting.length) waiting.shift()!();
      await tick();
    }
  };
  /** Another Space, its ideas made the same way. */
  const other = async (title: string) => {
    const id = await record.createSpace({ title, kind: "knowledge", areas: [{ title: "Only" }] });
    const handle = record.space(id);
    await handle.outline.set(id, { contexts: CONTEXTS });
    const at = (await handle.state()).areas[0]!.id as never;
    const add = async (name: string) => {
      const i = await handle.outline.addIdea(at, { title: name, kind: "concept", afterThis: `Do ${name}.` });
      for (const n of [1, 2, 3]) await handle.outline.addKeyPoint(i, `${name} key point ${n}`);
      return i;
    };
    return { id, handle, add };
  };
  /** Every practice question of the idea's key point `n` answered now: practice on it is about to run out. */
  const seeAll = async (id: string, n = 0) => {
    const point = (await view(id)).keyPoints[n]!;
    for (const q of point.bank.filter((x) => x.asks !== "transfer" && x.keyPoints.length === 1)) {
      await space.evidence.recordAttempt({
        idea: id as never,
        keyPoints: [point.id],
        question: q.id,
        prompt: "p",
        form: "typed",
        answer: { text: "x" },
        counts: "practice",
        via: "free",
        grades: [],
      });
    }
  };
  return {
    port,
    record,
    space,
    sid,
    models,
    lessons,
    make,
    idea,
    other,
    view,
    seeAll,
    calls,
    stops,
    most: () => most,
    tick,
    release,
    releaseOnce,
    changes: () => changes,
    onChange: (f: (() => Promise<void>) | null) => void (onChange = f),
  };
}

const tasks = (calls: { task: string }[]) => calls.map((c) => c.task);
const DAY = 86_400_000;

describe("writing a lesson", () => {
  it(
    "says what the model is doing while it writes, the lesson " +
      "and then the questions, and nothing once it is ready",
    async () => {
      const w = await world();
      w.port.models.thinking = [{ phase: "thinking", seconds: 4 }];
      const id = await w.idea("Light capture");
      const seen: (string | null)[] = [];
      w.lessons.subscribe(() =>
        seen.push(
          w.lessons.lessonState(id)?.status
            ? `${w.lessons.lessonState(id)!.step} ${w.lessons.lessonState(id)!.status!.phase}`
            : null,
        ),
      );
      await w.lessons.ensure(w.sid, id);
      expect(seen).toContain("lesson thinking");
      expect(seen).toContain("questions thinking");
      expect(w.lessons.lessonState(id)?.status).toBeNull();
    },
  );

  it("writes the lesson, its must-haves and wrong answers, and the bank, as one change", async () => {
    const w = await world();
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    expect(w.lessons.lessonState(id)).toMatchObject({ phase: "ready", error: null });
    const idea = await w.view(id);
    expect(idea.lesson?.cards).toHaveLength(3);
    expect(idea.keyPoints.map((k) => [k.mustHaves.length, k.wrongs.length])).toEqual([
      [2, 2],
      [2, 2],
      [2, 2],
    ]);
    // Per key point: its card's check and the first bank's practice; the whole-idea question is in each key point's
    // bank. No transfer case yet: upkeep writes those.
    expect(idea.keyPoints[0]!.bank).toHaveLength(1 + DEFAULT_RULES.firstBank + 1 + 1);
    const check = idea.keyPoints[1]!.bank.find((q) => q.card);
    expect(check).toMatchObject({ form: "tap", card: idea.lesson!.cards[1]!.card });
    // A wrong option's misconception is the key point's own wrong answer.
    if (check?.form !== "tap") throw new Error();
    expect(
      check.options
        .filter((o) => o.misconception)
        .every((o) => idea.keyPoints[1]!.wrongs.some((x) => x.id === o.misconception)),
    ).toBe(true);
    expect(tasks(w.calls)).toEqual([LESSON_TASK, "idea.bank"]);
    expect(w.changes()).toBeGreaterThan(0);
    const read = await w.space.teaching.lesson(id);
    expect(read?.cards.map((c) => c.text.split("\n")[0])).toEqual([
      "### Key point 1",
      "### Key point 2",
      "### Key point 3",
    ]);
  });

  it("writes nothing when the lesson is refused, says why, and Retry writes it", async () => {
    let bad = true;
    const w = await world({ reply: (r) => (r.task === "idea.lesson" && bad ? "not a lesson" : undefined) });
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    expect(w.lessons.lessonState(id)).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
    expect((await w.view(id)).lesson).toBeNull();
    bad = false;
    await w.lessons.ensure(w.sid, id);
    expect(w.lessons.lessonState(id)?.phase).toBe("ready");
    expect((await w.view(id)).lesson).not.toBeNull();
  });

  it("with no model chosen, fails with NO_MODEL and the record is as it was", async () => {
    const w = await world({ tiers: "none" as never });
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    expect(w.lessons.lessonState(id)?.error?.code).toBe("NO_MODEL");
  });

  it("makes a split reply the idea's split, with no lesson written", async () => {
    const split = JSON.stringify({
      several: [
        { title: "Part one", kind: "fact", afterThis: "Name it.", points: ["P1"] },
        { title: "Part two", kind: "concept", afterThis: "Explain it.", points: ["P2", "P3"] },
      ],
    });
    const w = await world({ reply: (r) => (r.task === "idea.lesson" ? split : undefined) });
    const id = await w.idea("Too much");
    await w.lessons.ensure(w.sid, id);
    const ideas = (await w.space.state()).areas.flatMap((a) => a.ideas);
    expect(ideas.map((i) => [i.title, i.keyPoints.length])).toEqual([
      ["Part one", 1],
      ["Part two", 2],
    ]);
    expect(w.lessons.lessonState(id)).toBeNull();
    expect(tasks(w.calls)).toEqual([LESSON_TASK]);
  });

  it("refills at once a key point the filters left short, and refuses the idea if one stays unusable", async () => {
    const thin = bankReply({
      // P2 loses the questions for its first target (S4, and the spare S6): its first target has none.
      drop: (q) => q["slot"] === "S4" || q["slot"] === "S6",
    });
    const w = await world({ reply: (r) => (r.task === "idea.bank" ? thin : undefined) });
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    expect(tasks(w.calls)).toContain("bank.refill");
    const p2 = (await w.view(id)).keyPoints[1]!;
    expect(
      p2.bank.filter((q) => q.asks !== "transfer" && q.keyPoints.length === 1 && !q.card).length,
    ).toBeGreaterThanOrEqual(1);
    // The transfer case is upkeep's, when the learner asks for more (or practice runs low), never at once after the
    // first bank.
    await w.lessons.idle();
    expect((await w.view(id)).keyPoints[1]!.bank.some((q) => q.asks === "transfer")).toBe(false);
    await w.lessons.maintain(w.sid, id, "asked");
    expect((await w.view(id)).keyPoints[1]!.bank.some((q) => q.asks === "transfer")).toBe(true);

    // A first lesson is kept already when its bank stays short: the short key point is left to upkeep, never the lesson
    // unkept.
    const none = bankReply({
      drop: (q) =>
        ["S4", "S5", "S6"].includes(String(q["slot"])) || (q["points"] as string[] | undefined)?.[0] === "P2",
    });
    let refusing = true;
    const failing = await world({
      reply: (r) => (r.task === "idea.bank" ? none : r.task === "bank.refill" && refusing ? "nonsense" : undefined),
    });
    const other = await failing.idea("Light capture");
    await failing.lessons.ensure(failing.sid, other);
    expect(failing.lessons.lessonState(other)).toMatchObject({ phase: "ready", step: null, error: null });
    expect((await failing.view(other)).lesson).not.toBeNull();
    const practiceOf = async (n: number) =>
      (await failing.view(other)).keyPoints[n]!.bank.filter(
        (q) => q.asks !== "transfer" && q.keyPoints.length === 1 && !q.card,
      ).length;
    expect(await practiceOf(1)).toBe(0);
    await failing.lessons.idle();
    refusing = false;
    failing.port.time.now += DAY;
    await failing.lessons.maintain(failing.sid, other);
    expect(await practiceOf(1)).toBeGreaterThanOrEqual(1);
  });

  it("falls back to one refill call per key point when the whole bank comes back cut", async () => {
    const w = await world({
      reply: (r) => (r.task === "idea.bank" ? '{"questions": [{"points": ["P1"], "ty' : undefined),
    });
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    // The whole bank was cut: one call per key point; then the whole-idea question, which they cannot give.
    expect(tasks(w.calls)).toEqual([
      LESSON_TASK,
      "idea.bank",
      "bank.refill",
      "bank.refill",
      "bank.refill",
      "bank.whole",
    ]);
    expect(w.lessons.lessonState(id)?.phase).toBe("ready");
  });
});

describe("who wrote each question", () => {
  /**
   * Every question added to the record (its files' events, a teaching's among them), in order, with the model the
   * record names as its author.
   */
  const added = (files: ReadonlyMap<string, { readonly text: string }>) =>
    [...files.values()]
      .flatMap((f) => f.text.split("\n"))
      .flatMap((line) => {
        const parsed = parseLine(line);
        return parsed.kind === "event" ? unpack(parsed.event) : [];
      })
      .flatMap((e) =>
        e.kind === "question.add"
          ? [{ keyPoints: e.question.keyPoints, card: e.question.card, model: e.by.model }]
          : [],
      );

  it("is the model that wrote its batch when a cut bank is written point by point by different models", async () => {
    let refill = 0;
    const w = await world({
      reply: (r) => {
        if (r.task === "idea.bank") return '{"questions": [{"points": ["P1"], "ty';
        // The learner moves the refill task to another model while the first key point's call is answered.
        if (r.task === "bank.refill" && ++refill === 1)
          void w.models.settings.setTaskModel("bank.refill", { provider: "codex", model: "gpt" });
        return undefined;
      },
    });
    const id = await w.idea("Light capture");
    await w.lessons.ensure(w.sid, id);
    const [k1, k2, k3] = (await w.view(id)).keyPoints.map((k) => k.id);
    const practice = added(w.port.record.store).filter((q) => q.card === undefined && q.keyPoints.length === 1);
    expect(practice.filter((q) => q.keyPoints[0] === k1).map((q) => q.model)).toEqual(["sonnet", "sonnet", "sonnet"]);
    expect(
      practice
        .filter((q) => q.keyPoints[0] !== k1)
        .map((q) => [q.keyPoints[0] === k2 || q.keyPoints[0] === k3, q.model]),
    ).toEqual(Array.from({ length: 6 }, () => [true, "gpt"]));
  });

  it("is the lesson's model for a rewritten lesson's quick checks, and the bank's for its bank", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    await w.models.settings.setTaskModel("idea.bank", { provider: "codex", model: "gpt" });
    await w.lessons.regenerate(w.sid, id);
    const questions = added(w.port.record.store);
    expect(new Set(questions.filter((q) => q.card !== undefined).map((q) => q.model))).toEqual(new Set(["sonnet"]));
    expect(questions.filter((q) => q.card === undefined).map((q) => q.model)).toContain("gpt");
  });
});

describe("a first lesson is kept before its bank is written", () => {
  it(
    "is in the record with its cards' quick checks while its first bank is written, and the bank is added when it " +
      "is",
    async () => {
      const w = await world({ hold: ["idea.bank"] });
      const id = await w.idea("A");
      const done = w.lessons.ensure(w.sid, id);
      await vi.waitFor(() => expect(w.lessons.lessonState(id)).toMatchObject({ phase: "ready", step: "questions" }));
      const kept = await w.view(id);
      expect(kept.lesson).not.toBeNull();
      // Only the quick checks, one per card, all written by the lesson's model; no practice question and no whole-idea
      // question yet.
      const bank = kept.keyPoints
        .flatMap((k) => k.bank)
        .filter((q, i, all) => all.findIndex((o) => o.id === q.id) === i);
      expect(bank.length).toBe(kept.lesson!.cards.length);
      expect(bank.every((q) => q.card !== undefined)).toBe(true);
      expect(w.lessons.lessonState(id)?.phase).toBe("ready");
      await w.release();
      await done;
      expect(w.lessons.lessonState(id)).toMatchObject({ phase: "ready", step: null });
      const after = await w.view(id);
      expect(after.lesson!.id).toBe(kept.lesson!.id);
      for (const k of after.keyPoints)
        expect(
          k.bank.filter((q) => q.asks !== "transfer" && q.keyPoints.length === 1 && !q.card).length,
        ).toBeGreaterThanOrEqual(DEFAULT_RULES.firstBank);
      expect(after.keyPoints[0]!.bank.some((q) => q.keyPoints.length > 1)).toBe(true);
    },
  );

  it(
    "upkeep waits for the first bank rather than writing " + "beside it, and Start pressed meanwhile joins the work",
    async () => {
      const w = await world({ hold: ["idea.bank"] });
      const id = await w.idea("A");
      const done = w.lessons.ensure(w.sid, id);
      await vi.waitFor(() => expect(w.lessons.lessonState(id)?.step).toBe("questions"));
      const before = w.calls.length;
      await w.lessons.maintain(w.sid, id, "asked");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.settle(w.sid);
      expect(w.calls.length).toBe(before);
      expect(w.lessons.lessonState(id)?.step).toBe("questions");
      await w.release();
      await done;
      expect(tasks(w.calls).filter((t) => t === "idea.bank")).toHaveLength(1);
    },
  );

  it("no upkeep starts beside the first bank from the record being read again as the lesson is kept", async () => {
    const w = await world({ hold: ["idea.bank"] });
    const id = await w.idea("A");
    w.onChange(async () => {
      await w.lessons.ensure(w.sid, id);
      await w.lessons.settle(w.sid);
    });
    const done = w.lessons.ensure(w.sid, id);
    await vi.waitFor(() => expect(w.lessons.lessonState(id)?.step).toBe("questions"));
    for (let i = 0; i < 20; i++) await w.tick();
    expect(tasks(w.calls)).toEqual([LESSON_TASK, "idea.bank"]);
    w.onChange(null);
    await w.release();
    await done;
  });

  it("stopped while its bank is written, the lesson stays kept", async () => {
    const w = await world({ hold: ["idea.bank"] });
    const id = await w.idea("A");
    const done = w.lessons.ensure(w.sid, id);
    await vi.waitFor(() => expect(w.lessons.lessonState(id)?.step).toBe("questions"));
    w.lessons.stop(id);
    await done;
    expect(w.lessons.lessonState(id)).toBeNull();
    expect((await w.view(id)).lesson).not.toBeNull();
  });

  it("stopped while the record is read before its bank is added, adds nothing", async () => {
    const w = await world({ hold: ["idea.bank"] });
    const id = await w.idea("A");
    const done = w.lessons.ensure(w.sid, id);
    await vi.waitFor(() => expect(w.lessons.lessonState(id)?.step).toBe("questions"));
    const kept = (await w.view(id)).keyPoints.flatMap((k) => k.bank.map((q) => q.id));
    // The next read of the Space (the one made before the bank is added) waits until the job is stopped.
    const read = w.space.state;
    let reached!: () => void;
    const atRead = new Promise<void>((r) => (reached = r));
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    w.space.state = async () => {
      w.space.state = read;
      reached();
      await gate;
      return read();
    };
    await w.releaseOnce();
    await atRead;
    w.lessons.stop(id);
    open();
    await done;
    expect((await w.view(id)).keyPoints.flatMap((k) => k.bank.map((q) => q.id))).toEqual(kept);
  });
});

let firstPointCalls = 0;
/** A refill reply's questions for the request's first key point (P1) alone: its slots and its transfer case. */
const firstPointOf = (request: string): Record<string, unknown>[] => {
  const mine = slotsIn(request)
    .filter((s) => s.point === 1)
    .map((s) => s.slot);
  const all = JSON.parse(refillAnswer(request, ` first ${++firstPointCalls}`)) as {
    questions: Record<string, unknown>[];
  };
  return all.questions.filter((q) =>
    typeof q["slot"] === "string" ? mine.includes(q["slot"]) : (q["points"] as string[])[0] === "P1",
  );
};

describe("the first bank is only what a first practice needs", () => {
  const small = (r: CompleteRequest) => (r.task === "idea.bank" ? firstBankReply() : undefined);
  const practiceOf = (k: { bank: readonly { asks: string; keyPoints: readonly string[] }[] }) =>
    k.bank.filter((q) => q.asks !== "transfer" && q.keyPoints.length === 1).length;

  it(
    "asks for the rules' firstBank questions per key point and no transfer case, in one call, and the lesson is " +
      "ready after it",
    async () => {
      const w = await world({ reply: small, hold: ["bank.refill", "bank.whole"] });
      const id = await w.idea("Light capture");
      await w.lessons.ensure(w.sid, id);
      expect(w.lessons.lessonState(id)?.phase).toBe("ready");
      const bank = w.port.models.requests.find((r) => r.task === "idea.bank")!;
      // A slot for each of the first `firstBank` targets of each key point.
      for (const n of [1, 2, 3]) {
        expect(bank.messages[0]!.content).toContain(`S${3 * n - 2}: P${n}.T1 (distinction) classify`);
        expect(bank.messages[0]!.content).toContain(`S${3 * n - 1}: P${n}.T2 (mechanism) explain`);
        // A spare on the first target, of its next type.
        expect(bank.messages[0]!.content).toContain(`S${3 * n}: P${n}.T1 (distinction) critique`);
      }
      expect(bank.system).toContain("Write no transfer question here.");
      expect(tasks(w.calls).slice(0, 2)).toEqual([LESSON_TASK, "idea.bank"]);
      // Written: each key point's card check and the first bank's two, and the whole-idea question; no transfer case
      // yet.
      const idea = await w.view(id);
      expect(idea.keyPoints.map(practiceOf)).toEqual([4, 4, 4]);
      expect(idea.keyPoints.some((k) => k.bank.some((q) => q.asks === "transfer"))).toBe(false);
      expect(idea.keyPoints[0]!.bank.some((q) => q.keyPoints.length > 1)).toBe(true);
      await w.release();
      await w.lessons.idle();
    },
  );

  it(
    "stays a first bank until practice on it begins; then one refill writes a transfer case for each key point, " +
      "and no target is short while its spare is unseen",
    async () => {
      const w = await world({ reply: small });
      const id = await w.idea("Light capture");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      await w.lessons.maintain(w.sid, id);
      expect(tasks(w.calls)).not.toContain("bank.refill");
      expect((await w.view(id)).keyPoints.map(practiceOf)).toEqual([4, 4, 4]);
      // The card's check read with the lesson, and one practice question: one unseen question left on the first key
      // point.
      const first = (await w.view(id)).keyPoints[0]!;
      for (const q of [first.bank.find((x) => x.card)!, first.bank.find((x) => !x.card && x.keyPoints.length === 1)!]) {
        await w.space.evidence.recordAttempt({
          idea: id as never,
          keyPoints: [first.id],
          question: q.id,
          prompt: "p",
          form: "typed",
          answer: { text: "x" },
          counts: "practice",
          via: "free",
          grades: [],
        });
      }
      await w.lessons.maintain(w.sid, id);
      const idea = await w.view(id);
      expect(idea.keyPoints.every((k) => practiceOf(k) >= sizeOf(k))).toBe(true);
      expect(idea.keyPoints.every((k) => k.bank.some((q) => q.asks === "transfer"))).toBe(true);
      // One refill for the idea: every key point's transfer case, and no slot, since the first target's spare is still
      // unseen; then nothing is short.
      const refills = w.port.models.requests.filter((r) => r.task === "bank.refill").map((r) => r.messages[0]!.content);
      expect(refills).toHaveLength(1);
      expect(refills[0]!.match(/^S\d+: /gm)).toBeNull();
      expect(refills[0]!.match(/P\d needs one transfer case\./g)).toHaveLength(3);
      const calls = w.calls.length;
      await w.lessons.maintain(w.sid, id);
      expect(w.calls.length).toBe(calls);
    },
  );

  it(
    "never waits on a top-up: ensure returns, no refill is asked before practice, and while one is held Practice " +
      "still has a question for every key point",
    async () => {
      const w = await world({ reply: small, hold: ["bank.refill"] });
      const id = await w.idea("Light capture");
      await w.lessons.ensure(w.sid, id);
      expect(w.lessons.lessonState(id)?.phase).toBe("ready");
      await settle();
      expect(tasks(w.calls)).not.toContain("bank.refill");
      // Each key point's card check and one practice question answered: practice runs low, and the top-up is asked and
      // held.
      for (const k of (await w.view(id)).keyPoints) {
        for (const q of [k.bank.find((x) => x.card)!, k.bank.find((x) => !x.card && x.keyPoints.length === 1)!]) {
          await w.space.evidence.recordAttempt({
            idea: id as never,
            keyPoints: [k.id],
            question: q.id,
            prompt: "p",
            form: "typed",
            answer: { text: "x" },
            counts: "practice",
            via: "free",
            grades: [],
          });
        }
      }
      void w.lessons.settle(w.sid);
      await vi.waitFor(() => expect(tasks(w.calls)).toContain("bank.refill"));
      const idea = await w.view(id);
      // The picker does not starve: the unasked questions on each key point, then the ones it has, never none.
      for (const k of idea.keyPoints) {
        const asked: string[] = [];
        for (let i = 0; i < 5; i++) {
          const q =
            nextQuestion(idea, [k.id], w.port.clock.now(), DEFAULT_RULES, { exclude: asked as never }) ??
            nextQuestion(idea, [k.id], w.port.clock.now(), DEFAULT_RULES, {});
          expect(q).not.toBeNull();
          asked.push(q!.id);
        }
        expect(new Set(asked).size).toBeGreaterThanOrEqual(DEFAULT_RULES.firstBank);
      }
      await w.release();
      await w.lessons.idle();
      expect((await w.view(id)).keyPoints.every((k) => practiceOf(k) >= sizeOf(k))).toBe(true);
    },
  );

  it(
    "a first bank the filters left short is topped up " + "before it is ready, for what a first practice needs only",
    async () => {
      // The second key point's first target has no question: its slot (S4) and the spare (S6) are left out.
      const short = JSON.stringify({
        questions: [...forSlots(FIRST.filter((s) => s.slot !== "S4" && s.slot !== "S6")), whole()],
      });
      const w = await world({ reply: (r) => (r.task === "idea.bank" ? short : undefined), hold: ["idea.check"] });
      const id = await w.idea("Light capture");
      const before: string[] = [];
      w.lessons.subscribe(() => {
        if (w.lessons.lessonState(id)?.phase === "ready" && before.length === 0)
          before.push(
            ...w.port.models.requests.filter((r) => r.task === "bank.refill").map((r) => r.messages[0]!.content),
          );
      });
      await w.lessons.ensure(w.sid, id);
      // Before ready: one refill, for the one key point short, of one question and no transfer case.
      expect(before).toHaveLength(1);
      expect(before[0]!.match(/^S\d+: .*$/gm)).toEqual([
        'S1: P1.T1 (distinction) classify: "Tell key point 2 from its neighbour."; an answer shows must-have 1',
      ]);
      expect(before[0]).toContain('P1: "Light capture key point 2"');
      expect(before[0]).not.toContain("transfer case");
      await w.release();
      await w.lessons.idle();
    },
  );

  it(
    "a lesson prepared ahead keeps its first bank: settling the Space, and opening the idea, ask no refill until " +
      "practice runs low",
    async () => {
      const w = await world({ reply: small });
      const id = await w.idea("Ahead");
      w.lessons.show(w.sid as never);
      w.lessons.focus(null);
      await w.lessons.prepare(w.sid);
      await w.lessons.idle();
      expect((await w.view(id)).opened).toBe(false);
      expect((await w.view(id)).keyPoints.map(practiceOf)).toEqual([4, 4, 4]);
      await w.lessons.settle(w.sid);
      w.lessons.focus(id as never);
      await w.lessons.ensure(w.sid, id);
      await w.lessons.settle(w.sid);
      await w.lessons.idle();
      expect(tasks(w.calls).filter((t) => t === "bank.refill")).toEqual([]);
    },
  );

  it(
    "the rest of the bank asked for again and again while it is written (I already know this, pressed meanwhile) " +
      "is one call, which brings every key point a transfer case",
    async () => {
      const w = await world({ reply: small, hold: ["bank.refill"] });
      const id = await w.idea("Light capture");
      w.lessons.focus(id as never);
      await w.lessons.ensure(w.sid, id);
      expect(tasks(w.calls)).not.toContain("bank.refill");
      const asks = [w.lessons.maintain(w.sid, id, "asked"), w.lessons.maintain(w.sid, id, "asked")];
      await vi.waitFor(() => expect(tasks(w.calls)).toContain("bank.refill"));
      asks.push(w.lessons.maintain(w.sid, id, "asked"), w.lessons.maintain(w.sid, id, "asked"));
      await w.tick();
      await w.release();
      await Promise.all(asks);
      await w.lessons.idle();
      expect(tasks(w.calls).filter((t) => t === "bank.refill")).toHaveLength(1);
      expect((await w.view(id)).keyPoints.every((k) => k.bank.some((q) => q.asks === "transfer"))).toBe(true);
    },
  );
});

describe("preparing what the learner meets next, in order", () => {
  /** Two areas of three ideas each; `opened` are opened. */
  async function twoAreas(options: Options = {}) {
    const w = await world(options);
    const first = (await w.space.state()).areas[0]!.id;
    const second = await w.space.outline.addArea({ title: "Dark" });
    const a = [await w.idea("A1"), await w.idea("A2"), await w.idea("A3")];
    const b: string[] = [];
    for (const title of ["B1", "B2", "B3"]) {
      const id = await w.space.outline.addIdea(second, { title, kind: "concept", afterThis: `Do ${title}.` });
      for (const n of [1, 2, 3]) await w.space.outline.addKeyPoint(id, `${title} key point ${n}`);
      b.push(id);
    }
    return { ...w, first, second, a, b };
  }
  const written = (w: { calls: { task: string; text: string }[] }) =>
    w.calls.filter((c) => c.task === LESSON_TASK).map((c) => /Idea: "(\w+)"/.exec(c.text)?.[1]);

  it("only the next idea: three areas written, each preparing from the Space, write one lesson ahead", async () => {
    const w = await twoAreas();
    const third = await w.space.outline.addArea({ title: "Third" });
    const c = await w.space.outline.addIdea(third, { title: "C1", kind: "concept", afterThis: "Do C1." });
    for (const n of [1, 2, 3]) await w.space.outline.addKeyPoint(c, `C1 key point ${n}`);
    await Promise.all([w.lessons.prepare(w.sid), w.lessons.prepare(w.sid), w.lessons.prepare(w.sid)]);
    await w.lessons.prepare(w.sid);
    await w.lessons.idle();
    expect(DEFAULT_RULES.prepareAhead).toBe(1);
    expect(written(w)).toEqual(["A1"]);
  });

  it("from an area, its first idea's lesson and first bank, as many as the rules prepare ahead", async () => {
    const w = await twoAreas();
    await w.lessons.prepare(w.sid, { area: w.second as never });
    expect(written(w)).toEqual(["B1"]);
    for (const id of w.b.slice(0, 1)) {
      const idea = await w.view(id);
      expect(idea.lesson).not.toBeNull();
      expect(idea.keyPoints.every((k) => k.bank.length > 0)).toBe(true);
    }
    expect((await w.view(w.b[1]!)).lesson).toBeNull();
    // Asked again, nothing is written twice; with the next opened, the one after it is prepared.
    await w.lessons.prepare(w.sid, { area: w.second as never });
    await w.space.outline.set(w.b[0] as never, { opened: true });
    await w.lessons.prepare(w.sid, { idea: w.b[0] as never });
    expect(written(w)).toEqual(["B1", "B2"]);
    await w.lessons.idle();
  });

  it(
    "a prepared lesson counts for nothing until it is read: " + "not opened, no card read, no place in it, still New",
    async () => {
      const w = await twoAreas();
      await w.lessons.prepare(w.sid, { area: w.first as never });
      await w.lessons.idle();
      const idea = await w.view(w.a[0]!);
      expect(idea.lesson).not.toBeNull();
      expect(idea.opened).toBe(false);
      expect(idea.cardReads).toEqual([]);
      expect(idea.progress).toBeNull();
      expect(idea.keyPoints.every((k) => k.evidence.length === 0)).toBe(true);
      // Still the next New idea: what a sitting or Start would pick first.
      expect(nextNewIdeas(await w.space.state(), 1, DEFAULT_RULES, w.port.clock.now())).toEqual([w.a[0]]);
    },
  );

  it("background work never holds both slots: the learner's lesson starts at once beside it", async () => {
    const w = await twoAreas({ gate: true });
    const ahead = w.lessons.prepare(w.sid, { area: w.first as never });
    await settle();
    // Two ideas to prepare, one call at a time.
    expect(w.calls).toHaveLength(1);
    const learner = w.lessons.ensure(w.sid, w.b[0]! as never);
    await settle();
    expect(written(w)).toEqual(["A1", "B1"]);
    await w.release();
    await Promise.all([ahead, learner]);
    await w.release();
    await w.lessons.idle();
    expect(w.most()).toBeLessThanOrEqual(2);
  });
});

describe("upkeep never runs on by itself", () => {
  const small = (r: CompleteRequest) => (r.task === "idea.bank" ? firstBankReply() : undefined);
  const refills = (w: { calls: { task: string }[] }) => w.calls.filter((c) => c.task === "bank.refill").length;

  it(
    "upkeep that leaves the bank short (the model keeps writing one recall question) waits a pause before it asks " +
      "the same again",
    async () => {
      let n = 0;
      const one = (r: CompleteRequest) =>
        r.task === "bank.refill"
          ? JSON.stringify({ questions: [question(1, 0, { prompt: `Only recall ${++n}: which is true?` })] })
          : small(r);
      const w = await world({ reply: one });
      const id = await w.idea("A");
      await w.space.outline.set(id as never, { opened: true });
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      expect(refills(w)).toBe(0);
      // Every practice question on the first key point seen: it is about to run out, and one refill (for the whole
      // idea) is asked.
      const idea = await w.view(id);
      for (const q of idea.keyPoints[0]!.bank.filter((x) => x.asks !== "transfer" && x.keyPoints.length === 1)) {
        await w.space.evidence.recordAttempt({
          idea: id as never,
          keyPoints: [idea.keyPoints[0]!.id],
          question: q.id,
          prompt: "p",
          form: "typed",
          answer: { text: "x" },
          counts: "practice",
          via: "free",
          grades: [],
        });
      }
      await w.lessons.settle(w.sid);
      await w.lessons.idle();
      const first = refills(w);
      expect(first).toBe(1);
      // Every record change settles the Space: the same shortfall is not asked for again.
      for (let i = 0; i < 5; i++) await w.lessons.settle(w.sid);
      await w.lessons.idle();
      expect(refills(w)).toBe(first);
      // After the pause, once more; then a longer pause.
      w.port.time.now += RETRY_FIRST_MS;
      await w.lessons.settle(w.sid);
      await w.lessons.idle();
      expect(refills(w)).toBe(first + 1);
      w.port.time.now += RETRY_FIRST_MS;
      await w.lessons.settle(w.sid);
      await w.lessons.idle();
      expect(refills(w)).toBe(first + 1);
    },
  );

  it(
    "a refill that fails is not asked again on each change, nor by the learner pressing I already know this, until " +
      "its pause is over",
    async () => {
      const w = await world({ reply: (r) => (r.task === "bank.refill" ? "nonsense" : small(r)) });
      const id = await w.idea("A");
      await w.space.outline.set(id as never, { opened: true });
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      // The learner asks for more once: the refill fails.
      await w.lessons.maintain(w.sid, id, "asked");
      const first = refills(w);
      expect(first).toBeGreaterThan(0);
      for (let i = 0; i < 5; i++) {
        await w.lessons.settle(w.sid);
        await w.lessons.maintain(w.sid, id, "asked");
      }
      await w.lessons.idle();
      expect(refills(w)).toBe(first);
    },
  );

  it("a new reason (an answer made a question seen) is asked for at once, pause or not", async () => {
    const w = await world({ reply: (r) => (r.task === "bank.refill" ? "nonsense" : small(r)) });
    const id = await w.idea("A");
    await w.space.outline.set(id as never, { opened: true });
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    const first = refills(w);
    const idea = await w.view(id);
    // Two of its three practice questions seen: fewer unseen than the refill threshold, a shortfall it did not have.
    for (const q of idea.keyPoints[0]!.bank.filter((x) => x.asks !== "transfer" && x.keyPoints.length === 1).slice(
      0,
      2,
    )) {
      await w.space.evidence.recordAttempt({
        idea: id as never,
        keyPoints: [idea.keyPoints[0]!.id],
        question: q.id,
        prompt: "p",
        form: "typed",
        answer: { text: "x" },
        counts: "practice",
        via: "free",
        grades: [],
      });
    }
    await w.lessons.settle(w.sid);
    await w.lessons.idle();
    expect(refills(w)).toBeGreaterThan(first);
  });
});

describe("background work is lean: the next idea only, top-ups only when running out, only Spaces opened", () => {
  const small = (r: CompleteRequest) => (r.task === "idea.bank" ? firstBankReply() : undefined);
  const refills = (w: { calls: { task: string }[] }) => w.calls.filter((c) => c.task === "bank.refill").length;

  it(
    "tops up only the idea the learner is on: another idea running out waits until they are on it, then one call " +
      "covers all its key points",
    async () => {
      const w = await world({ reply: small });
      const [a, b] = [await w.idea("Alpha"), await w.idea("Beta")];
      w.lessons.show(w.sid as never);
      for (const id of [a, b]) {
        w.lessons.focus(id as never);
        await w.lessons.ensure(w.sid, id);
      }
      await w.lessons.idle();
      // Both run low on every key point; the learner is on Beta.
      for (const id of [a, b]) for (const n of [0, 1, 2]) await w.seeAll(id, n);
      await w.lessons.settle(w.sid);
      await w.lessons.idle();
      expect(refills(w)).toBe(1);
      const asked = w.port.models.requests.filter((r) => r.task === "bank.refill").map((r) => r.messages[0]!.content);
      expect(asked[0]).toContain("Beta key point 1");
      expect(asked[0]).toContain("Beta key point 3");
      expect(asked[0]).not.toContain("Alpha");
      // Back on Alpha: its turn, one call.
      w.lessons.focus(a as never);
      await w.lessons.settle(w.sid);
      await w.lessons.idle();
      expect(refills(w)).toBe(2);
    },
  );

  it("opening a Space, no idea opened yet, tops up no idea's bank, though one is running low", async () => {
    const w = await world({ reply: small });
    const id = await w.idea("Alpha");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    for (const n of [0, 1, 2]) await w.seeAll(id, n);
    const fresh = w.make();
    const work = createLessonWork(fresh);
    const before = refills(w);
    work.opened(w.sid as never, null);
    await work.idle();
    await fresh.idle();
    expect(refills(w)).toBe(before);
  });

  it(
    "the learner asking for more while upkeep runs that decided not to top up (a replacement under way) gets the " +
      "top-up after it",
    async () => {
      const w = await world({ reply: small, hold: ["bank.refill"] });
      const id = await w.idea("Alpha");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      // The learner has left the idea: its bank, one question short once the report withdraws it, is not topped up
      // ahead.
      w.lessons.focus(null);
      const gone = (await w.view(id)).keyPoints[0]!.bank.find((q) => !q.card && q.keyPoints.length === 1)!;
      await w.space.teaching.retireQuestion(gone.id, "reported");
      expect(
        w.lessons.answerReport(w.sid, id, { what: "error", on: "question", question: gone, retired: true, note: null }),
      ).toBe("replace");
      await vi.waitFor(() => expect(refills(w)).toBe(1));
      // The replacement alone is asked for: the bank is not topped up ahead.
      expect(w.calls.filter((c) => c.task === "bank.refill")[0]!.text).not.toContain("transfer case");
      const urgent = w.lessons.maintain(w.sid, id, "asked");
      await w.release();
      await urgent;
      await w.release();
      await w.lessons.idle();
      const asked = w.calls.filter((c) => c.task === "bank.refill");
      expect(asked).toHaveLength(2);
      expect(asked[1]!.text).toContain("needs one transfer case");
    },
  );

  it(
    "withdrawn questions on two key points, a reply that writes for one: the other's is handed back and asked for " +
      "after a pause",
    async () => {
      // A model that writes only for the first key point it is asked about.
      const firstOnly = (r: CompleteRequest) => {
        if (r.task !== "bank.refill") return small(r);
        return JSON.stringify({ questions: firstPointOf(r.messages[0]!.content) });
      };
      const w = await world({ reply: firstOnly });
      const id = await w.idea("Alpha");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      const points = (await w.view(id)).keyPoints;
      const gone = [0, 1].map((n) => points[n]!.bank.find((q) => !q.card && q.keyPoints.length === 1)!);
      for (const q of gone) await w.space.teaching.retireQuestion(q.id, "reported");
      // Both withdrawn before upkeep runs: one call asks for both replacements.
      for (const q of gone)
        w.lessons.answerReport(w.sid, id, { what: "error", on: "question", question: q, retired: true, note: null });
      await w.lessons.idle();
      const first = w.calls.filter((c) => c.task === "bank.refill");
      expect(first.some((c) => c.text.includes(JSON.stringify(gone[1]!.prompt)))).toBe(true);
      const before = w.calls.length;
      // Within the pause, nothing; after it, the second key point's replacement is asked for again, alone.
      await w.lessons.maintain(w.sid, id);
      expect(w.calls.length).toBe(before);
      w.port.time.now += RETRY_FIRST_MS;
      await w.lessons.maintain(w.sid, id);
      const again = w.calls.slice(before).filter((c) => c.task === "bank.refill");
      expect(again).toHaveLength(1);
      expect(again[0]!.text).toContain(JSON.stringify(gone[1]!.prompt));
      expect(again[0]!.text).not.toContain(JSON.stringify(gone[0]!.prompt));
    },
  );

  it(
    "two withdrawn questions on one key point, a reply that writes one practice question and a transfer case for " +
      "it: one is replaced, the other asked for after a pause",
    async () => {
      // A model that writes, for the first key point, its transfer case and one practice question, however many were
      // asked for.
      const oneEach = (r: CompleteRequest) => {
        if (r.task !== "bank.refill") return small(r);
        const mine = firstPointOf(r.messages[0]!.content);
        return JSON.stringify({
          questions: [
            ...mine.filter((q) => q["asks"] !== "transfer").slice(0, 1),
            ...mine.filter((q) => q["asks"] === "transfer"),
          ],
        });
      };
      const w = await world({ reply: oneEach });
      const id = await w.idea("Alpha");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      const gone = (await w.view(id)).keyPoints[0]!.bank.filter((q) => !q.card && q.keyPoints.length === 1).slice(0, 2);
      for (const q of gone) await w.space.teaching.retireQuestion(q.id, "reported");
      for (const q of gone)
        w.lessons.answerReport(w.sid, id, { what: "error", on: "question", question: q, retired: true, note: null });
      await w.lessons.idle();
      const before = w.calls.length;
      w.port.time.now += RETRY_FIRST_MS;
      await w.lessons.maintain(w.sid, id);
      const again = w.calls.slice(before).filter((c) => c.task === "bank.refill");
      expect(again).toHaveLength(1);
      expect(again[0]!.text).toContain(JSON.stringify(gone[1]!.prompt));
      expect(again[0]!.text).not.toContain(JSON.stringify(gone[0]!.prompt));
    },
  );

  it("prepares ahead only in the Space on screen", async () => {
    const w = await world({ reply: small });
    const here = await w.idea("Alpha");
    const away = await w.other("Elsewhere");
    const there = await away.add("Away");
    w.lessons.show(w.sid as never);
    await w.lessons.prepare(away.id);
    await w.lessons.prepare(w.sid);
    await w.lessons.idle();
    expect((await w.view(here)).lesson).not.toBeNull();
    expect((await away.handle.state()).areas[0]!.ideas.find((i) => i.id === there)!.lesson).toBeNull();
  });

  it("settles no Space the learner has not opened this session; one opened and left still is", async () => {
    const w = await world({ reply: small });
    const id = await w.idea("Alpha");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    // Owed: practice on it runs low. A new session (a new lesson cache) that has shown only another Space.
    await w.seeAll(id);
    const fresh = w.make();
    const away = await w.other("Elsewhere");
    fresh.show(away.id);
    const before = refills(w);
    await fresh.settle(w.sid);
    await fresh.idle();
    expect(refills(w)).toBe(before);
    // Opened, then left for the other Space: its owed work is done when it is settled.
    fresh.show(w.sid as never);
    fresh.focus(id as never);
    await fresh.settle(w.sid);
    await fresh.idle();
    expect(refills(w)).toBe(before + 1);
  });
});

describe("what a restart does not lift", () => {
  it("the day's rewrites are kept in the device folder: a new run still knows the cap is reached", async () => {
    const w = await world();
    let kept: string | null = null;
    const memory = { read: async () => kept, write: async (text: string) => void (kept = text) };
    const make = () =>
      createLessons({
        modelWork: createModels(w.port.models, TASKS).work,
        teaching: createTeaching(createModels(w.port.models, TASKS).asking),
        record: () => w.record,
        rules: () => DEFAULT_RULES,
        now: () => w.port.clock.now(),
        changed: async () => undefined,
        memory,
      });
    const first = make();
    const id = await w.idea("A");
    await first.ensure(w.sid, id);
    for (let n = 0; n < DEFAULT_RULES.rewritesPerDay; n++) await first.regenerate(w.sid, id);
    await first.idle();
    expect(first.answerReport(w.sid, id, ON_LESSON)).toBe("capped");
    const second = make();
    await second.settle(w.sid);
    expect(second.answerReport(w.sid, id, ON_LESSON)).toBe("capped");
    w.port.time.now += 25 * 60 * 60 * 1000;
    expect(second.answerReport(w.sid, id, ON_LESSON)).toBe("rewrite");
    await second.idle();
  });
});

describe("the Prepare ahead switch", () => {
  it("promotes a lesson already being prepared without restarting it when background work is disabled", async () => {
    const w = await world({ gate: true });
    const id = await w.idea("Alpha");
    w.lessons.show(w.sid);
    const preparing = w.lessons.prepare(w.sid);
    await w.tick();
    expect(w.calls.filter((call) => call.task === LESSON_TASK)).toHaveLength(1);
    w.lessons.focus(id);
    const opening = w.lessons.ensure(w.sid, id);
    await w.tick();
    await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
    await w.tick();
    expect(w.stops).toEqual([]);
    expect(w.calls.filter((call) => call.task === LESSON_TASK)).toHaveLength(1);
    await w.release();
    await Promise.all([preparing, opening]);
    expect((await w.view(id)).lesson).not.toBeNull();
  });

  it(
    "Prepare ahead turned off while upkeep's top-up runs: the call finishes and is written, and Keep practising " +
      "joins it with no second call",
    async () => {
      const w = await world({ hold: ["bank.refill"] });
      const idea = await w.idea("A");
      w.lessons.show(w.sid);
      w.lessons.focus(idea);
      await w.lessons.ensure(w.sid, idea);
      await w.lessons.idle();
      // Practice on it is about to run out: its upkeep asks for more, prepared ahead.
      await w.seeAll(idea);
      const bank = async () => (await w.view(idea)).keyPoints[0]!.bank.length;
      const before = await bank();
      void w.lessons.maintain(w.sid, idea);
      await vi.waitFor(() => expect(tasks(w.calls)).toContain("bank.refill"));
      await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
      await w.tick();
      expect(w.stops).toEqual([]);
      expect(w.models.work.activity.view().running.map((c) => [c.task, c.demand === "asked"])).toEqual([
        ["bank.refill", false],
      ]);
      // The learner asks for more: the same upkeep becomes theirs, as it runs.
      const urgent = w.lessons.maintain(w.sid, idea, "asked");
      await vi.waitFor(() =>
        expect(w.models.work.activity.view().running.map((c) => [c.task, c.demand === "asked"])).toEqual([
          ["bank.refill", true],
        ]),
      );
      await w.release();
      await urgent;
      expect(tasks(w.calls).filter((t) => t === "bank.refill")).toHaveLength(1);
      expect(await bank()).toBeGreaterThan(before);
    },
  );

  it(
    "urgent practice promotes upkeep waiting at background rank: it takes the learner's turn, and no second upkeep " +
      "starts",
    async () => {
      const w = await world({ hold: ["bank.refill"] });
      const a = await w.idea("A");
      const b = await w.idea("B");
      await w.lessons.ensure(w.sid, a);
      await w.lessons.ensure(w.sid, b);
      await w.lessons.idle();
      await w.seeAll(a);
      await w.seeAll(b);
      void w.lessons.maintain(w.sid, a);
      await vi.waitFor(() => expect(tasks(w.calls)).toContain("bank.refill"));
      // A's upkeep holds the one background slot; B's waits behind it.
      void w.lessons.maintain(w.sid, b);
      await vi.waitFor(() => expect(w.models.work.activity.view().queued.map((c) => c.task)).toContain("bank.refill"));
      const urgent = w.lessons.maintain(w.sid, b, "asked");
      await vi.waitFor(() =>
        expect(w.models.work.activity.view().running.map((c) => c.task)).toEqual(["bank.refill", "bank.refill"]),
      );
      expect(w.models.work.activity.view().queued).toEqual([]);
      expect(w.stops).toEqual([]);
      await w.release();
      await urgent;
      await w.lessons.idle();
    },
  );

  it("upkeep raised to urgent while it reads the settings, with background work off, still runs", async () => {
    const w = await world();
    const idea = await w.idea("A");
    await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
    w.lessons.show(w.sid);
    w.lessons.focus(idea);
    await w.lessons.ensure(w.sid, idea);
    await w.lessons.idle();
    expect(tasks(w.calls)).not.toContain("bank.refill");
    const quiet = w.lessons.maintain(w.sid, idea);
    const urgent = w.lessons.maintain(w.sid, idea, "asked");
    await Promise.all([quiet, urgent]);
    expect(tasks(w.calls)).toContain("bank.refill");
  });

  it("re-enabling prepares only the next idea in the Space on screen", async () => {
    const w = await world();
    await w.models.work.setSettings({ callsAtOnce: 4, prepareAhead: false });
    const ids = [await w.idea("Alpha"), await w.idea("Beta"), await w.idea("Gamma")];
    const away = await w.other("Elsewhere");
    await away.add("Away");
    w.lessons.show(away.id);
    await w.lessons.prepare(away.id);
    w.lessons.show(w.sid);
    w.lessons.focus(null);
    await w.lessons.prepare(w.sid);
    expect(w.calls.filter((call) => call.task === LESSON_TASK)).toHaveLength(0);
    await w.models.work.setSettings({ callsAtOnce: 4, prepareAhead: true });
    await w.lessons.idle();
    const written = await Promise.all(ids.map((id) => w.view(id)));
    expect(written.map((idea) => idea.lesson !== null)).toEqual([true, false, false]);
    expect(
      w.calls.filter((call) => call.task === LESSON_TASK).map((call) => /Idea: "(\w+)"/.exec(call.text)?.[1]),
    ).toEqual(["Alpha"]);
    expect((await away.handle.state()).areas[0]!.ideas[0]!.lesson).toBeNull();
  });
});

describe("the idea on screen goes first in the waiting line", () => {
  it("its upkeep goes before lessons written ahead", async () => {
    const w = await world({ gate: true });
    const x = await w.idea("Xray");
    const ensured = w.lessons.ensure(w.sid, x);
    await w.release();
    await ensured;
    await w.release();
    await w.lessons.idle();
    // Its first key point's questions answered: it is about to run out. The learner has read it: the next New idea is
    // another.
    await w.space.outline.set(x as never, { opened: true });
    const idea = await w.view(x);
    for (const q of idea.keyPoints[0]!.bank.filter((b) => b.asks !== "transfer" && b.keyPoints.length === 1).slice(
      0,
      6,
    )) {
      await w.space.evidence.recordAttempt({
        idea: x as never,
        keyPoints: [idea.keyPoints[0]!.id],
        question: q.id,
        prompt: "p",
        form: "typed",
        answer: { text: "x" },
        counts: "practice",
        via: "free",
        grades: [],
      });
    }
    await w.idea("Alpha");
    w.lessons.focus(x as never);
    const before = w.calls.length;
    // Alpha's lesson is written ahead (the one background slot), then Xray's upkeep and Alpha's bank both wait for it.
    const ahead = w.lessons.prepare(w.sid);
    await settle();
    const upkeep = w.lessons.maintain(w.sid, x);
    await settle();
    expect(w.calls.slice(before).map((c) => c.task)).toEqual([LESSON_TASK]);
    await w.releaseOnce();
    expect(w.calls.slice(before).map((c) => c.task)).toEqual([LESSON_TASK, "bank.refill"]);
    await w.release();
    await Promise.all([ahead, upkeep]);
    await w.release();
    await w.lessons.idle();
  });

  it(
    "work the learner asked for stays theirs when they leave it: its next call goes first, and a new idea's lesson " +
      "waits for a slot",
    async () => {
      const w = await world({ gate: true });
      const a = await w.idea("Alpha");
      const b = await w.idea("Beta");
      const c = await w.idea("Gamma");
      w.lessons.focus(a as never);
      const ea = w.lessons.ensure(w.sid, a);
      w.lessons.focus(b as never);
      const eb = w.lessons.ensure(w.sid, b);
      await settle();
      // The learner has left both: their next calls (the banks) are still theirs, and both run.
      w.lessons.focus(c as never);
      await w.releaseOnce();
      const titles = () => w.calls.map((x) => `${x.task}:${/Idea: "(\w+)"/.exec(x.text)?.[1] ?? "?"}`);
      expect(titles().filter((t) => t.startsWith("idea.bank"))).toHaveLength(2);
      // A new lesson the learner asks for waits for one of them to end: none is stopped for it.
      const ec = w.lessons.ensure(w.sid, c);
      await settle();
      expect(titles()).not.toContain("idea.lesson:Gamma");
      expect(w.stops).toEqual([]);
      await w.release();
      await Promise.all([ea, eb, ec]);
      await w.release();
      await w.lessons.idle();
      expect(titles().filter((t) => t.startsWith("idea.lesson"))).toEqual([
        "idea.lesson:Alpha",
        "idea.lesson:Beta",
        "idea.lesson:Gamma",
      ]);
      for (const id of [a, b, c]) expect((await w.view(id)).lesson).not.toBeNull();
    },
  );
});

describe("the Space on screen goes first in the waiting line", () => {
  /** The bank a lesson comes with is a first practice's worth; "Full" ideas get the whole bank. */
  const small = (r: CompleteRequest) =>
    r.task === "idea.bank" && !r.messages[0]!.content.includes("Full") ? firstBankReply() : undefined;
  const label = (c: { task: string; text: string }) => `${c.task}:${/(\w+) key point 1/.exec(c.text)?.[1] ?? "?"}`;
  /**
   * Another Space whose two ideas were written and practised there until they run low, and whose upkeep now waits for
   * the model: one refill in flight.
   */
  async function busyElsewhere(w: Awaited<ReturnType<typeof world>>) {
    const away = await w.other("Elsewhere");
    const ideas = [await away.add("Eone"), await away.add("Etwo")];
    w.lessons.show(away.id);
    for (const i of ideas) await w.lessons.ensure(away.id, i);
    for (const i of ideas) {
      const point = (await away.handle.state()).areas[0]!.ideas.find((x) => x.id === i)!.keyPoints[0]!;
      for (const q of point.bank.filter((x) => x.asks !== "transfer" && x.keyPoints.length === 1)) {
        await away.handle.evidence.recordAttempt({
          idea: i as never,
          keyPoints: [point.id],
          question: q.id,
          prompt: "p",
          form: "typed",
          answer: { text: "x" },
          counts: "practice",
          via: "free",
          grades: [],
        });
      }
      void w.lessons.maintain(away.id, i);
    }
    await until(() => w.calls.some((c) => c.task === "bank.refill"));
    return away;
  }

  it(
    "the Space on screen's lessons written ahead go before another Space's upkeep in the waiting line, and its " +
      "call in flight is never stopped for them",
    async () => {
      const w = await world({ reply: small, hold: ["bank.refill"] });
      await busyElsewhere(w);
      await w.idea("Alpha");
      await w.idea("Beta");
      await w.idea("Gamma");
      // The learner goes to this Space's page: its next idea is prepared ahead, and waits for the one slot
      // prepared-ahead work has.
      const before = w.calls.length;
      w.lessons.show(w.sid);
      w.lessons.focus(null);
      const preparing = w.lessons.prepare(w.sid);
      await until(() => w.models.work.activity.view().queued.some((c) => c.task === LESSON_TASK));
      expect(w.calls.length).toBe(before);
      expect(w.stops).toEqual([]);
      // The other Space's refill in flight ends: this Space's lesson, then its bank, go before the other Space's next
      // refill.
      await w.releaseOnce();
      await preparing;
      expect(w.calls.slice(before, before + 2).map(label)).toEqual([`${LESSON_TASK}:Alpha`, "idea.bank:Alpha"]);
      const ideas = (await w.space.state()).areas[0]!.ideas;
      expect(ideas.map((i) => i.lesson !== null)).toEqual([true, false, false]);
      expect(w.models.work.activity.view().recent.filter((c) => c.outcome?.kind !== "done")).toEqual([]);
      await w.release();
      await w.lessons.idle();
      expect(w.stops).toEqual([]);
    },
  );

  it("the other Space's work goes on once the Space on screen has none waiting", async () => {
    const w = await world({ reply: small, hold: ["bank.refill"] });
    const away = await busyElsewhere(w);
    w.lessons.show(w.sid);
    await w.release();
    await w.lessons.idle();
    // Nothing of the Space on screen was waiting: the other Space's banks were brought to size all the same.
    for (const idea of (await away.handle.state()).areas[0]!.ideas)
      expect(idea.keyPoints.every((k) => k.bank.length > 3)).toBe(true);
  });

  it(
    "a Space whose ideas were written before anything was prepared ahead: opening it, then its first idea, writes " +
      "the next one first",
    async () => {
      const hold: string[] = [];
      const w = await world({ reply: small, hold });
      // As in a record made before lessons were prepared ahead: seven ideas, the first with a lesson and its bank, not
      // yet started.
      const ids = [
        await w.idea("Full"),
        ...(await Promise.all(["Done", "Next", "Later", "Four", "Five", "Six"].map((t) => w.idea(t)))),
      ];
      await w.lessons.ensure(w.sid, ids[0]!);
      await w.lessons.idle();
      hold.push("bank.refill");
      await busyElsewhere(w);
      const before = w.calls.length;
      // The learner opens the Space, then its first idea (its lesson is there; they have not started it).
      w.lessons.show(w.sid);
      w.lessons.focus(null);
      const fromSpace = w.lessons.prepare(w.sid);
      w.lessons.focus(ids[0]!);
      const fromIdea = w.lessons.prepare(w.sid, { idea: ids[0]! });
      // The other Space's refill in flight goes on; when it ends, the prepared lesson goes before that Space's next
      // one.
      await until(() => w.models.work.activity.view().queued.some((c) => c.task === LESSON_TASK));
      await w.releaseOnce();
      await Promise.all([fromSpace, fromIdea]);
      // The idea they are at does not take a prepared one's place: the one after it is written, before any refill
      // elsewhere.
      const written = (await w.space.state()).areas[0]!.ideas.filter((i) => i.lesson !== null).map((i) => i.title);
      expect(written).toEqual(["Full", "Done"]);
      expect(w.calls.slice(before, before + 2).map(label)).toEqual([`${LESSON_TASK}:Done`, "idea.bank:Done"]);
      await w.release();
      await w.lessons.idle();
    },
  );
});

describe("preparing ahead", () => {
  it("writes at most two at once, each idea once, however often it is asked for", async () => {
    const w = await world({ gate: true });
    const ids = [await w.idea("A"), await w.idea("B"), await w.idea("C"), await w.idea("D")];
    let told = 0;
    w.models.work.activity.subscribe(() => told++);
    const asked = Promise.all([...ids, ...ids, ids[0]!].map((i) => w.lessons.ensure(w.sid, i)));
    await w.tick();
    // Two run; the other two wait for a turn, and the feed can read how many, and hears when it moves.
    expect(w.models.work.activity.view().queued).toHaveLength(2);
    expect(told).toBeGreaterThan(0);
    await w.release();
    await asked;
    expect(w.most()).toBeLessThanOrEqual(2);
    expect(w.models.work.activity.view().queued).toHaveLength(0);
    expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(4);
    for (const id of ids) expect((await w.view(id)).lesson).not.toBeNull();
  });

  it("prepares only the next New idea, and the learner's own idea first", async () => {
    const w = await world({ gate: true });
    const ids = [await w.idea("A"), await w.idea("B"), await w.idea("C")];
    const ahead = w.lessons.prepare(w.sid);
    const wanted = w.lessons.ensure(w.sid, ids[2]!);
    await w.release();
    await Promise.all([ahead, wanted]);
    expect((await w.view(ids[0]!)).lesson).not.toBeNull();
    expect((await w.view(ids[1]!)).lesson).toBeNull();
    expect((await w.view(ids[2]!)).lesson).not.toBeNull();
    expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(2);
  });

  it("writes nothing when stopped", async () => {
    const w = await world({ gate: true });
    const id = await w.idea("A");
    const asked = w.lessons.ensure(w.sid, id);
    await w.tick();
    expect(w.lessons.lessonState(id)).toMatchObject({ phase: "writing" });
    w.lessons.stop(id);
    await w.release();
    await asked;
    expect(w.lessons.lessonState(id)).toBeNull();
    expect((await w.view(id)).lesson).toBeNull();
    expect((await w.view(id)).keyPoints.every((k) => k.bank.length === 0 && k.mustHaves.length === 0)).toBe(true);
  });

  it("writes nothing for a Space that is forgotten", async () => {
    const w = await world({ gate: true });
    const id = await w.idea("A");
    const asked = w.lessons.ensure(w.sid, id);
    await w.tick();
    w.lessons.forgetSpace(w.sid);
    await w.release();
    await asked;
    expect((await w.view(id)).lesson).toBeNull();
  });

  it("writes one lesson when two windows prepare one idea", async () => {
    const w = await world({ gate: true });
    const other = w.make();
    const id = await w.idea("A");
    const both = Promise.all([w.lessons.ensure(w.sid, id), other.ensure(w.sid, id)]);
    await w.release();
    await both;
    const idea = await w.view(id);
    expect(idea.lesson).not.toBeNull();
    expect(idea.earlierLessons).toHaveLength(0);
    expect(idea.keyPoints[0]!.mustHaves).toHaveLength(2);
    // Its card check, the first bank's practice and the whole-idea question: no upkeep until practice on it runs low.
    expect(idea.keyPoints[0]!.bank).toHaveLength(1 + DEFAULT_RULES.firstBank + 1 + 1);
  });
});

describe("the independent check", () => {
  it("asks a model on another provider when a tier has one, and says so", async () => {
    const w = await world({ tiers: "two" });
    const id = await w.idea("A fact", "fact");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    expect(w.calls.find((c) => c.task === CHECK_TASK)?.model).toEqual({ provider: "codex", model: "gpt" });
    expect((await w.view(id)).lesson?.checked).toMatchObject({
      ok: true,
      independent: true,
      by: { provider: "codex" },
    });
  });

  it("is marked not independent when every tier is on the provider that wrote the lesson", async () => {
    const w = await world({ tiers: "one" });
    const id = await w.idea("A fact", "fact");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    expect(w.calls.find((c) => c.task === CHECK_TASK)?.model).toEqual({ provider: "claude", model: "sonnet" });
    expect((await w.view(id)).lesson?.checked).toMatchObject({ ok: true, independent: false });
  });

  it("is asked once per lesson, and not for a concept", async () => {
    const w = await world();
    const fact = await w.idea("A fact", "fact");
    const concept = await w.idea("A concept", "concept");
    await w.lessons.ensure(w.sid, fact);
    await w.lessons.ensure(w.sid, concept);
    await w.lessons.idle();
    await w.lessons.maintain(w.sid, fact);
    await w.lessons.maintain(w.sid, concept);
    expect(tasks(w.calls).filter((t) => t === CHECK_TASK)).toHaveLength(1);
  });

  it("freezes the idea when it fails, and one regeneration follows (never a second)", async () => {
    const w = await world({
      reply: (r) =>
        r.task === CHECK_TASK ? '{"ok": false, "points": ["P2"], "why": "The date is wrong."}' : undefined,
    });
    const id = await w.idea("A fact", "fact");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    const idea = await w.view(id);
    expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(2);
    expect(idea.earlierLessons).toHaveLength(1);
    expect(idea.earlierLessons[0]!.checked).toMatchObject({
      ok: false,
      why: "The date is wrong.",
      keyPoints: [idea.keyPoints[1]!.id],
    });
    expect(idea.frozen).toBe(true);
    // The regeneration was told what the check said.
    const again = w.port.models.requests.filter((r) => r.task === LESSON_TASK)[1]!;
    expect(again.messages[0]!.content).toContain("The date is wrong.");
    // Settling does not start a third.
    await w.lessons.settle(w.sid);
    expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(2);
  });

  it("regenerates an idea frozen by a report, and the new lesson unfreezes it", async () => {
    const w = await world();
    const id = await w.idea("A concept");
    await w.lessons.ensure(w.sid, id);
    await w.space.evidence.report({ what: "error", idea: id });
    expect((await w.view(id)).frozen).toBe(true);
    await w.lessons.settle(w.sid);
    await w.lessons.idle();
    const idea = await w.view(id);
    expect(idea.frozen).toBe(false);
    expect(idea.earlierLessons).toHaveLength(1);
    // The old questions were retired, the new ones are the bank (a first practice's worth: no upkeep until practice
    // runs low).
    expect(idea.keyPoints[0]!.bank).toHaveLength(1 + DEFAULT_RULES.firstBank + 1 + 1);
    expect(idea.keyPoints[0]!.mustHaves).toHaveLength(2);
  });
});

describe("a bank kept up", () => {
  const answer = async (
    w: Awaited<ReturnType<typeof world>>,
    id: string,
    question: string,
    grade?: "notYet" | "gotIt",
  ) => {
    const idea = await w.view(id);
    const point = idea.keyPoints[0]!;
    await w.space.evidence.recordAttempt({
      idea: idea.id,
      keyPoints: [point.id],
      question: question as never,
      prompt: "p",
      form: "typed",
      answer: { text: "x" },
      counts: "practice",
      via: "free",
      grades: grade ? [{ by: { kind: "learner" }, points: { [point.id]: { mark: grade } } }] : [],
    });
  };

  it("refills a target whose questions were all seen in the last 21 days", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    // The learner asked for more: the bank is brought to its size.
    await w.lessons.maintain(w.sid, id, "asked");
    const before = await w.view(id);
    const practice = before.keyPoints[0]!.bank.filter(
      (q) => q.asks !== "transfer" && q.keyPoints.length === 1 && !q.card,
    );
    expect(practice).toHaveLength(sizeOf(before.keyPoints[0]!));
    const refills = tasks(w.calls).filter((t) => t === "bank.refill").length;
    await w.lessons.maintain(w.sid, id);
    expect(tasks(w.calls).filter((t) => t === "bank.refill")).toHaveLength(refills);
    for (const q of practice.slice(0, practice.length - 1)) await answer(w, id, q.id);
    await w.lessons.maintain(w.sid, id);
    const refilled = (await w.view(id)).keyPoints[0]!.bank.filter(
      (q) => q.asks !== "transfer" && q.keyPoints.length === 1,
    );
    expect(tasks(w.calls).filter((t) => t === "bank.refill").length).toBeGreaterThan(refills);
    expect(refilled.length).toBeGreaterThan(practice.length);
    // 21 days later they are unseen again: nothing more to do.
    const calls = w.calls.length;
    w.port.time.now += 22 * 86_400_000;
    await w.lessons.maintain(w.sid, id);
    expect(w.calls.length).toBe(calls);
  });

  it("does nothing while the lesson the idea shows has not arrived (still syncing)", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.regenerate(w.sid, id);
    await w.lessons.idle(); // the upkeep that follows the rewrite is over before what is asked while syncing is counted
    const idea = await w.view(id);
    expect(idea.earlierLessons).toHaveLength(1);
    for (const q of idea.keyPoints[0]!.bank.filter((x) => x.asks !== "transfer" && x.keyPoints.length === 1).slice(
      0,
      6,
    )) {
      await w.space.evidence.recordAttempt({
        idea: id as never,
        keyPoints: [idea.keyPoints[0]!.id],
        question: q.id,
        prompt: "p",
        form: "typed",
        answer: { text: "x" },
        counts: "practice",
        via: "free",
        grades: [],
      });
    }
    w.port.record.put(`spaces/${w.sid}/lessons/${id}/${fileOf(idea.lesson!.id)}.md`, "not yet synced");
    expect((await w.space.teaching.lesson(id))?.syncing).toBe(true);
    const calls = w.calls.length;
    await w.lessons.maintain(w.sid, id);
    expect(w.calls.length).toBe(calls);
  });

  it("retires a failed transfer case as spent and replaces it with a new one", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    // The learner asked for more: the bank is brought to its size.
    await w.lessons.maintain(w.sid, id, "asked");
    const transfer = (await w.view(id)).keyPoints[0]!.bank.find((q) => q.asks === "transfer")!;
    await answer(w, id, transfer.id, "notYet");
    await w.lessons.maintain(w.sid, id);
    const bank = (await w.view(id)).keyPoints[0]!.bank;
    expect(bank.some((q) => q.id === transfer.id)).toBe(false);
    expect(bank.filter((q) => q.asks === "transfer")).toHaveLength(1);
    expect(bank.find((q) => q.asks === "transfer")!.id).not.toBe(transfer.id);
  });

  it("keeps a passed transfer case, and keeps one unseen beside it", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    // The learner asked for more: the bank is brought to its size.
    await w.lessons.maintain(w.sid, id, "asked");
    const transfer = (await w.view(id)).keyPoints[0]!.bank.find((q) => q.asks === "transfer")!;
    await answer(w, id, transfer.id, "gotIt");
    await w.lessons.maintain(w.sid, id);
    const bank = (await w.view(id)).keyPoints[0]!.bank;
    expect(bank.some((q) => q.id === transfer.id)).toBe(true);
    expect(bank.filter((q) => q.asks === "transfer")).toHaveLength(2);
  });
});

describe("a tap question is kept only if its key fits its shape", () => {
  it("is refused by the record when it does not, and nothing of the change is written", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    const before = (await w.view(id)).keyPoints[0]!;
    const k = before.id;
    const bad = {
      form: "tap" as const,
      shape: "choose" as const,
      prompt: "p",
      options: [{ text: "a" }, { text: "b" }, { text: "c" }],
      key: [0, 1],
      keyPoints: [k],
      asks: "recall" as const,
      taughtBy: { sentence: "s" },
    };
    await expect(
      w.space.teaching.addQuestions(
        [bad],
        { lesson: lessonId("0".repeat(32)), cards: [] },
        { provider: "claude-code", model: "m" },
      ),
    ).rejects.toMatchObject({ code: "invalid" });
    expect((await w.view(id)).keyPoints[0]!.bank).toHaveLength(before.bank.length);
  });
});

describe("regenerating", () => {
  it("never splits an idea: a split reply fails and nothing changes", async () => {
    const split = JSON.stringify({
      several: [
        { title: "Part one", kind: "fact", afterThis: "Name it.", points: ["P1"] },
        { title: "Part two", kind: "concept", afterThis: "Explain it.", points: ["P2", "P3"] },
      ],
    });
    let again = false;
    const w = await world({ reply: (r) => (r.task === "idea.lesson" && again ? split : undefined) });
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    const first = (await w.view(id)).lesson!.id;
    again = true;
    await w.lessons.regenerate(w.sid, id);
    expect(w.lessons.lessonState(id)).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
    const ideas = (await w.space.state()).areas.flatMap((a) => a.ideas);
    expect(ideas.map((i) => i.title)).toEqual(["A"]);
    expect(ideas[0]!.lesson!.id).toBe(first);
  });
});

describe("what the learner reported", () => {
  const lessonCalls = (w: Awaited<ReturnType<typeof world>>) => w.calls.filter((c) => c.task === "idea.lesson");

  it("a card reported with words: the lesson written again is told the card and the words, quoted", async () => {
    const w = await world();
    const id = await w.idea("A concept");
    await w.lessons.ensure(w.sid, id);
    const lesson = (await w.space.teaching.lesson(id))!;
    await w.space.evidence.report({ what: "error", idea: id, card: lesson.cards[1]!.card, note: "it says 3, it is 4" });
    await w.lessons.regenerate(w.sid, id);
    const text = lessonCalls(w)[1]!.text;
    expect(text).toContain(`An error was reported in this card: ${JSON.stringify(lesson.cards[1]!.text)}`);
    expect(text).toContain('"it says 3, it is 4"');
    expect((await w.view(id)).frozen).toBe(false);
    // The new lesson has answered it: the next rewrite is not told again.
    expect((await w.view(id)).complaints).toEqual([]);
  });

  it(
    "a question that was not taught: the lesson is told so, the question is kept until then, and a fair version is " +
      "asked for in the new bank",
    async () => {
      const w = await world();
      const id = await w.idea("A concept");
      await w.lessons.ensure(w.sid, id);
      const before = await w.view(id);
      const asked = before.keyPoints[0]!.bank[0]!;
      await w.space.evidence.report({
        what: "notTaught",
        idea: id,
        question: asked.id,
        note: "never said what it costs",
      });
      expect((await w.view(id)).keyPoints[0]!.bank.map((q) => q.id)).toContain(asked.id);
      expect((await w.view(id)).frozen).toBe(false);
      await w.lessons.regenerate(w.sid, id);
      const lesson = lessonCalls(w)[1]!.text;
      expect(lesson).toContain("left something out");
      expect(lesson).toContain(
        `a question the learner met and the lesson had not taught: ${JSON.stringify(asked.prompt)}`,
      );
      expect(lesson).toContain('"never said what it costs"');
      const bank = w.calls.filter((c) => c.task === "idea.bank")[1]!.text;
      expect(bank).toContain("write a fair version of each");
      expect(bank).toContain(JSON.stringify(asked.prompt));
    },
  );

  it(
    "a question reported as wrong is replaced by one, told " + "its prompt and the words, so the bank keeps its size",
    async () => {
      const w = await world();
      const id = await w.idea("A concept");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      const point = (await w.view(id)).keyPoints[0]!;
      const size = point.bank.length;
      const gone = point.bank.find((q) => q.asks !== "transfer" && q.keyPoints.length === 1)!;
      await w.space.evidence.report({ what: "error", idea: id, question: gone.id, note: "two answers are right" });
      await w.space.teaching.retireQuestion(gone.id, "reported");
      expect((await w.view(id)).keyPoints[0]!.bank).toHaveLength(size - 1);
      const calls = w.calls.length;
      expect(
        w.lessons.answerReport(w.sid, id, {
          what: "error",
          on: "question",
          question: gone,
          retired: true,
          note: "two answers are right",
        }),
      ).toBe("replace");
      await w.lessons.idle();
      const refill = w.calls.slice(calls).filter((c) => c.task === "bank.refill");
      expect(refill).toHaveLength(1);
      expect(refill[0]!.text).toContain(
        `A question on P1 was reported as wrong and withdrawn: ${JSON.stringify(gone.prompt)}`,
      );
      expect(refill[0]!.text).toContain('"two answers are right"');
      // A wrong question is answered by its replacement alone: the lesson is not written again.
      expect(w.calls.slice(calls).filter((c) => c.task === "idea.lesson")).toEqual([]);
      const after = (await w.view(id)).keyPoints[0]!;
      expect(after.bank.length).toBeGreaterThanOrEqual(size);
      expect(after.bank.map((q) => q.id)).not.toContain(gone.id);
      // Asked once: another upkeep has nothing of it left.
      const again = w.calls.length;
      await w.lessons.maintain(w.sid, id);
      expect(w.calls.slice(again).filter((c) => c.text.includes("withdrawn"))).toEqual([]);
    },
  );

  it("two questions withdrawn on one key point: the refill is told both, so it gives back neither", async () => {
    const w = await world();
    const id = await w.idea("A concept");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    const gone = (await w.view(id)).keyPoints[0]!.bank.filter(
      (q) => q.asks !== "transfer" && q.keyPoints.length === 1,
    ).slice(0, 2);
    expect(gone).toHaveLength(2);
    for (const q of gone) await w.space.teaching.retireQuestion(q.id, "reported");
    const calls = w.calls.length;
    for (const q of gone)
      w.lessons.answerReport(w.sid, id, { what: "error", on: "question", question: q, retired: true, note: null });
    await w.lessons.idle();
    const refill = w.calls.slice(calls).filter((c) => c.task === "bank.refill");
    expect(refill).toHaveLength(1);
    for (const q of gone) expect(refill[0]!.text).toContain(`withdrawn: ${JSON.stringify(q.prompt)}`);
  });

  it(
    "a report made while a rewrite is being written waits " +
      "for the next one, which follows by itself and is told it",
    async () => {
      const w = await world({ gate: true });
      const id = await w.idea("A concept");
      const first = w.lessons.ensure(w.sid, id);
      await w.release();
      await first;
      await w.lessons.idle();
      const asked = (await w.view(id)).keyPoints[0]!.bank[0]!;
      await w.space.evidence.report({
        what: "error",
        idea: id,
        card: (await w.space.teaching.lesson(id))!.cards[0]!.card,
        note: "card is wrong",
      });
      const running = w.lessons.regenerate(w.sid, id);
      await w.tick();
      // While that one is being written, the learner says a question was not taught.
      await w.space.evidence.report({ what: "notTaught", idea: id, question: asked.id, note: "never said" });
      await w.release();
      await running;
      await w.release();
      await w.lessons.idle();
      const rewrites = w.calls.filter((c) => c.task === "idea.lesson").slice(1);
      expect(rewrites).toHaveLength(2);
      expect(rewrites[0]!.text).toContain("card is wrong");
      expect(rewrites[0]!.text).not.toContain("never said");
      expect(rewrites[1]!.text).toContain('"never said"');
      expect((await w.view(id)).complaints).toEqual([]);
    },
  );

  it(
    "a rewrite retried after its bank failed answers only what its lesson was told: a report made since waits for " +
      "the next",
    async () => {
      let bankDown = false;
      const w = await world({ reply: (r) => (bankDown && r.task === "idea.bank" ? new Error("down") : undefined) });
      const id = await w.idea("A concept");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      const asked = (await w.view(id)).keyPoints[0]!.bank[0]!;
      await w.space.evidence.report({
        what: "error",
        idea: id,
        card: (await w.space.teaching.lesson(id))!.cards[0]!.card,
        note: "card is wrong",
      });
      bankDown = true;
      await w.lessons.regenerate(w.sid, id);
      expect(w.lessons.lessonState(id)?.phase).toBe("failed");
      // After it failed, and before the retry, the learner says a question was not taught.
      await w.space.evidence.report({ what: "notTaught", idea: id, question: asked.id, note: "never said" });
      bankDown = false;
      w.port.time.now += RETRY_FIRST_MS;
      await w.lessons.regenerate(w.sid, id);
      await w.lessons.idle();
      const rewrites = lessonCalls(w).slice(1);
      // The retry kept the lesson written for the first report; the one made since is answered by a lesson that was
      // told it.
      expect(rewrites).toHaveLength(2);
      expect(rewrites[0]!.text).not.toContain("never said");
      expect(rewrites[1]!.text).toContain('"never said"');
      expect((await w.view(id)).complaints).toEqual([]);
    },
  );

  it(
    "a not-taught report that no rewrite answered (it was lost, or failed) is written for when the Space settles; " +
      "not past the day's rewrites",
    async () => {
      const w = await world();
      const id = await w.idea("A concept");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      const asked = (await w.view(id)).keyPoints[0]!.bank[0]!;
      await w.space.evidence.report({ what: "notTaught", idea: id, question: asked.id });
      await w.lessons.settle(w.sid);
      await w.lessons.idle();
      const lessonCalls = () => w.calls.filter((c) => c.task === "idea.lesson").length;
      expect(lessonCalls()).toBe(2);
      expect((await w.view(id)).complaints).toEqual([]);
      // Three rewrites in a day are the cap: a fourth report waits, and settling does not write it.
      for (let n = 0; n < 2; n++) await w.lessons.regenerate(w.sid, id);
      expect(w.lessons.answerReport(w.sid, id, ON_LESSON)).toBe("capped");
      const again = (await w.view(id)).keyPoints[0]!.bank[0]!;
      await w.space.evidence.report({ what: "notTaught", idea: id, question: again.id });
      const before = lessonCalls();
      await w.lessons.settle(w.sid);
      await w.lessons.idle();
      expect(lessonCalls()).toBe(before);
      expect((await w.view(id)).complaints).toHaveLength(1);
      // A day later it is written, with what was said.
      w.port.time.now += 25 * 60 * 60 * 1000;
      await w.lessons.settle(w.sid);
      await w.lessons.idle();
      expect(lessonCalls()).toBe(before + 1);
      expect((await w.view(id)).complaints).toEqual([]);
    },
  );

  it("a replacement that cannot be written leaves the record as it was, and never throws", async () => {
    const w = await world({ reply: (r) => (r.task === "bank.refill" ? new Error("model down") : undefined) });
    const id = await w.idea("A concept");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    const point = (await w.view(id)).keyPoints[0]!;
    const size = point.bank.length;
    expect(
      w.lessons.answerReport(w.sid, id, {
        what: "error",
        on: "question",
        question: { keyPoints: [point.id], asks: "recall", prompt: "p" },
        retired: true,
        note: null,
      }),
    ).toBe("replace");
    await w.lessons.idle();
    expect((await w.view(id)).keyPoints[0]!.bank).toHaveLength(size);
  });

  it(
    "a report on a card, on the lesson, or on a question it did not teach has the lesson written again, told what " +
      "was said",
    async () => {
      const w = await world();
      const id = await w.idea("A concept");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      const lessonCalls = () => w.calls.filter((c) => c.task === "idea.lesson");
      const card = (await w.space.teaching.lesson(id))!.cards[0]!.card;
      await w.space.evidence.report({ what: "error", idea: id, card, note: "card is wrong" });
      expect(
        w.lessons.answerReport(w.sid, id, { what: "error", on: "card", retired: false, note: "card is wrong" }),
      ).toBe("rewrite");
      await w.lessons.idle();
      expect(lessonCalls()).toHaveLength(2);
      expect(lessonCalls()[1]!.text).toContain("card is wrong");
      const q = (await w.view(id)).keyPoints[0]!.bank[0]!;
      await w.space.evidence.report({ what: "notTaught", idea: id, question: q.id, note: "never said" });
      expect(
        w.lessons.answerReport(w.sid, id, {
          what: "notTaught",
          on: "question",
          question: q,
          retired: false,
          note: "never said",
        }),
      ).toBe("rewrite");
      await w.lessons.idle();
      expect(lessonCalls()).toHaveLength(3);
      expect(lessonCalls()[2]!.text).toContain('"never said"');
      expect((await w.view(id)).complaints).toEqual([]);
    },
  );

  it(
    "a question reported as wrong that is a whole-idea or transfer one, or was not withdrawn, is left to upkeep: " +
      "nothing is asked for",
    async () => {
      const w = await world();
      const id = await w.idea("A concept");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      const points = (await w.view(id)).keyPoints.map((k) => k.id);
      const calls = w.calls.length;
      expect(
        w.lessons.answerReport(w.sid, id, {
          what: "error",
          on: "question",
          question: { keyPoints: points, asks: "predict", prompt: "whole" },
          retired: true,
          note: null,
        }),
      ).toBe("none");
      expect(
        w.lessons.answerReport(w.sid, id, {
          what: "error",
          on: "question",
          question: { keyPoints: [points[0]!], asks: "transfer", prompt: "case" },
          retired: true,
          note: null,
        }),
      ).toBe("none");
      expect(
        w.lessons.answerReport(w.sid, id, {
          what: "error",
          on: "question",
          question: { keyPoints: [points[0]!], asks: "recall", prompt: "kept" },
          retired: false,
          note: null,
        }),
      ).toBe("none");
      await w.lessons.idle();
      expect(w.calls.slice(calls)).toEqual([]);
    },
  );

  it(
    "past the day's rewrites a report starts nothing and " + "says it waits; a wrong question is still replaced",
    async () => {
      const w = await world();
      const id = await w.idea("A concept");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      for (let n = 0; n < DEFAULT_RULES.rewritesPerDay; n++) await w.lessons.regenerate(w.sid, id);
      await w.lessons.idle();
      const before = w.calls.filter((c) => c.task === "idea.lesson").length;
      expect(w.lessons.answerReport(w.sid, id, { what: "notTaught", on: "lesson", retired: false, note: null })).toBe(
        "capped",
      );
      expect(w.lessons.answerReport(w.sid, id, { what: "error", on: "card", retired: false, note: null })).toBe(
        "capped",
      );
      await w.lessons.idle();
      expect(w.calls.filter((c) => c.task === "idea.lesson")).toHaveLength(before);
      const point = (await w.view(id)).keyPoints[0]!;
      expect(
        w.lessons.answerReport(w.sid, id, {
          what: "error",
          on: "question",
          question: { keyPoints: [point.id], asks: "recall", prompt: "p" },
          retired: true,
          note: null,
        }),
      ).toBe("replace");
      await w.lessons.idle();
      expect(w.calls.filter((c) => c.task === "idea.lesson")).toHaveLength(before);
    },
  );

  it(
    "a report held back by Prepare ahead off counts the day's rewrites when its rewrite starts, not only when it " +
      "is made",
    async () => {
      const w = await world({ hold: ["idea.lesson"] });
      const id = await w.idea("A concept");
      const written = () => w.calls.filter((c) => c.task === "idea.lesson").length;
      const opened = w.lessons.ensure(w.sid, id);
      await w.release();
      await opened;
      await w.lessons.idle();
      // All but two of the day's rewrites used.
      for (let n = 0; n < DEFAULT_RULES.rewritesPerDay - 2; n++) {
        const again = w.lessons.regenerate(w.sid, id);
        await w.release();
        await again;
      }
      await w.lessons.idle();
      const before = written();
      const lesson = { what: "error", on: "lesson", retired: false, note: null } as const;
      // A report's rewrite under way (one more of the day's), then a second report while Prepare ahead is off: one is
      // left for it.
      await w.space.evidence.report({ what: "error", idea: id, note: "first" });
      expect(w.lessons.answerReport(w.sid, id, lesson)).toBe("rewrite");
      await vi.waitFor(() => expect(w.lessons.lessonState(id)?.phase).toBe("writing"));
      await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
      await w.space.evidence.report({ what: "error", idea: id, note: "second" });
      expect(w.lessons.answerReport(w.sid, id, lesson)).toBe("rewrite");
      // Its rewrite is held back while Prepare ahead is off.
      await w.tick();
      await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: true });
      // The first rewrite is written, and the one that follows it answers the second report: the day's rewrites are
      // used up.
      await vi.waitFor(async () => {
        await w.release();
        expect(written()).toBe(before + 2);
      });
      await w.lessons.idle();
      expect((await w.view(id)).complaints).toEqual([]);
      // Settling the Space writes nothing more: the cap holds for the report held back.
      const settled = w.lessons.settle(w.sid);
      await w.release();
      await settled;
      await w.lessons.idle();
      expect(written()).toBe(before + 2);
    },
  );
});

describe("a thin bank is topped up, never kept as complete", () => {
  it(
    "is written when it is usable, and upkeep, when the learner asks for more, brings each key point to the bank's " +
      "size and adds the whole-idea question",
    async () => {
      let refilling = false;
      // Every slot written, but no whole-idea question.
      const thin = bankReply({ questions: forSlots(FIRST) });
      const w = await world({
        reply: (r) =>
          r.task === "idea.bank"
            ? thin
            : r.task === "bank.refill" && !refilling
              ? "nonsense"
              : r.task === "bank.whole" && !refilling
                ? "nonsense"
                : undefined,
      });
      const id = await w.idea("A");
      await w.lessons.ensure(w.sid, id);
      expect(w.lessons.lessonState(id)?.phase).toBe("ready");
      const practice = async () =>
        (await w.view(id)).keyPoints.map(
          (k) => k.bank.filter((q) => q.asks !== "transfer" && q.keyPoints.length === 1).length,
        );
      expect(await practice()).toEqual([4, 4, 4]);
      expect((await w.view(id)).keyPoints[0]!.bank.some((q) => q.keyPoints.length > 1)).toBe(false);
      refilling = true;
      await w.lessons.maintain(w.sid, id, "asked");
      expect(
        (await w.view(id)).keyPoints.every(
          (k) => k.bank.filter((q) => q.asks !== "transfer" && q.keyPoints.length === 1).length >= sizeOf(k),
        ),
      ).toBe(true);
      expect((await w.view(id)).keyPoints[0]!.bank.filter((q) => q.keyPoints.length > 1)).toHaveLength(1);
      // Nothing more to ask for now.
      const calls = w.calls.length;
      await w.lessons.maintain(w.sid, id);
      expect(w.calls.length).toBe(calls);
    },
  );

  it(
    "is not written at all, for a lesson written again, if a key point has fewer than the rules' refill threshold " +
      "even after the top-up",
    async () => {
      let thin = false;
      const bare = bankReply({
        questions: [1, 2, 3].flatMap((n) =>
          n === 2 ? [transfer(n)] : [0, 1, 2, 3, 4, 5].map((i) => question(n, i)).concat([transfer(n)]),
        ),
      });
      const w = await world({
        reply: (r) =>
          !thin ? undefined : r.task === "idea.bank" ? bare : r.task === "bank.refill" ? "nonsense" : undefined,
      });
      const id = await w.idea("A");
      await w.lessons.ensure(w.sid, id);
      await w.lessons.idle();
      const before = (await w.view(id)).lesson!.id;
      thin = true;
      await w.lessons.regenerate(w.sid, id);
      // The card's own check counts as one practice question: one more is still too few. The lesson before it stays.
      expect(w.lessons.lessonState(id)).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
      expect((await w.view(id)).lesson!.id).toBe(before);
    },
  );
});

describe("the learner is never kept waiting by work prepared ahead", () => {
  it("returns from ensure at once for an idea that has a lesson, while its upkeep goes on quietly", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    const idea = await w.view(id);
    for (const q of idea.keyPoints[0]!.bank.filter((x) => x.asks !== "transfer" && x.keyPoints.length === 1).slice(
      0,
      6,
    )) {
      await w.space.evidence.recordAttempt({
        idea: id as never,
        keyPoints: [idea.keyPoints[0]!.id],
        question: q.id,
        prompt: "p",
        form: "typed",
        answer: { text: "x" },
        counts: "practice",
        via: "free",
        grades: [],
      });
    }
    const before = w.calls.length;
    await w.lessons.ensure(w.sid, id);
    // ensure has returned without waiting for the refill upkeep asks for.
    expect(w.calls.length).toBe(before);
    await w.lessons.idle();
    expect(w.calls.length).toBeGreaterThan(before);
  });

  it(
    "a lesson asked for runs to its end when the learner moves on: the next one they ask for waits for a slot, and " +
      "none is stopped or written twice",
    async () => {
      const w = await world({ gate: true });
      const a = await w.idea("Alpha");
      const b = await w.idea("Beta");
      const c = await w.idea("Gamma");
      const earlier = [w.lessons.ensure(w.sid, a), w.lessons.ensure(w.sid, b)];
      await vi.waitFor(() => expect(w.calls).toHaveLength(2));
      // Both slots are held by Alpha's and Beta's lessons, asked for by the learner. The learner opens Gamma and starts
      // it: it waits.
      w.lessons.focus(c);
      const learner = w.lessons.ensure(w.sid, c);
      await w.tick();
      expect(w.calls).toHaveLength(2);
      expect(w.stops).toEqual([]);
      await w.release();
      await Promise.all([...earlier, learner]);
      for (const id of [a, b, c]) expect((await w.view(id)).lesson).not.toBeNull();
      expect(w.calls.filter((x) => x.task === LESSON_TASK).map((x) => /Idea: "(\w+)"/.exec(x.text)?.[1])).toEqual([
        "Alpha",
        "Beta",
        "Gamma",
      ]);
      expect(w.stops).toEqual([]);
    },
  );

  it("holds the independent check to the same two at once", async () => {
    const w = await world({ gate: true });
    const ids = [
      await w.idea("A", "fact"),
      await w.idea("B", "fact"),
      await w.idea("C", "fact"),
      await w.idea("D", "fact"),
    ];
    const asked = ids.map((i) => w.lessons.ensure(w.sid, i));
    await w.release();
    await Promise.all(asked);
    await w.release();
    await w.lessons.idle();
    expect(tasks(w.calls).filter((t) => t === CHECK_TASK)).toHaveLength(4);
    expect(w.most()).toBeLessThanOrEqual(2);
  });
});

describe("work asked for always finishes, wherever the learner goes", () => {
  /**
   * Where the learner goes after Start: what the window tells the lesson cache on the way (lesson-work.ts and study.ts
   * do it).
   */
  const PLACES = {
    "the Space's page": (w: Awaited<ReturnType<typeof world>>) => {
      w.lessons.focus(null);
      w.lessons.show(w.sid);
    },
    Home: (w: Awaited<ReturnType<typeof world>>) => {
      w.lessons.focus(null);
      w.lessons.show(null);
    },
    "another Space": async (w: Awaited<ReturnType<typeof world>>) => {
      const away = await w.other("Elsewhere");
      await away.add("Away");
      w.lessons.focus(null);
      w.lessons.show(away.id);
      void w.lessons.prepare(away.id);
    },
    "another idea": async (w: Awaited<ReturnType<typeof world>>) => {
      const other = (await w.space.state()).areas[0]!.ideas.find((i) => i.title === "Beta")!.id;
      w.lessons.focus(other);
      void w.lessons.prepare(w.sid, { idea: other });
    },
  } as const;
  for (const [place, go] of Object.entries(PLACES)) {
    for (const prepareAhead of [true, false]) {
      it(
        `Start, then ${place}, with Prepare ahead ${prepareAhead ? "on" : "off"}: the lesson and its questions are ` +
          `written, with one call each and nothing stopped`,
        async () => {
          const w = await world({ gate: true });
          await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead });
          const id = await w.idea("Alpha");
          await w.idea("Beta");
          await w.idea("Gamma");
          w.lessons.show(w.sid);
          w.lessons.focus(id);
          // Start: the lesson is asked for, and its call is with the model.
          const started = w.lessons.ensure(w.sid, id);
          await vi.waitFor(() => expect(w.calls.map((c) => c.task)).toEqual([LESSON_TASK]));
          await go(w);
          await w.tick();
          await w.release();
          await started;
          await w.release();
          await w.lessons.idle();
          const alpha = await w.view(id);
          expect(alpha.lesson).not.toBeNull();
          expect(alpha.keyPoints.every((k) => k.bank.length > 0)).toBe(true);
          const mine = w.calls.filter((c) => /Idea: "Alpha"/.test(c.text) || c.text.includes("Alpha key point 1"));
          expect(mine.filter((c) => c.task === LESSON_TASK)).toHaveLength(1);
          expect(mine.filter((c) => c.task === "idea.bank")).toHaveLength(1);
          expect(w.stops).toEqual([]);
          expect(w.lessons.lessonState(id)?.phase).toBe("ready");
          // What the activity list shows: each of Alpha's calls ended once, as done (a stop or a failure would show
          // here, a restart as a second call).
          const ended = w.models.work.activity.view().recent.filter((c) => c.about.idea === id);
          expect(ended.map((c) => [c.task, c.outcome?.kind]).sort()).toEqual([
            ["idea.bank", "done"],
            [LESSON_TASK, "done"],
          ]);
          expect(w.models.work.activity.view().running).toEqual([]);
        },
      );
    }
  }

  it(
    "Prepare ahead off while a lesson prepared ahead is being written: the call finishes and the lesson is kept, " +
      "its questions wait for Start, and nothing new is prepared",
    async () => {
      const w = await world({ gate: true });
      const ids = [await w.idea("Alpha"), await w.idea("Beta")];
      w.lessons.show(w.sid);
      w.lessons.focus(null);
      void w.lessons.prepare(w.sid);
      await vi.waitFor(() => expect(w.calls.map((c) => c.task)).toEqual([LESSON_TASK]));
      await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
      w.lessons.focus(ids[0]!);
      void w.lessons.prepare(w.sid, { idea: ids[0]! });
      await w.release();
      // Its tokens were spent: the lesson is kept. Its first bank, a call of its own not yet started, waits.
      await vi.waitFor(async () => expect((await w.view(ids[0]!)).lesson).not.toBeNull());
      expect(w.lessons.lessonState(ids[0]!)?.step).toBe("questions");
      expect(w.calls.map((c) => c.task)).toEqual([LESSON_TASK]);
      // The learner starts it: the bank is theirs now, and is written; Beta was never prepared.
      await w.lessons.ensure(w.sid, ids[0]!);
      await vi.waitFor(() => expect(w.calls.map((c) => c.task)).toEqual([LESSON_TASK, "idea.bank"]));
      await w.release();
      await w.lessons.idle();
      await vi.waitFor(() => expect(w.lessons.lessonState(ids[0]!)?.phase).toBe("ready"));
      expect((await w.view(ids[0]!)).keyPoints.every((k) => k.bank.length > 0)).toBe(true);
      expect((await w.view(ids[1]!)).lesson).toBeNull();
      expect(w.stops).toEqual([]);
    },
  );

  it(
    "a lesson being prepared ahead that the learner starts becomes theirs: it is not started again, and finishes " +
      "with Prepare ahead off",
    async () => {
      const w = await world({ gate: true });
      const id = await w.idea("Alpha");
      w.lessons.show(w.sid);
      w.lessons.focus(null);
      void w.lessons.prepare(w.sid);
      await vi.waitFor(() => expect(w.calls.map((c) => c.task)).toEqual([LESSON_TASK]));
      expect(w.models.work.activity.view().running.map((c) => c.demand === "asked")).toEqual([false]);
      // The learner opens it and presses Start: the call under way is theirs from now on, never back.
      w.lessons.focus(id);
      const started = w.lessons.ensure(w.sid, id);
      await vi.waitFor(() =>
        expect(w.models.work.activity.view().running.map((c) => c.demand === "asked")).toEqual([true]),
      );
      w.lessons.focus(null);
      w.lessons.show(null);
      await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
      await w.release();
      await started;
      await w.release();
      const alpha = await w.view(id);
      expect(alpha.lesson).not.toBeNull();
      // Its first bank came with it, as work asked for, though Prepare ahead is off.
      expect(alpha.keyPoints.every((k) => k.bank.length > 0)).toBe(true);
      expect(w.calls.filter((c) => c.task === LESSON_TASK)).toHaveLength(1);
      expect(
        w.models.work.activity
          .view()
          .recent.filter((c) => c.task === "idea.bank")
          .map((c) => c.demand === "asked"),
      ).toEqual([true]);
      expect(w.stops).toEqual([]);
    },
  );

  it(
    "Keep practising never waits behind upkeep's check, parked with Prepare ahead off: its top-up is written, with " +
      "one call",
    async () => {
      const hold: string[] = [];
      const w = await world({ hold });
      await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
      const a = await w.idea("A", "fact");
      w.lessons.show(w.sid);
      w.lessons.focus(a);
      await w.lessons.ensure(w.sid, a);
      await w.lessons.idle();
      expect(tasks(w.calls)).not.toContain(CHECK_TASK);
      // Something the learner asked for holds one slot; turned on, Prepare ahead settles the Space: upkeep asks for the
      // check, which waits.
      hold.push(CHECK_TASK, "idea.explain");
      const aside = w.models.asking.ask("idea.explain", { instructions: "x", contract: "y" }, [
        { role: "user", content: "aside" },
      ]);
      await vi.waitFor(() => expect(tasks(w.calls)).toContain("idea.explain"));
      await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: true });
      await vi.waitFor(() => expect(w.models.work.activity.view().queued.map((c) => c.task)).toContain(CHECK_TASK));
      await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
      // Keep practising: the top-up is asked for and written while the check still waits.
      await w.lessons.maintain(w.sid, a, "asked");
      expect(tasks(w.calls).filter((t) => t === "bank.refill")).toHaveLength(1);
      expect(tasks(w.calls)).not.toContain(CHECK_TASK);
      await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: true });
      await w.release();
      await aside.result.catch(() => undefined);
      await w.lessons.idle();
      expect(w.stops).toEqual([]);
    },
  );

  it(
    "Start on an idea whose lesson is being written again " + "(a rewrite, prepared ahead) leaves the rewrite as it is",
    async () => {
      const hold: string[] = [];
      const w = await world({ hold });
      const a = await w.idea("A");
      w.lessons.show(w.sid);
      w.lessons.focus(a);
      await w.lessons.ensure(w.sid, a);
      await w.lessons.idle();
      hold.push(LESSON_TASK);
      void w.lessons.regenerate(w.sid, a);
      await vi.waitFor(() =>
        expect(w.models.work.activity.view().running.map((c) => [c.task, c.demand === "asked"])).toEqual([
          [LESSON_TASK, false],
        ]),
      );
      await w.lessons.ensure(w.sid, a);
      await w.tick();
      // The learner reads the lesson that is there; the rewrite stays prepared ahead, and is not dropped.
      expect(w.models.work.activity.view().running.map((c) => [c.task, c.demand === "asked"])).toEqual([
        [LESSON_TASK, false],
      ]);
      expect(w.lessons.lessonState(a)?.phase).toBe("writing");
      await w.release();
      await w.lessons.idle();
      expect(w.stops).toEqual([]);
    },
  );

  it("archiving the Space ends upkeep's check", async () => {
    const hold: string[] = [];
    const w = await world({ hold });
    await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
    const a = await w.idea("A", "fact");
    w.lessons.show(w.sid);
    w.lessons.focus(a);
    await w.lessons.ensure(w.sid, a);
    await w.lessons.idle();
    hold.push(CHECK_TASK);
    await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: true });
    await vi.waitFor(() => expect(tasks(w.calls)).toContain(CHECK_TASK));
    w.lessons.forgetSpace(w.sid);
    await vi.waitFor(() => expect(w.stops).toEqual([CHECK_TASK]));
    await w.lessons.idle();
    expect((await w.view(a)).lesson?.checked ?? null).toBeNull();
  });

  it("Stop ends it, and its Space archived ends it: nothing is written", async () => {
    const w = await world({ gate: true });
    const a = await w.idea("Alpha");
    const b = await w.idea("Beta");
    const first = w.lessons.ensure(w.sid, a);
    await vi.waitFor(() => expect(w.calls).toHaveLength(1));
    w.lessons.stop(a);
    await first;
    expect(w.stops).toEqual([LESSON_TASK]);
    const second = w.lessons.ensure(w.sid, b);
    await vi.waitFor(() => expect(w.calls).toHaveLength(2));
    w.lessons.forgetSpace(w.sid);
    await second;
    expect(w.stops).toEqual([LESSON_TASK, LESSON_TASK]);
    await w.release();
    expect((await w.view(a)).lesson).toBeNull();
    expect((await w.view(b)).lesson).toBeNull();
  });
});

describe("a replacement transfer case", () => {
  it("is asked for knowing the context of the one that failed, and every context the key point has had", async () => {
    const w = await world();
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    await w.lessons.maintain(w.sid, id, "asked");
    const idea = await w.view(id);
    const transfer1 = idea.keyPoints[0]!.bank.find((q) => q.asks === "transfer")!;
    await w.space.evidence.recordAttempt({
      idea: id as never,
      keyPoints: [idea.keyPoints[0]!.id],
      question: transfer1.id,
      prompt: "p",
      form: "typed",
      answer: { text: "x" },
      counts: "practice",
      via: "free",
      grades: [{ by: { kind: "learner" }, points: { [idea.keyPoints[0]!.id]: { mark: "notYet" } } }],
    });
    await w.lessons.maintain(w.sid, id);
    const ask = w.port.models.requests.filter((r) => r.task === "bank.refill").pop()!;
    expect(ask.messages[0]!.content).toContain(transfer1.case!);
    // After the old one is retired the key point still remembers its context.
    expect((await w.view(id)).keyPoints[0]!.casesSeen).toContain(transfer1.case);
  });
});

describe("trying again", () => {
  it("keeps a rewritten lesson that passed when its bank fails, and the next try asks for the bank alone", async () => {
    let bad = false;
    const w = await world({
      reply: (r) => (r.task === "idea.bank" && bad ? bankReply({ questions: [question(9, 0)] }) : undefined),
    });
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    bad = true;
    await w.lessons.regenerate(w.sid, id);
    expect(w.lessons.lessonState(id)).toMatchObject({ phase: "failed", error: { code: "INVALID" } });
    bad = false;
    // Background work that failed waits out its pause first.
    w.port.time.now += RETRY_FIRST_MS;
    await w.lessons.regenerate(w.sid, id);
    expect(w.lessons.lessonState(id)?.phase).toBe("ready");
    expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(2);
    expect(tasks(w.calls).filter((t) => t === "idea.bank")).toHaveLength(3);
  });

  it("asks for the rewritten lesson again when the key points changed after its bank failed", async () => {
    let bad = false;
    const w = await world({
      reply: (r) => (r.task === "idea.bank" && bad ? bankReply({ questions: [question(9, 0)] }) : undefined),
    });
    const id = await w.idea("A");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    bad = true;
    await w.lessons.regenerate(w.sid, id);
    expect(w.lessons.lessonState(id)?.phase).toBe("failed");
    const [first] = (await w.view(id)).keyPoints;
    await w.space.outline.remove(first!.id);
    bad = false;
    w.port.time.now += RETRY_FIRST_MS;
    await w.lessons.regenerate(w.sid, id);
    expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(3);
    // The lesson written the third time is for the two key points that are left.
    const idea = await w.view(id);
    expect(idea.keyPoints).toHaveLength(2);
  });

  it(
    "a first lesson whose bank fails is kept, its bank written by the top-up or later by upkeep, and never asked " +
      "for twice",
    async () => {
      const w = await world({
        reply: (r) => (r.task === "idea.bank" ? bankReply({ questions: [question(9, 0)] }) : undefined),
      });
      const id = await w.idea("A");
      await w.lessons.ensure(w.sid, id);
      expect(w.lessons.lessonState(id)).toMatchObject({ phase: "ready", error: null });
      expect(tasks(w.calls).filter((t) => t === LESSON_TASK)).toHaveLength(1);
      expect(tasks(w.calls).filter((t) => t === "idea.bank")).toHaveLength(1);
      // The top-up wrote what a first practice needs: a question on each key point's first target.
      for (const k of (await w.view(id)).keyPoints)
        expect(
          k.bank.filter((q) => q.asks !== "transfer" && q.keyPoints.length === 1 && !q.card).length,
        ).toBeGreaterThanOrEqual(1);
    },
  );

  it(
    "leaves background work that failed alone until a pause that doubles has passed, but never makes the learner " +
      "wait",
    async () => {
      const w = await world({ reply: (r) => (r.task === "idea.lesson" ? "nonsense" : undefined) });
      const id = await w.idea("A");
      await w.lessons.prepare(w.sid);
      expect(w.lessons.lessonState(id)?.phase).toBe("failed");
      const lessonCalls = () => tasks(w.calls).filter((t) => t === LESSON_TASK).length;
      expect(lessonCalls()).toBe(1);
      await w.lessons.prepare(w.sid);
      await w.lessons.settle(w.sid);
      expect(lessonCalls()).toBe(1);
      w.port.time.now += 31_000;
      await w.lessons.prepare(w.sid);
      expect(lessonCalls()).toBe(2);
      // The second pause is twice as long.
      w.port.time.now += 31_000;
      await w.lessons.prepare(w.sid);
      expect(lessonCalls()).toBe(2);
      w.port.time.now += 31_000;
      await w.lessons.prepare(w.sid);
      expect(lessonCalls()).toBe(3);
      // Retry from the learner is never held back.
      await w.lessons.ensure(w.sid, id);
      expect(lessonCalls()).toBe(4);
    },
  );

  it("does not ask again at once for a check that could not be made", async () => {
    let broken = true;
    const w = await world({ reply: (r) => (r.task === CHECK_TASK && broken ? new Error("FAILED: down") : undefined) });
    const id = await w.idea("A fact", "fact");
    await w.lessons.ensure(w.sid, id);
    await w.lessons.idle();
    const checks = () => tasks(w.calls).filter((t) => t === CHECK_TASK).length;
    expect(checks()).toBe(1);
    await w.lessons.maintain(w.sid, id);
    await w.lessons.idle();
    expect(checks()).toBe(1);
    broken = false;
    w.port.time.now += 31_000;
    // Upkeep is over without its check, which goes on by itself.
    await w.lessons.maintain(w.sid, id);
    await w.lessons.idle();
    expect(checks()).toBe(2);
    expect((await w.view(id)).lesson?.checked).toMatchObject({ ok: true });
    void DAY;
  });
});
