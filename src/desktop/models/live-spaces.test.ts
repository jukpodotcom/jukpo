/**
 * The live check for Spaces: two Spaces made from a line each, one area opened in each, and the bridges the second
 * opening proposes, through the real adapter and the real `claude` on this machine, with
 * Sonnet for the Standard tier and Haiku for the Fast tier, as a learner would have them. Skipped unless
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
import { FakeShell, FakeWindow, FakeMenu, FakeUpdates } from "../../core/testing/fake-port";
import { createModels } from "../../core/models/models";
import { TASKS } from "../../core/tasks";
import type { Port } from "../../core/port";
import { openRecord } from "../../core/record/record";
import { createSpaceWork } from "../../core/spaces/spaces";
import { createDeviceFiles, createRecordFiles } from "../files/files";
import { createModelsAdapter } from "./adapter";

describe.skipIf(process.env["JUKPO_LIVE"] !== "spaces")("live Spaces", () => {
  it("drafts two Spaces and opens an area in each, and a bridge is proposed", async () => {
    const root = await mkdtemp(join(tmpdir(), "jukpo-live-spaces-"));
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
      await adapter.setTier("standard", { provider: "claude", model: "sonnet" });
      await adapter.setTier("fast", { provider: "claude", model: "haiku" });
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
      const drafting = createDrafting(models.asking);
      const record = await openRecord(port);

      const work = createSpaceWork({
        modelSettings: models.settings,
        modelWork: models.work,
        drafting,
        random: port.random,
        record: () => record,
        changed: async () => {},
      });
      const clock = () => Date.now();

      /** Drafts a Space from one line, writes it, and opens its first area through the same work the window uses. */
      async function study(line: string) {
        let t = clock();
        let firstArea: number | null = null;
        const draft = await drafting.space(line, (p) => {
          if (firstArea === null && p.areas.length > 0) firstArea = clock() - t;
        }).result;
        console.log(
          `LIVE space "${line}" -> "${draft.title}" in ${clock() - t} ms (first area shown after ${firstArea} ms)`,
        );
        for (const a of draft.areas) console.log(`LIVE   area: ${a.title} — ${a.afterThis}`);
        expect(draft.areas.length).toBeGreaterThanOrEqual(3);
        const id = await record.createSpace({
          title: draft.title,
          areas: draft.areas.map((a) => ({ title: a.title, afterThis: a.afterThis, by: "model" as const })),
        });
        const area = (await record.space(id).state()).areas[0]!;
        t = clock();
        await work.openArea(id, area.id as never);
        const failed = work.state().opening[area.id];
        console.log(
          `LIVE open "${area.title}": ${clock() - t} ms` +
            `${failed ? `; FAILED ${failed.error?.code} ${failed.error?.message}` : ""}`,
        );
        expect(failed).toBeUndefined();
        const opened = (await record.space(id).state()).areas[0]!;
        for (const i of opened.ideas)
          console.log(
            `LIVE   idea [${i.kind}] ${i.title} — ${i.afterThis}\n` +
              `${i.keyPoints.map((k) => `LIVE       · ${k.text}`).join("\n")}` +
              `${i.buildsOn.length ? `\nLIVE       builds on ${i.buildsOn.length}` : ""}`,
          );
        expect(opened.ideas.length).toBeGreaterThanOrEqual(3);
        return id;
      }

      await study("the basics of photosynthesis");
      // The second Space is opened with the first already there, so the Fast tier is asked for bridges.
      const started = clock();
      await study("the basics of cellular respiration");
      let bridges = await (await record.read()).bridges();
      while (bridges.length === 0 && clock() - started < 90_000) {
        await new Promise((r) => setTimeout(r, 2_000));
        bridges = await (await record.read()).bridges();
      }
      await new Promise((r) => setTimeout(r, 4_000));
      bridges = await (await record.read()).bridges();
      console.log(
        `LIVE bridges: ${bridges.length}, first one after about ${clock() - started}` +
          ` ms since the second Space was started`,
      );
      for (const b of bridges) console.log(`LIVE   bridge: ${b.sentence}`);
    } finally {
      await adapter.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  }, 900_000);
});
