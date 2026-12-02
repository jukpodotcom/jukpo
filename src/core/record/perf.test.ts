/**
 * How long a large Space takes to open, so that the choice not to keep a
 * snapshot is a measurement and not a guess. The Space is the design's heavy
 * case: a 100-idea Space drafted (about 1,500 events), its questions (about
 * 3,000 events, 1.5 MB), and a learner's year of answers (30,000 attempts,
 * 15 MB, in monthly files under 2 MB), written by two devices.
 *
 * What it asserts always is correctness (the results and counts). The time
 * ceilings, which fail if replay gets an order of magnitude slower, depend on
 * the machine's load and so run only when JUKPO_PERF=1 is set, which also
 * prints the numbers.
 */
import { describe, expect, it } from "vitest";
import { learningOf } from "../learning";
import { DEFAULT_RULES } from "../learning/rules";
import { FakeRecordFiles, fakePort } from "../testing/fake-port";
import { openRecord } from "./record";
import { parseLine } from "./events";
import { replay } from "./replay";
import { tid } from "../testing/testkit";
import { monthOf } from "./calendar";

const S = tid("s", 1);
const DEVICES = [tid("d", "a"), tid("d", "b")];
const START = Date.UTC(2026, 0, 1);
const HOUR = 3_600_000;

interface Made {
  lines: Map<string, string[]>;
  count: number;
  bytes: number;
}

/** A position that sorts in order for up to 676 places. */
const at2 = (n: number) => `${String.fromCharCode(97 + Math.floor(n / 26))}${String.fromCharCode(97 + (n % 26))}`;

/** `areas` areas of `perArea` ideas each (no size limit: a Space is as large as its subject). */
function synthesize(spaceId: typeof S, attempts: number, perArea = 10, areas = 10): Made {
  const lines = new Map<string, string[]>();
  let n = 0;
  let bytes = 0;
  let clock = START;
  const emit = (dev: number, body: Record<string, unknown>, structural: boolean) => {
    clock += 30_000;
    const at = clock;
    const line = JSON.stringify({
      id: tid("e", ++n),
      v: 1,
      h: [at, 0],
      dev: DEVICES[dev % 2],
      at,
      tz: -240,
      ...(structural ? { map: true } : {}),
      ...body,
    });
    const path = `spaces/${spaceId}/log/${DEVICES[dev % 2]}/${monthOf(at)}.jsonl`;
    (lines.get(path) ?? lines.set(path, []).get(path)!).push(line);
    bytes += line.length + 1;
  };
  const prose =
    "Some things are up to us and some are not, and the whole of the Stoic discipline is to tell the two apart " +
    "before acting. ";
  emit(0, { kind: "space.create", space: spaceId, title: "Stoicism" }, true);
  const keyPoints: string[] = [];
  for (let a = 0; a < areas; a++) {
    emit(
      0,
      {
        kind: "area.create",
        area: tid("a", a + 1),
        space: spaceId,
        pos: at2(a),
        title: `Area ${a}`,
        afterThis: prose,
        by: "model",
      },
      true,
    );
    for (let i = 0; i < perArea; i++) {
      const idea = tid("i", a * 100 + i + 1);
      emit(
        0,
        {
          kind: "idea.create",
          idea,
          area: tid("a", a + 1),
          pos: at2(i),
          title: `Idea ${a}.${i}`,
          ideaKind: "concept",
          afterThis: prose,
          by: "model",
        },
        true,
      );
      for (let k = 0; k < 4; k++) {
        const kp = tid("k", (a * 100 + i) * 10 + k + 1);
        keyPoints.push(kp);
        emit(
          0,
          { kind: "keyPoint.create", keyPoint: kp, idea, pos: String.fromCharCode(97 + k), text: prose, by: "model" },
          true,
        );
        emit(
          0,
          {
            kind: "mustHave.create",
            mustHave: tid("m", (a * 100 + i) * 10 + k + 1),
            keyPoint: kp,
            pos: "m",
            text: prose,
          },
          true,
        );
        emit(
          0,
          {
            kind: "wrong.create",
            wrong: tid("w", (a * 100 + i) * 10 + k + 1),
            keyPoint: kp,
            pos: "m",
            text: prose,
            why: prose,
          },
          true,
        );
      }
    }
  }
  // Questions: about 3,000, a few hundred bytes of options each.
  for (let q = 0; q < 3000; q++) {
    const kp = keyPoints[q % keyPoints.length]!;
    emit(
      0,
      {
        kind: "question.add",
        question: {
          id: tid("q", q + 1),
          keyPoints: [kp],
          type: "recall",
          taughtBy: { sentence: prose },
          form: "tap",
          shape: "choose",
          prompt: prose,
          options: [1, 2, 3, 4].map((o) => ({ id: tid("o", q * 4 + o), text: prose })),
          key: [tid("o", q * 4 + 1)],
        },
        by: { provider: "openai", model: "m" },
      },
      true,
    );
  }
  // A year of answers, spread over twelve months and two devices.
  for (let a = 0; a < attempts; a++) {
    clock = START + Math.floor((a / attempts) * 330 * 24 * HOUR) + 3_600_000 * 24 * 10;
    const kp = keyPoints[(a * 7) % keyPoints.length]!;
    emit(
      a,
      {
        kind: "attempt",
        idea: tid("i", 1),
        keyPoints: [kp],
        question: tid("q", (a % 3000) + 1),
        prompt: prose,
        form: a % 2 ? "tap" : "typed",
        answer: a % 2 ? { options: [tid("o", 1)] } : { text: prose },
        counts: a % 5 ? "practice" : "cold",
        via: "sitting",
        grades:
          a % 2
            ? [{ by: { kind: "code" }, points: { [kp]: { mark: "gotIt" } } }]
            : [
                { by: { kind: "learner" }, points: { [kp]: { mark: "gotIt" } } },
                {
                  by: { kind: "model", provider: "openai", model: "m" },
                  points: { [kp]: { mark: "gotIt", quote: a % 4 ? prose.slice(10, 70) : typo(prose.slice(10, 70)) } },
                },
              ],
      },
      false,
    );
  }
  return { lines, count: n, bytes };
}

