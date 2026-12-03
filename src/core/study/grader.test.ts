import { describe, expect, it, vi } from "vitest";
import { createGrader, waitingIn } from "./grader";
import { gradingWorld, reply, REF } from "../grading/fixtures";
import { DEFAULT_RULES } from "../learning/rules";
import { fakePort } from "../testing/fake-port";
import { openRecord } from "../record/record";
import type { EventId } from "../ids";
import { NEAR } from "../models/models";
import { settle } from "../../../tests/support/settle";

type World = Awaited<ReturnType<typeof gradingWorld>>;

const grader = (w: World, rules = DEFAULT_RULES) =>
  createGrader({ record: () => w.record, models: w.models.asking, rules: () => rules });

/** A model that grades every answer it is shown Got it on both points, quoting the learner's first words. */
const generous = (w: World) =>
  w.script((_task, user) => {
    const answers = (
      JSON.parse(user) as { answers: { answer: string; learner: string; points: { point: string }[] }[] }
    ).answers;
    return JSON.stringify({
      answers: answers.map((a) => ({
        answer: a.answer,
        points: Object.fromEntries(
          a.points.map((p) => [p.point, { mark: "gotIt", quote: a.learner.split(" ").slice(0, 3).join(" ") }]),
        ),
      })),
    });
  });

/**
 * The first read of the tiers is taken and then held: what the call is set up with is fixed, and the settings may
 * change before it goes on.
 */
function holdTiers(w: World) {
  const underlying = w.port.models.tiers.bind(w.port.models);
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let reached!: () => void;
  const atTiers = new Promise<void>((r) => (reached = r));
  let first = true;
  w.port.models.tiers = async () => {
    const taken = await underlying();
    if (!first) return taken;
    first = false;
    reached();
    await held;
    return taken;
  };
  return { atTiers, release };
}

