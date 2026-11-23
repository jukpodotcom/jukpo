/**
 * The live check for Spaces: a Space made from one line and one area opened,
 * through the real adapter and the real `claude` on this machine, on its
 * cheapest model for the Standard and Fast tiers. Skipped unless
 * JUKPO_LIVE=spaces, because it spends a little of the learner's own plan:
 *
 *   JUKPO_LIVE=spaces npx vitest run src/desktop/models/live-spaces.test.ts
 *
 * It writes only in a temporary device folder and a record inside it, and
 * prints what was drafted and how long each step took.
 */
import { randomFillSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDrafting } from "../../core/drafting";
import { FakeShell } from "../../core/fake-port";
import { createModels } from "../../core/models";
import type { Port } from "../../core/port";
import { openRecord } from "../../core/record";
import { createSpaceWork } from "../../core/spaces";
import { createDeviceFiles, createRecordFiles } from "../files";
import { createModelsAdapter } from "./adapter";

describe.skipIf(process.env["JUKPO_LIVE"] !== "spaces")("live Spaces", () => {
  it("drafts a Space from one line and opens one area", async () => {
    const root = await mkdtemp(join(tmpdir(), "jukpo-live-spaces-"));
    const adapter = createModelsAdapter({ device: root, home: homedir(), platform: process.platform, version: "live", env: process.env, limits: { check: 90_000, reply: 180_000 } });
    try {
      await adapter.providers(true);
      await adapter.setTier("standard", { provider: "claude", model: "haiku" });
      await adapter.setTier("fast", { provider: "claude", model: "haiku" });
      const port: Port = {
        record: createRecordFiles(join(root, "record")),
        device: createDeviceFiles(join(root, "device")),
        clock: { now: () => Date.now(), utcOffset: () => 0 },
        random: { bytes: (n) => randomFillSync(new Uint8Array(n)) },
        machine: async () => "live",
        models: adapter,
        shell: new FakeShell(),
      };
      const models = createModels(adapter);
      const drafting = createDrafting(models);
      const record = await openRecord(port);

      // The Space, drafted from one line.
      let t = Date.now();
      let firstArea: number | null = null;
      const draft = await drafting.space("the basics of photosynthesis", (p) => {
        if (firstArea === null && p.areas.length > 0) firstArea = Date.now() - t;
      }).result;
      console.log(`LIVE space: "${draft.title}" in ${Date.now() - t} ms (first area shown after ${firstArea} ms)`);
      for (const a of draft.areas) console.log(`LIVE   area: ${a.title} — ${a.afterThis}`);
      expect(draft.areas.length).toBeGreaterThanOrEqual(3);

      // Written, then the first area opened through the same work the window uses.
      const id = await record.createSpace({ title: draft.title });
      for (const a of draft.areas) await record.space(id).addArea({ title: a.title, afterThis: a.afterThis, by: "model" });
      const work = createSpaceWork({ models, drafting, record: () => record, changed: async () => {}, notify: () => {} });
      const area = (await record.space(id).state()).areas[0]!;
      t = Date.now();
      await work.openArea(id, area.id as never);
      const opening = work.state().opening[area.id];
      console.log(`LIVE open "${area.title}": ${Date.now() - t} ms${opening ? `; FAILED ${opening.error?.code} ${opening.error?.message}` : ""}`);
      expect(opening).toBeUndefined();
      const opened = (await record.space(id).state()).areas[0]!;
      for (const i of opened.ideas) console.log(`LIVE   idea [${i.kind}] ${i.title} — ${i.afterThis}\n${i.keyPoints.map((k) => `LIVE       · ${k.text}`).join("\n")}${i.buildsOn.length ? `\nLIVE       builds on ${i.buildsOn.length}` : ""}`);
      expect(opened.ideas.length).toBeGreaterThanOrEqual(3);

      // Bridges are proposed afterwards; open a second area to give the shortlist something to look at.
      const second = (await record.space(id).state()).areas[1];
      if (second) {
        t = Date.now();
        await work.openArea(id, second.id as never);
        await new Promise((r) => setTimeout(r, 15_000)); // the Fast tier's bridges, which nobody waits for
        const second2 = (await record.space(id).state()).areas[1]!;
        console.log(`LIVE open "${second.title}": ${Date.now() - t} ms (incl. 15 s wait for bridges); ${second2.ideas.length} ideas`);
        for (const i of second2.ideas) console.log(`LIVE   idea [${i.kind}] ${i.title} — ${i.afterThis}`);
        for (const b of await record.bridges()) console.log(`LIVE   bridge: ${b.sentence}`);
      }
    } finally {
      await adapter.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  }, 900_000);
});