/** A quote with two typos in it: a swapped pair and a dropped letter. */
const typo = (q: string) => `${q.slice(0, 20)}${q[21]}${q[20]}${q.slice(22, 30)}${q.slice(31)}`;

/** A wall-clock ceiling: checked only when JUKPO_PERF is set, so a busy machine never fails the ordinary run. */
const withinMs = (took: number, ceiling: number) => {
  if (process.env["JUKPO_PERF"]) expect(took).toBeLessThan(ceiling);
};
const ms = (since: number) => Math.round(performance.now() - since);

describe("a Space with no size limit", () => {
  it("replays and derives the levels of 40 areas of 20 ideas inside a time budget", async () => {
    const made = synthesize(S, 10_000, 20, 40);
    const parsed = [...made.lines.values()].flat().map(parseLine);
    let t = performance.now();
    const state = replay(parsed, S);
    const replayMs = ms(t);
    expect(state.areas).toHaveLength(40);
    expect(state.areas.every((a) => a.ideas.length === 20)).toBe(true);
    t = performance.now();
    const learning = learningOf(state, DEFAULT_RULES, START + 400 * 24 * HOUR);
    const deriveMs = ms(t);
    expect(learning.ideas.size).toBe(800);
    if (process.env["JUKPO_PERF"])
      console.log(JSON.stringify({ areas40x20: { events: made.count, replayMs, deriveMs } }));
    withinMs(replayMs, 5000);
    withinMs(deriveMs, 400);
  }, 120_000);
});

describe("a large Space", () => {
  it("opens, refreshes and takes a new event fast enough that no snapshot is needed", async () => {
    const made = synthesize(S, 30_000);
    const record = new FakeRecordFiles();
    record.put("jukpo-record.json", JSON.stringify({ format: 1, id: "r_000000000001", created: 1 }));
    for (const [path, lines] of made.lines) record.put(path, `${lines.join("\n")}\n`);
    const biggest = Math.max(...[...made.lines.values()].map((l) => l.join("\n").length));

    // The pure function alone: parse every line, fold, repair.
    let t = performance.now();
    const parsed = [...made.lines.values()].flat().map(parseLine);
    const parseMs = ms(t);
    t = performance.now();
    const state = replay(parsed, S);
    const replayMs = ms(t);
    expect(state.areas).toHaveLength(10);
    // Deriving every idea's level, readiness and rank from the replayed Space.
    t = performance.now();
    const learning = learningOf(state, DEFAULT_RULES, START + 400 * 24 * HOUR);
    const deriveMs = ms(t);
    expect(learning.ideas.size).toBeGreaterThan(0);
    withinMs(deriveMs, 50);

    // Through the record, cold: list, read every file, parse, fold, repair.
    const port = fakePort({}, { record, now: START + 400 * 24 * HOUR });
    t = performance.now();
    const rec = await openRecord(port);
    const space = rec.space(S);
    await space.state();
    const coldMs = ms(t);

    t = performance.now();
    await space.state();
    const warmMs = ms(t);

    t = performance.now();
    await space.outline.set(space.id, { title: "renamed" });
    await space.state();
    const writeMs = ms(t);

    const sizes = {
      events: made.count,
      megabytes: +(made.bytes / 1e6).toFixed(1),
      biggestFileMB: +(biggest / 1e6).toFixed(2),
      files: made.lines.size,
    };
    if (process.env["JUKPO_PERF"])
      console.log(
        JSON.stringify({
          sizes,
          parseAllLinesMs: parseMs,
          foldAndRepairMs: replayMs,
          deriveMs,
          coldOpenMs: coldMs,
          warmStateMs: warmMs,
          oneWriteAndStateMs: writeMs,
        }),
      );
    withinMs(coldMs, 5000);
    withinMs(warmMs, 500);
    withinMs(writeMs, 1500);
  }, 120_000);

  it(
    "lists twenty Spaces cold, each a drafted 100-idea Space with its questions and a " + "share of the year's answers",
    async () => {
      const record = new FakeRecordFiles();
      record.put("jukpo-record.json", JSON.stringify({ format: 1, id: "r_000000000001", created: 1 }));
      let events = 0;
      let bytes = 0;
      for (let i = 0; i < 20; i++) {
        const made = synthesize(tid("s", i + 1), 1500);
        events += made.count;
        bytes += made.bytes;
        for (const [path, lines] of made.lines) record.put(path, `${lines.join("\n")}\n`);
      }
      const port = fakePort({}, { record, now: START + 400 * 24 * HOUR });
      let t = performance.now();
      const rec = await openRecord(port);
      const list = (await rec.read()).spaces;
      const coldMs = ms(t);
      t = performance.now();
      await rec.read();
      const warmMs = ms(t);
      expect(list).toHaveLength(20);
      if (process.env["JUKPO_PERF"])
        console.log(
          JSON.stringify({
            twentySpaces: { events, megabytes: +(bytes / 1e6).toFixed(1), coldListMs: coldMs, warmListMs: warmMs },
          }),
        );
      withinMs(coldMs, 10_000);
      withinMs(warmMs, 1000);
    },
    120_000,
  );
});