const gradesOf = async (w: World) => {
  const ev = (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
  return ev.map((e) => e.grades.filter((g) => g.by.kind === "model").length);
};

describe("answered: an answer is graded at once, alone", () => {
  it("sends that answer alone, not the others waiting, and writes its feedback", async () => {
    const w = await gradingWorld();
    w.script(() =>
      JSON.stringify({
        answers: [
          {
            answer: "A1",
            summary: "You got the main idea.",
            points: {
              P1: { mark: "partly", quote: "word", missing: "No other key moves.", tip: "Look at the ring again." },
              P2: { mark: "gotIt", quote: "word" },
            },
          },
        ],
      }),
    );
    const g = grader(w);
    await w.answer("word one", w.question, 1);
    const second = await w.answer("word two", w.question, 2);
    await g.answered(w.space, second);
    expect(w.port.models.requests).toHaveLength(1);
    expect(
      JSON.parse(w.port.models.requests[0]!.messages[0]!.content).answers.map((a: { learner: string }) => a.learner),
    ).toEqual(["word two"]);
    expect(await gradesOf(w)).toEqual([0, 1]);
    const written = (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence[1]!.grades.find(
      (x) => x.by.kind === "model",
    )!;
    expect(written.summary).toBe("You got the main idea.");
    expect(written.points[w.k1]).toEqual({
      mark: "partly",
      quote: "word",
      missing: "No other key moves.",
      tip: "Look at the ring again.",
    });
  });
  it("is not held back by the batch size", async () => {
    const w = await gradingWorld();
    generous(w);
    const a = await w.answer("word word one", w.question, 1);
    await grader(w).answered(w.space, a);
    expect(await gradesOf(w)).toEqual([1]);
  });
  it(
    "leaves the answer waiting when the model fails, and " + "the next flush grades it with the others in a batch",
    async () => {
      const w = await gradingWorld();
      w.script(() => "garbage");
      const g = grader(w);
      const a = await w.answer("word word one", w.question, 1);
      await g.answered(w.space, a);
      expect(await gradesOf(w)).toEqual([0]);
      expect(g.state().failed).toMatchObject({ code: "INVALID" });
      const b = await w.answer("word word two", w.question, 2);
      generous(w);
      await g.flush(w.space);
      expect(await gradesOf(w)).toEqual([1, 1]);
      expect(b).toBeTruthy();
      expect(JSON.parse(w.port.models.requests.at(-1)!.messages[0]!.content).answers).toHaveLength(2);
    },
  );
  it("with no model chosen writes nothing and says why", async () => {
    const w = await gradingWorld();
    await w.port.models.setTier("standard", null);
    const g = grader(w);
    const a = await w.answer("word word one", w.question, 1);
    await g.answered(w.space, a);
    expect(w.port.models.requests).toHaveLength(0);
    expect(await gradesOf(w)).toEqual([0]);
    expect(g.state().failed).toMatchObject({ code: "NO_MODEL" });
  });
  it("grades only an answer that is waiting: one already graded is not asked again", async () => {
    const w = await gradingWorld();
    generous(w);
    const g = grader(w);
    const a = await w.answer("word word one", w.question, 1);
    await g.answered(w.space, a);
    await g.answered(w.space, a);
    expect(w.port.models.requests).toHaveLength(1);
  });
});

describe("the flush triggers (a sitting's close, leaving an idea, app start)", () => {
  it(
    "grades the learner's answers with Prepare ahead off: a flush (a sitting's close, leaving an idea) and an " +
      "answer at once alike",
    async () => {
      const w = await gradingWorld();
      generous(w);
      const g = grader(w);
      await w.models.work.setSettings({ callsAtOnce: 4, prepareAhead: false });
      await w.answer("word word one", w.question, 1);
      await g.flush(w.space);
      expect(await gradesOf(w)).toEqual([1]);
      const second = await w.answer("word word two", w.question, 2);
      await g.answered(w.space, second);
      expect(await gradesOf(w)).toEqual([1, 1]);
      expect(w.port.models.requests).toHaveLength(2);
      // Every grading call was asked for.
      expect(
        w.models.work.activity
          .view()
          .recent.filter((c) => c.task === "answer.grade")
          .map((c) => c.demand === "asked"),
      ).toEqual([true, true]);
    },
  );
  it("a flush grades what is waiting, short of a full batch", async () => {
    const w = await gradingWorld();
    generous(w);
    const g = grader(w);
    await w.answer("word word one", w.question, 1);
    await w.answer("word word two", w.question, 2);
    await g.flush(w.space);
    expect(w.port.models.requests).toHaveLength(1);
    expect(await gradesOf(w)).toEqual([1, 1]);
  });
  it("a flush of every Space (app start) finds answers left over from an earlier run", async () => {
    const w = await gradingWorld();
    generous(w);
    await w.answer("word word one", w.question, 1);
    await grader(w).flush();
    expect(await gradesOf(w)).toEqual([1]);
  });
  it("splits what is waiting into batches of three", async () => {
    const w = await gradingWorld();
    generous(w);
    for (const n of [1, 2, 3, 4, 5]) await w.answer(`word word ${n}`, w.question, n);
    await grader(w).flush(w.space);
    expect(w.port.models.requests.map((r) => JSON.parse(r.messages[0]!.content).answers.length)).toEqual([3, 2]);
  });
  it("grades nothing twice", async () => {
    const w = await gradingWorld();
    generous(w);
    const g = grader(w);
    await w.answer("word word one", w.question, 1);
    await Promise.all([g.flush(w.space), g.flush(w.space), g.flush()]);
    expect(w.port.models.requests).toHaveLength(1);
  });
});

/**
 * Holds the model's reply to the first call that shows it `words` until `release`; `reached` resolves when that call is
 * made.
 */
function holdCallsWith(w: World, words: string) {
  const underlying = w.port.models.complete.bind(w.port.models);
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let reach!: () => void;
  const reached = new Promise<void>((r) => (reach = r));
  let holding = false;
  w.port.models.complete = (...args) => {
    const reply = underlying(...args);
    if (holding || !args[0].messages[0]!.content.includes(words)) return reply;
    holding = true;
    reach();
    return { stop: reply.stop, result: held.then(() => reply.result) };
  };
  return { reached, release };
}

const learnersAsked = (w: World): string[] =>
  w.port.models.requests.flatMap((r) =>
    (JSON.parse(r.messages[0]!.content) as { answers: { learner: string }[] }).answers.map((a) => a.learner),
  );

describe("an answer and a flush at the same time", () => {
  it("a new answer is graded at once, not after a background flush still with the model", async () => {
    const w = await gradingWorld();
    generous(w);
    const g = grader(w);
    await w.answer("old old answer", w.question, 1);
    const hold = holdCallsWith(w, "old old answer");
    const flush = g.flush();
    await hold.reached;
    const attempt = await w.answer("new new answer", w.question, 2);
    const answered = g.answered(w.space, attempt);
    try {
      await vi.waitFor(() => expect(learnersAsked(w)).toContain("new new answer"));
      await answered;
      expect(await gradesOf(w)).toEqual([0, 1]);
    } finally {
      hold.release();
      await Promise.all([flush, answered]);
    }
    expect(await gradesOf(w)).toEqual([1, 1]);
  });

  it("an answer a flush is grading is not asked about again: answered waits for that grade", async () => {
    const w = await gradingWorld();
    generous(w);
    const g = grader(w);
    const attempt = await w.answer("old old answer", w.question, 1);
    const hold = holdCallsWith(w, "old old answer");
    const flush = g.flush();
    await hold.reached;
    const answered = g.answered(w.space, attempt).then(() => gradesOf(w));
    hold.release();
    expect(await answered).toEqual([1]);
    await flush;
    expect(learnersAsked(w)).toEqual(["old old answer"]);
  });

  it(
    "Prepare ahead turned off while a flush's batch is with the model: the batch finishes and is written, and the " +
      "answer waiting on it is not graded again",
    async () => {
      const w = await gradingWorld();
      generous(w);
      const g = grader(w);
      const attempt = await w.answer("old old answer", w.question, 1);
      const hold = holdCallsWith(w, "old old answer");
      const flush = g.flush();
      await hold.reached;
      const answered = g.answered(w.space, attempt);
      await w.models.work.setSettings({ callsAtOnce: 2, prepareAhead: false });
      hold.release();
      await Promise.all([flush, answered]);
      expect(learnersAsked(w)).toEqual(["old old answer"]);
      expect(await gradesOf(w)).toEqual([1]);
    },
  );

  it("a flush leaves alone the answer being graded at once", async () => {
    const w = await gradingWorld();
    generous(w);
    const g = grader(w);
    const attempt = await w.answer("new new answer", w.question, 1);
    const hold = holdCallsWith(w, "new new answer");
    const answered = g.answered(w.space, attempt);
    await hold.reached;
    const flush = g.flush(w.space);
    await flush;
    hold.release();
    await answered;
    expect(learnersAsked(w)).toEqual(["new new answer"]);
    expect(await gradesOf(w)).toEqual([1]);
  });
});

describe("the criteria an answer is graded against", () => {
  it("are those of the lesson its question was written with, after the lesson is written again", async () => {
    const w = await gradingWorld();
    const teaching = (must: string, prompt: string) => ({
      lesson: { opener: { kind: "hook" as const, text: "Hi" }, cards: [{ text: "Card", keyPoints: [w.k1] }], by: REF },
      criteria: [
        {
          keyPoint: w.k1,
          mustHaves: [must],
          wrongs: [],
          targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
        },
      ],
      checklist: [],
      questions: [
        {
          questions: [
            {
              form: "typed" as const,
              keyPoints: [w.k1],
              asks: "recall" as const,
              prompt,
              reference: "ref",
              taughtBy: { sentence: "t", card: 0 },
            },
          ],
          by: REF,
        },
      ],
    });
    await w.handle.teaching.setTeaching(w.idea, teaching("OLD criterion", "old question?"));
    const oldQuestion = (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank.find(
      (q) => q.prompt === "old question?",
    )!;
    await w.handle.teaching.setTeaching(w.idea, teaching("NEW criterion", "new question?"));
    await w.handle.evidence.recordAttempt({
      idea: w.idea,
      keyPoints: [w.k1],
      question: oldQuestion.id,
      prompt: "old question?",
      form: "typed",
      answer: { text: "word word one" },
      counts: "cold",
      via: "free",
      grades: [],
    });
    generous(w);
    await grader(w).flush(w.space);
    const sent = JSON.parse(w.port.models.requests[0]!.messages[0]!.content).answers[0].points[0].mustHaves;
    // The two must-haves the fixture wrote by hand name no lesson, so they belong to every lesson.
    expect(sent).toEqual(["keys between the new node and its predecessor", "no other key moves", "OLD criterion"]);
  });

  it("are its target's must-haves alone for a question written for a target", async () => {
    const w = await gradingWorld();
    await w.handle.teaching.setTeaching(w.idea, {
      lesson: { opener: { kind: "hook", text: "Hi" }, cards: [{ text: "Card", keyPoints: [w.k1] }], by: REF },
      criteria: [
        {
          keyPoint: w.k1,
          mustHaves: ["first part", "second part"],
          wrongs: [],
          targets: [
            { kind: "term", claim: "c", shows: [0], taughtBy: { sentence: "t" } },
            { kind: "mechanism", claim: "d", shows: [1], taughtBy: { sentence: "t" } },
          ],
        },
      ],
      checklist: [],
      questions: [
        {
          questions: [
            {
              form: "typed",
              keyPoints: [w.k1],
              asks: "explain",
              target: 1,
              prompt: "why?",
              reference: "ref",
              taughtBy: { sentence: "t", card: 0 },
            },
          ],
          by: REF,
        },
      ],
    });
    const asked = (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank.find((q) => q.prompt === "why?")!;
    await w.answer("word word one", asked.id, 1);
    generous(w);
    await grader(w).flush(w.space);
    const sent = JSON.parse(w.port.models.requests[0]!.messages[0]!.content).answers[0].points[0].mustHaves;
    expect(sent).toEqual(["second part"]);
  });
});

describe("a very long answer", () => {
  it("is cut to the rules' length before it goes to the model", async () => {
    const w = await gradingWorld();
    generous(w);
    await w.answer("word ".repeat(5000), w.question, 1);
    await grader(w, { ...DEFAULT_RULES, answerMaxChars: 100 }).flush(w.space);
    const sent = JSON.parse(w.port.models.requests[0]!.messages[0]!.content).answers[0].learner as string;
    expect(sent).toHaveLength(100);
  });
});

describe("whose answers", () => {
  it("only this device's: another device's answers are left for it to grade", async () => {
    const w = await gradingWorld();
    generous(w);
    await w.answer("word word mine", w.question, 1);
    // A second device on the same synced record, with its own device folder.
    const other = fakePort({}, { record: w.port.record, machine: "machine-2", seed: 9 });
    const theirs = await openRecord(other);
    const handle = theirs.space(w.space);
    const q = (await handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank[0]!;
    other.time.now = 2;
    await handle.evidence.recordAttempt({
      idea: w.idea,
      keyPoints: [w.k1],
      question: q.id,
      prompt: "p",
      form: "typed",
      answer: { text: "word word theirs" },
      counts: "cold",
      via: "free",
      grades: [],
    });
    const state = await w.handle.state();
    expect(waitingIn(state, w.record.device).map((x) => x.ask.answer)).toEqual(["word word mine"]);
    await grader(w).flush();
    expect(
      JSON.parse(w.port.models.requests[0]!.messages[0]!.content).answers.map((a: { learner: string }) => a.learner),
    ).toEqual(["word word mine"]);
  });
  it("skips taps, blank answers and cancelled answers", async () => {
    const w = await gradingWorld();
    await w.answer("   ", w.question, 1);
    const bad = await w.answer("word word bad", w.question, 2);
    await w.handle.evidence.report({ what: "error", idea: w.idea, question: w.question, attempt: bad });
    await w.handle.evidence.recordAttempt({
      idea: w.idea,
      keyPoints: [w.k1],
      question: w.question,
      prompt: "p",
      form: "tap",
      answer: { options: [] },
      counts: "cold",
      via: "free",
      grades: [],
    });
    expect(waitingIn(await w.handle.state(), w.record.device)).toEqual([]);
  });
});

describe("what is written", () => {
  it("a grade event with the model's ref, one per answer, with the points as the model said them", async () => {
    const w = await gradingWorld();
    generous(w);
    const a = await w.answer("word word one", w.question, 1);
    await grader(w).flush(w.space);
    const e = (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence.find((x) => x.id === a)!;
    const model = e.grades.find((g) => g.by.kind === "model")!;
    expect(model.by).toEqual({ kind: "model", ...REF });
    expect(model.points).toEqual({
      [w.k1]: { mark: "gotIt", quote: "word word one" },
      [w.k2]: { mark: "gotIt", quote: "word word one" },
    });
  });
  it("a reply without a quote is still written", async () => {
    const w = await gradingWorld();
    w.script(() => reply({ P1: { mark: "gotIt" }, P2: { mark: "mostly" } }));
    await w.answer("word word one", w.question, 1);
    await grader(w).flush(w.space);
    expect(await gradesOf(w)).toEqual([1]);
    const g = (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence[0]!.grades.find(
      (x) => x.by.kind === "model",
    )!;
    expect(g.points[w.k1]).toEqual({ mark: "gotIt" });
  });
  it("replay reads a Got it with no quote as Partly, and one whose quote is not in the answer as Partly", async () => {
    const w = await gradingWorld();
    w.script(() => reply({ P1: { mark: "gotIt" }, P2: { mark: "gotIt", quote: "words nobody ever wrote down" } }));
    await w.answer("word word one", w.question, 1);
    await grader(w).flush(w.space);
    const e = (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence[0]!;
    expect(e.outcome).toMatchObject({ mark: "partly" });
    const second = (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[1]!.evidence[0]!;
    expect(second.outcome).toMatchObject({ mark: "partly" });
  });
  it(
    "two answers to a question whose quotes do not hold retire it as flagged, whoever wrote the grades, once the " +
      "record is read",
    async () => {
      const w = await gradingWorld();
      w.script(() => reply({ P1: { mark: "gotIt", quote: "invented" }, P2: { mark: "gotIt", quote: "invented" } }));
      await w.answer("word word one", w.question, 1);
      const g = grader(w, { ...DEFAULT_RULES, gradeBatch: 1 });
      await g.flush(w.space);
      expect((await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank.map((q) => q.id)).toEqual([w.question]);
      await w.answer("word word two", w.question, 2);
      await g.flush(w.space);
      expect((await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank).toEqual([]);
    },
  );
  it("quotes that hold retire nothing", async () => {
    const w = await gradingWorld();
    generous(w);
    for (const n of [1, 2, 3]) await w.answer(`word word ${n}`, w.question, n);
    await grader(w).flush(w.space);
    expect((await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank).toHaveLength(1);
  });
});

describe("an answer the model cannot grade", () => {
  /**
   * Refuses every reply for a batch that holds the answer "poison", as a model that mangles that answer's labels would.
   */
  const poisoned = (w: World) =>
    w.script((_t, user) => {
      const answers = (
        JSON.parse(user) as { answers: { answer: string; learner: string; points: { point: string }[] }[] }
      ).answers;
      if (answers.some((a) => a.learner.includes("poison"))) return "garbage";
      return JSON.stringify({
        answers: answers.map((a) => ({
          answer: a.answer,
          points: Object.fromEntries(a.points.map((p) => [p.point, { mark: "partly", error: "x" }])),
        })),
      });
    });

  it("is tried alone, and the answers beside it are still graded", async () => {
    const w = await gradingWorld();
    poisoned(w);
    await w.answer("poison one", w.question, 1);
    for (const n of [2, 3, 4]) await w.answer(`word word ${n}`, w.question, n);
    const g = grader(w);
    await g.flush(w.space);
    expect(await gradesOf(w)).toEqual([0, 1, 1, 1]);
    expect(g.state().failed).toMatchObject({ code: "INVALID" });
  });
  it(
    "is asked about again by the next flush, in the same " + "run: nothing is set aside for longer than one flush",
    async () => {
      const w = await gradingWorld();
      let mangled = true;
      w.script((_t, user) => (mangled ? "garbage" : generousReply(user)));
      await w.answer("poison one", w.question, 1);
      const g = grader(w);
      await g.flush(w.space);
      expect(await gradesOf(w)).toEqual([0]);
      mangled = false;
      await g.flush(w.space);
      expect(await gradesOf(w)).toEqual([1]);
      expect(g.state().failed).toBeNull();
    },
  );
  it("a flush asks about it once, however many answers wait beside it", async () => {
    const w = await gradingWorld();
    poisoned(w);
    await w.answer("poison one", w.question, 1);
    for (const n of [2, 3, 4]) await w.answer(`word word ${n}`, w.question, n);
    await grader(w).flush(w.space);
    // The batch it spoils, then it alone: two calls with it in, not one per answer beside it.
    const poisonCalls = w.port.models.requests.filter((r) => JSON.stringify(r).includes("poison")).length;
    expect(poisonCalls).toBe(2);
  });
  it("one that failed when graded at once is not set aside: the next flush tries it", async () => {
    const w = await gradingWorld();
    poisoned(w);
    const g = grader(w);
    const bad = await w.answer("poison one", w.question, 1);
    await g.answered(w.space, bad);
    const calls = w.port.models.requests.length;
    await g.flush(w.space);
    expect(w.port.models.requests.length - calls).toBe(1);
  });
  it("does not stop the flush of the other Spaces", async () => {
    const w = await gradingWorld();
    poisoned(w);
    const other = await w.record.createSpace({ title: "Other" });
    const h = w.record.space(other);
    const area = await h.outline.addArea({ title: "A" });
    const idea = await h.outline.addIdea(area, { title: "I", kind: "fact" });
    const k = await h.outline.addKeyPoint(idea, "P");
    await h.outline.addMustHave(k, "m");
    const q = await h.teaching.addQuestion(
      { form: "typed", keyPoints: [k], asks: "recall", prompt: "?", reference: "r", taughtBy: { sentence: "t" } },
      REF,
    );
    await w.answer("poison one", w.question, 1);
    await h.evidence.recordAttempt({
      idea,
      keyPoints: [k],
      question: q,
      prompt: "?",
      form: "typed",
      answer: { text: "fine words here" },
      counts: "cold",
      via: "free",
      grades: [],
    });
    await grader(w).flush();
    const evidence = (await h.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
    expect(evidence[0]!.grades.some((x) => x.by.kind === "model")).toBe(true);
  });
});

describe("a failure that is not about one answer", () => {
  it("sends no more calls from answered until a flush, which tries again", async () => {
    const w = await gradingWorld();
    w.script(() => new Error("SIGNED_OUT: sign in"));
    const g = grader(w);
    const ids: EventId[] = [];
    for (const n of [1, 2, 3, 4]) ids.push(await w.answer(`word word ${n}`, w.question, n));
    await g.answered(w.space, ids[0]!);
    await g.answered(w.space, ids[3]!);
    expect(w.port.models.requests).toHaveLength(1);
    expect(g.state().failed).toMatchObject({ code: "SIGNED_OUT" });
    generous(w);
    await g.flush(w.space);
    expect(await gradesOf(w)).toEqual([1, 1, 1, 1]);
    expect(g.state().failed).toBeNull();
  });
});

describe("the model recorded", () => {
  it(
    "is the one that answered, even if the learner moved the " +
      "task to another model while the call was being set up",
    async () => {
      const w = await gradingWorld();
      generous(w);
      await w.answer("word word one", w.question, 1);
      // The settings change just after the first read of the tiers: whatever reads them again afterwards sees the new
      // model.
      const underlying = w.port.models.tiers.bind(w.port.models);
      let first = true;
      w.port.models.tiers = async () => {
        const taken = await underlying();
        if (first) {
          first = false;
          await w.port.models.setTier("standard", { provider: "claude", model: "opus" });
        }
        return taken;
      };
      const g = createGrader({ record: () => w.record, models: w.models.asking, rules: () => DEFAULT_RULES });
      await g.flush(w.space);
      const grade = (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence[0]!.grades.find(
        (x) => x.by.kind === "model",
      )!;
      const asked = w.port.models.requests.at(-1)!.model;
      expect(grade.by).toMatchObject({ kind: "model", model: asked.model });
    },
  );
});

describe("a failure to save", () => {
  it("is reported as a save failure, not a grading one, and what was written stays", async () => {
    const w = await gradingWorld();
    generous(w);
    const a = await w.answer("word word one", w.question, 1);
    await w.answer("word word two", w.question, 2);
    const real = w.record.space(w.space);
    let writes = 0;
    const record = {
      ...w.record,
      device: w.record.device,
      space: () => ({
        ...real,
        state: () => real.state(),
        evidence: {
          ...real.evidence,
          addGrade: async (...args: Parameters<typeof real.evidence.addGrade>) => {
            if (++writes === 2) throw new Error("disk full");
            return real.evidence.addGrade(...args);
          },
        },
      }),
    } as unknown as typeof w.record;
    const g = createGrader({ record: () => record, models: w.models.asking, rules: () => DEFAULT_RULES });
    await g.flush(w.space);
    expect(g.state().failed).toMatchObject({ code: "RECORD" });
    expect(await gradesOf(w)).toEqual([1, 0]);
    void a;
  });
});

describe("a failure", () => {
  it("a refused reply writes nothing and leaves the answer waiting; the next run retries it", async () => {
    const w = await gradingWorld();
    let bad = true;
    w.script((_t, user) => (bad ? "garbage" : generousReply(user)));
    const g = grader(w);
    await w.answer("word word one", w.question, 1);
    await g.flush(w.space);
    expect(await gradesOf(w)).toEqual([0]);
    expect(g.state()).toMatchObject({ grading: false, failed: { code: "INVALID" } });
    expect(waitingIn(await w.handle.state(), w.record.device)).toHaveLength(1);
    bad = false;
    await g.flush(w.space);
    expect(await gradesOf(w)).toEqual([1]);
    expect(g.state().failed).toBeNull();
  });
  it("no model chosen fails the same way, without calling anything", async () => {
    const w = await gradingWorld();
    await w.answer("word word one", w.question, 1);
    await w.port.models.setTier("standard", null);
    const g = grader(w);
    await g.flush(w.space);
    expect(w.port.models.requests).toHaveLength(0);
    expect(g.state().failed).toMatchObject({ code: "NO_MODEL" });
  });
  it("a failed call ends the flush: later batches are not tried", async () => {
    const w = await gradingWorld();
    w.script(() => new Error("SIGNED_OUT: down"));
    for (const n of [1, 2, 3, 4]) await w.answer(`word word ${n}`, w.question, n);
    await grader(w).flush(w.space);
    expect(w.port.models.requests).toHaveLength(1);
  });
  it("tells subscribers while it grades", async () => {
    const w = await gradingWorld();
    generous(w);
    const g = grader(w);
    const seen: boolean[] = [];
    g.subscribe(() => seen.push(g.state().grading));
    await w.answer("word word one", w.question, 1);
    await g.flush(w.space);
    expect(seen).toEqual([true, false]);
  });
  it("tells subscribers a batch is over only once its grades are in the record", async () => {
    const w = await gradingWorld();
    generous(w);
    const g = grader(w);
    const a = await w.answer("word word one", w.question, 1);
    const seen: (number[] | "grading")[] = [];
    const reads: Promise<void>[] = [];
    g.subscribe(() => {
      if (g.state().grading) seen.push("grading");
      else reads.push(gradesOf(w).then((n) => void seen.push(n)));
    });
    await g.answered(w.space, a);
    await Promise.all(reads);
    expect(seen).toEqual(["grading", [1]]);
  });
  it("stop ends the call; the answer stays waiting", async () => {
    const w = await gradingWorld();
    generous(w);
    const hold = holdTiers(w);
    const g = grader(w);
    await w.answer("word word one", w.question, 1);
    const done = g.flush(w.space);
    await hold.atTiers;
    g.stop();
    hold.release();
    await done;
    expect(w.port.models.requests).toHaveLength(0);
    expect(await gradesOf(w)).toEqual([0]);
  });
});

function generousReply(user: string): string {
  const answers = (JSON.parse(user) as { answers: { answer: string; points: { point: string }[] }[] }).answers;
  return JSON.stringify({
    answers: answers.map((a) => ({
      answer: a.answer,
      points: Object.fromEntries(a.points.map((p) => [p.point, { mark: "partly", error: "x" }])),
    })),
  });
}

describe("a reason given with a pick", () => {
  /**
   * A choice that asks for a reason, answered with its right option (or, `wrong`, the other) and a line of why; the
   * pick checked by code.
   */
  async function reasoned(w: World, why: string, wrong = false) {
    const q = await w.handle.teaching.addQuestion(
      {
        form: "tap",
        shape: "choose",
        keyPoints: [w.k1],
        asks: "predict",
        prompt: "Which keys move?",
        reason: "Only the keys next to the new node move.",
        options: [{ text: "Only nearby keys" }, { text: "Every key" }],
        key: [0],
        taughtBy: { sentence: "Taught." },
      },
      REF,
    );
    const options = (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank.find((b) => b.id === q)!;
    if (options.form !== "tap") throw new Error();
    return w.handle.evidence.recordAttempt({
      idea: w.idea,
      keyPoints: [w.k1],
      question: q,
      prompt: "Which keys move?",
      form: "tap",
      answer: { options: [options.options[wrong ? 1 : 0]!.id], reason: why },
      counts: "cold",
      via: "free",
      grades: [{ by: { kind: "code" }, points: { [w.k1]: { mark: wrong ? "notYet" : "gotIt" } } }],
    });
  }
  const outcomeOf = async (w: World, attempt: EventId) =>
    (await w.handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence.find((e) => e.id === attempt)!.outcome;

  it(
    "is read by the model with the option picked and the reference reason; until it is read the pick is pending, " +
      "timing the point but confirming nothing",
    async () => {
      const w = await gradingWorld();
      const attempt = await reasoned(w, "because only keys next to it change owner");
      const [waiting] = waitingIn(await w.handle.state(), w.record.device);
      expect(waiting!.ask).toMatchObject({
        picked: "Only nearby keys",
        reference: "Only the keys next to the new node move.",
        answer: "because only keys next to it change owner",
      });
      expect(await outcomeOf(w, attempt)).toMatchObject({
        mark: "gotIt",
        timing: "gotIt",
        confirmed: false,
        pending: true,
      });
    },
  );

  it(
    "can only be lowered by the reason: a right pick " + "with a poor reason is Partly, a good one stays Got it",
    async () => {
      const w = await gradingWorld();
      const poor = await reasoned(w, "it just seemed right");
      const good = await reasoned(w, "only keys next to the new node change owner");
      w.script((_task, user) => {
        const answers = (JSON.parse(user) as { answers: { answer: string; learner: string }[] }).answers;
        return JSON.stringify({
          answers: answers.map((x) => ({
            answer: x.answer,
            points: {
              P1: x.learner.startsWith("only")
                ? { mark: "gotIt", quote: "only keys next to the new node" }
                : { mark: "notYet", missing: "No reason given.", tip: "Say why." },
            },
          })),
        });
      });
      await grader(w).flush(w.space);
      expect(await outcomeOf(w, poor)).toMatchObject({ mark: "notYet", confirmed: true, pending: false });
      expect((await outcomeOf(w, good))?.mark).toBe("gotIt");
    },
  );

  it("cannot raise a wrong pick: a good reason given with it is still Not yet", async () => {
    const w = await gradingWorld();
    const attempt = await reasoned(w, "only keys next to the new node change owner", true);
    w.script((_task, user) => {
      const answers = (JSON.parse(user) as { answers: { answer: string }[] }).answers;
      return JSON.stringify({
        answers: answers.map((x) => ({
          answer: x.answer,
          points: { P1: { mark: "gotIt", quote: "only keys next to the new node" } },
        })),
      });
    });
    await grader(w).flush(w.space);
    expect(await outcomeOf(w, attempt)).toMatchObject({ mark: "notYet" });
  });
});

it("a flush's grading is asked for, and holds back no other Space's work", async () => {
  const w = await gradingWorld();
  generous(w);
  await w.answer("old old answer", w.question, 1);
  await w.port.models.setTier("deep", { provider: "codex", model: "gpt" });
  const base = w.port.models.complete.bind(w.port.models);
  let open!: () => void;
  let began!: () => void;
  const held = new Promise<void>((r) => {
    open = r;
  });
  const reached = new Promise<void>((r) => {
    began = r;
  });
  w.port.models.complete = (...args) => {
    const reply = base(...args);
    if (!args[0].messages[0]!.content.includes("old old answer")) return reply;
    began();
    return { result: held.then(() => reply.result), stop: reply.stop };
  };
  const flush = createGrader({
    record: () => w.record,
    models: w.models.asking,
    rules: () => DEFAULT_RULES,
    shown: () => null,
  }).flush();
  await reached;
  const aside = w.models.diagnostics.askTier("deep", "test", [{ role: "user", content: "aside" }], {
    work: { demand: () => "ahead", distance: () => NEAR.elsewhere },
  });
  try {
    await settle();
    const view = w.models.work.activity.view();
    expect(view.running.find((c) => c.task === "answer.grade")?.demand).toBe("asked");
    expect(view.queued).toEqual([]);
    expect(w.port.models.requests.some((r) => r.model.provider === "codex")).toBe(true);
  } finally {
    open();
    await Promise.allSettled([flush, aside.result]);
  }
});
