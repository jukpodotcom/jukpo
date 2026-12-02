/**
 * The tutor's live check: "Explain it simpler" and one "Ask anything" on
 * Claude's cheapest model, through the real adapter and the CLI installed on
 * this machine. Skipped unless JUKPO_LIVE=tutor, because it spends a little of
 * the learner's own plan:
 *
 *   JUKPO_LIVE=tutor npx vitest run src/desktop/models/tutor.live.test.ts
 *
 * It writes only in a temporary device folder, and needs no record.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createModels } from "../../core/models/models";
import { TASKS } from "../../core/tasks";
import { createTutor, type TutorContext } from "../../core/tutor";
import { createModelsAdapter } from "./adapter";

const CONTEXT: TutorContext = {
  space: { title: "Hashing", kind: "knowledge" },
  idea: { title: "Consistent hashing", kind: "concept", afterThis: "Say why adding a node moves few keys." },
  points: ["Only the keys next to a new node move"],
  lesson: [
    "Suppose a node joins. What moves?",
    "Nodes and keys sit on a ring; a key belongs to the next node clockwise, so " +
      "a new node takes keys only from its neighbour.",
  ],
  note: "# Consistent hashing\n\nA ring. New node takes keys from the one after it.\n",
  highlights: [{ quote: "takes keys only from its neighbour", note: "why only one?" }],
};

describe.skipIf(process.env["JUKPO_LIVE"] !== "tutor")("tutor live", () => {
  it("explains simpler and answers a question, streamed, on haiku", async () => {
    const device = await mkdtemp(join(tmpdir(), "jukpo-live-tutor-"));
    const adapter = createModelsAdapter({
      device,
      home: homedir(),
      platform: process.platform,
      version: "live",
      env: process.env,
      limits: { check: 90_000, reply: 120_000 },
    });
    try {
      await adapter.setTier("standard", { provider: "claude", model: "haiku" });
      const tutor = createTutor(
        createModels(adapter, TASKS).asking,
        async () => CONTEXT,
        () => Date.now(),
      );
      let pieces = 0;
      tutor.subscribe(() => pieces++);
      await tutor.explain("s_000000000001" as never, "i_000000000001" as never);
      console.log(`LIVE explain: ${JSON.stringify(tutor.state())}`);
      expect(tutor.state()).toMatchObject({ status: "done", kind: "explain" });
      expect(tutor.state()!.text.length).toBeGreaterThan(20);
      await tutor.ask("s_000000000001" as never, "i_000000000001" as never, "Why does only the neighbour lose keys?");
      console.log(`LIVE ask: ${JSON.stringify(tutor.state())} (${pieces} updates)`);
      expect(tutor.state()).toMatchObject({ status: "done", kind: "ask" });
    } finally {
      await adapter.shutdown();
      await rm(device, { recursive: true, force: true });
    }
  }, 300_000);
});
