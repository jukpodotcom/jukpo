/**
 * The live check for grading: three typed answers (one good, one half right, one wrong) graded as one batch with Haiku
 * through the real adapter and the real `claude` on this machine, by the core's grader. Skipped unless
 * JUKPO_LIVE=grading, because it spends a little of the learner's own plan:
 *
 *   JUKPO_LIVE=grading npx vitest run src/desktop/models/live-grading.test.ts
 *
 * It writes only in a temporary device folder and a record inside it, and prints each point's mark and quote, whether
 * the quote holds, and how long the batch took.
 */
import { randomFillSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FakeShell, FakeWindow, FakeMenu, FakeUpdates } from "../../core/testing/fake-port";
import { createGrader } from "../../core/study/grader";
import { quoted } from "../../core/learning/evidence";
import { DEFAULT_RULES } from "../../core/learning/rules";
import { createModels } from "../../core/models/models";
import { TASKS } from "../../core/tasks";
import type { Port } from "../../core/port";
import { openRecord } from "../../core/record/record";
import { createDeviceFiles, createRecordFiles } from "../files/files";
import { createModelsAdapter } from "./adapter";

const succeeded = (m: string | undefined) => m === "gotIt" || m === "mostly";

describe.skipIf(process.env["JUKPO_LIVE"] !== "grading")("live grading", () => {
  it("grades three typed answers in one batch", async () => {
    const root = await mkdtemp(join(tmpdir(), "jukpo-live-grading-"));
    const adapter = createModelsAdapter({
      device: root,
      home: homedir(),
      platform: process.platform,
      version: "live",
      env: process.env,
      limits: { check: 90_000, reply: 180_000 },
    });
    try {
      await adapter.checkProviders();
      await adapter.setTier("standard", { provider: "claude", model: "haiku" });
      const port: Port = {
        record: createRecordFiles(join(root, "record")),
        device: createDeviceFiles(join(root, "device")),
        clock: { now: () => Date.now(), utcOffset: () => 0 },
        random: { bytes: (n) => randomFillSync(new Uint8Array(n)) },
        machine: async () => "live",
        models: adapter,
        shell: new FakeShell(),
        updates: new FakeUpdates(),
        window: new FakeWindow(),
        menu: new FakeMenu(),
      };
      const models = createModels(adapter, TASKS);
      const record = await openRecord(port);
      const space = await record.createSpace({ title: "Hashing" });
      const handle = record.space(space);
      const area = await handle.outline.addArea({ title: "Rings" });
      const idea = await handle.outline.addIdea(area, { title: "Consistent hashing", kind: "concept" });
      const k1 = await handle.outline.addKeyPoint(idea, "Only nearby keys move");
      const k2 = await handle.outline.addKeyPoint(idea, "They move to the new node");
      await handle.outline.addMustHave(k1, "only the keys between the new node and the node before it");
      await handle.outline.addMustHave(k1, "no other key moves");
      await handle.outline.addMustHave(k2, "the moved keys go to the new node");
      const ref = { provider: "claude-code" as const, model: "haiku" };
      const question = await handle.teaching.addQuestion(
        {
          form: "typed",
          keyPoints: [k1, k2],
          asks: "recall",
          prompt: "On a hash ring, which keys move when a node joins, and where do they go?",
          reference: "Only the keys between the new node and the one before it, and they go to the new node.",
          taughtBy: { sentence: "Taught." },
        },
        ref,
      );
      const answers: [string, string, string][] = [
        [
          "Only the keys between the new node and the one before it move, and they go " +
            "to the new node. Nothing else is touched.",
          "gotIt",
          "gotIt",
        ],
        ["The keys near the new node move over to it, I think.", "partly", "gotIt"],
        ["Every key gets rehashed because the number of nodes changed, so all of them move.", "notYet", "notYet"],
      ];
      for (const [text] of answers)
        await handle.evidence.recordAttempt({
          idea,
          keyPoints: [k1, k2],
          question,
          prompt: "p",
          form: "typed",
          answer: { text },
          counts: "cold",
          via: "free",
          grades: [{ by: { kind: "learner" }, points: {} }],
        });

      const grader = createGrader({ record: () => record, models: models.asking, rules: () => DEFAULT_RULES });
      const started = Date.now();
      await grader.flush(space);
      const ms = Date.now() - started;
      expect(grader.state().failed).toBeNull();

      const evidence = (await handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.evidence;
      let agree = 0;
      let total = 0;
      for (const [i, e] of evidence.entries()) {
        const g = e.grades.find((x) => x.by.kind === "model")!;
        const text = "text" in e.answer ? e.answer.text : "";
        for (const [k, name, want] of [
          [k1, "P1", answers[i]![1]],
          [k2, "P2", answers[i]![2]],
        ] as const) {
          const p = g.points[k]!;
          const same = (succeeded(p.mark) && succeeded(want)) || p.mark === want;
          total++;
          if (same) agree++;
          console.log(
            `LIVE answer ${i + 1} ${name}: ${p.mark} (expected ${want}) ` +
              `${same ? "agrees" : "DIFFERS"}` +
              `${p.quote ? ` quote ${quoted(text, p.quote) ? "holds" : "FAILS"}: "${p.quote}"` : ""}` +
              `${p.error ? ` error: ${p.error}` : ""}`,
          );
        }
      }
      console.log(`LIVE graded 3 answers in one batch: ${ms} ms; agreement with the expected marks ${agree}/${total}`);
      expect(evidence.every((e) => e.grades.some((x) => x.by.kind === "model"))).toBe(true);
    } finally {
      await adapter.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  }, 240_000);
});
