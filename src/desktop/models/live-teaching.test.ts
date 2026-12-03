/**
 * The live check of teaching: one idea, its lesson and its question bank, written by the cheapest Claude model through
 * the real adapter, into a scratch record that is thrown away. Skipped unless JUKPO_LIVE=teach, because it spends a
 * little of the learner's own plan:
 *
 *   JUKPO_LIVE=teach npx vitest run src/desktop/models/live-teaching.test.ts
 *
 * It prints what was written and how many questions the filters dropped, and how long it took.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakePort } from "../../core/testing/fake-port";
import { createLessons } from "../../core/study/lessons";
import { DEFAULT_RULES } from "../../core/learning/rules";
import { createModels } from "../../core/models/models";
import { TASKS } from "../../core/tasks";
import { openRecord } from "../../core/record/record";
import { createTeaching, type Teaching } from "../../core/teaching";
import { createModelsAdapter } from "./adapter";

describe.skipIf(process.env["JUKPO_LIVE"] !== "teach")("live teaching", () => {
  it("writes a lesson and a bank for one idea", async () => {
    const device = await mkdtemp(join(tmpdir(), "jukpo-live-teach-"));
    try {
      const adapter = createModelsAdapter({
        device,
        home: homedir(),
        platform: process.platform,
        version: "live",
        env: process.env,
        limits: { check: 90_000, reply: 240_000 },
      });
      await adapter.checkProviders();
      await adapter.setTier("standard", { provider: "claude", model: "haiku" });
      const port = { ...fakePort({}, { now: Date.now() }), models: adapter };
      const models = createModels(adapter, TASKS);
      const real = createTeaching(models.asking);
      const log: string[] = [];
      const teaching: Teaching = {
        ...real,
        bank(input) {
          const t = Date.now();
          const taught = real.bank(input);
          void taught.result.then(
            (r) =>
              log.push(
                `bank ${Date.now() - t} ms: ` +
                  `${r.batches.reduce((n, b) => n + b.questions.length, 0)} kept, dropped ` +
                  `${JSON.stringify(r.dropped)}`,
              ),
            (e) => log.push(`bank failed after ${Date.now() - t} ms: ${String(e)}`),
          );
          return taught;
        },
        lesson(input, onPartial) {
          const t = Date.now();
          const taught = real.lesson(input, onPartial);
          void taught.result.then(
            (r) => log.push(`lesson ${Date.now() - t} ms: ${r.value.kind}`),
            (e) => log.push(`lesson failed after ${Date.now() - t} ms: ${String(e)}`),
          );
          return taught;
        },
      };
      const record = await openRecord(port);
      const sid = await record.createSpace({ title: "Stoicism", kind: "knowledge", areas: [{ title: "Core ideas" }] });
      const space = record.space(sid);
      await space.outline.set(sid, {
        contexts: [
          "a commute",
          "a workplace dispute",
          "a family dinner",
          "an exam",
          "a medical result",
          "online criticism",
        ],
      });
      const area = (await space.state()).areas[0]!.id as never;
      const idea = await space.outline.addIdea(area, {
        title: "The dichotomy of control",
        kind: "concept",
        afterThis: "Explain what is and is not up to you, and apply it.",
      });
      for (const text of [
        "Some things are up to us: our judgements, intentions and actions",
        "Everything else, including outcomes and other people, is not up to us",
        "Peace comes from directing effort only at what is up to us",
      ])
        await space.outline.addKeyPoint(idea, text);
      const lessons = createLessons({
        modelWork: models.work,
        teaching,
        record: () => record,
        rules: () => DEFAULT_RULES,
        now: () => Date.now(),
        changed: async () => {},
      });
      const started = Date.now();
      await lessons.ensure(sid, idea);
      const state = (await space.state()).areas[0]!.ideas[0]!;
      console.log(`LIVE teaching total ${Date.now() - started} ms; state ${JSON.stringify(lessons.lessonState(idea))}`);
      for (const l of log) console.log(`LIVE ${l}`);
      const read = await space.teaching.lesson(idea);
      console.log(`LIVE opener: ${read?.opener.text}\nLIVE card 1: ${read?.cards[0]?.text}`);
      for (const k of state.keyPoints)
        console.log(
          `LIVE ${k.text.slice(0, 40)}: ${k.bank.length} questions (` +
            `${k.bank.filter((q) => q.form === "tap").length} tap), ` +
            `${k.mustHaves.length} must-haves, ${k.wrongs.length} wrongs; types ` +
            `${[...new Set(k.bank.map((q) => q.asks))].join("/")}`,
        );
      const sample = state.keyPoints[0]!.bank.filter((q) => q.asks !== "recall").slice(0, 3);
      for (const q of sample) {
        const answer =
          q.form === "tap"
            ? ` | ${q.options.map((o) => o.text).join(" / ")}`
            : ` | ref: ${q.form === "typed" ? q.reference : ""}`;
        console.log(`LIVE sample ${q.asks} ${q.form}: ${q.prompt}${answer}`);
      }
      expect(lessons.lessonState(idea)?.phase).toBe("ready");
    } finally {
      await rm(device, { recursive: true, force: true });
    }
  }, 600_000);
});
