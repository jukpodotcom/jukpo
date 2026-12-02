/**
 * The live check: each provider, once, on its cheapest model, through the
 * real adapter and the CLIs installed on this machine. Skipped unless
 * JUKPO_LIVE is set, because it spends a little of the learner's own plan:
 *
 *   JUKPO_LIVE=status npx vitest run src/desktop/models/live.test.ts   (states and models only; sends no prompt to any
 * provider)   JUKPO_LIVE=ask    npx vitest run src/desktop/models/live.test.ts   (one tiny prompt per signed-in
 * provider)
 *
 * It signs nothing in or out and writes only in a temporary device folder.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ModelInfo, ProviderId, ProviderStatus } from "../../core/port";
import { createModelsAdapter } from "./adapter";

const mode = process.env["JUKPO_LIVE"];

/** The cheapest model a provider offers, by what each names its small, fast ones. */
export function cheapest(id: ProviderId, models: readonly ModelInfo[]): ModelInfo | undefined {
  if (id === "claude") return models.find((m) => m.id === "haiku");
  // Codex describes Luna as its "fast and affordable model for easier tasks"; the list is newest first.
  if (id === "codex") return models.find((m) => /luna@low$/.test(m.id)) ?? models.find((m) => m.id.endsWith("@low"));
  return models.find((m) => /flash.*low$/.test(m.id)) ?? models.find((m) => /flash|lite/.test(m.id)) ?? models[0];
}

describe.skipIf(!mode)("live", () => {
  it("each signed-in provider answers once on its cheapest model", async () => {
    const device = await mkdtemp(join(tmpdir(), "jukpo-live-"));
    const models = createModelsAdapter({
      device,
      home: homedir(),
      platform: process.platform,
      version: "live",
      env: process.env,
      limits: { check: 90_000, reply: 120_000 },
    });
    try {
      const list: ProviderStatus[] = await models.checkProviders();
      for (const p of list)
        console.log(
          `LIVE ${p.id}: ${p.state}${p.account ? ` (${p.account})` : ""}` +
            `${p.detail ? ` — ${p.detail}` : ""}; ${p.models.length} models: ` +
            `${p.models.map((m) => m.id).join(", ")}`,
        );
      if (mode !== "ask") return;
      for (const p of list.filter((x) => x.state === "available" && x.id !== "openai")) {
        const model = cheapest(p.id, p.models);
        expect(model, `a model for ${p.id}`).toBeDefined();
        await models.setTier("fast", { provider: p.id, model: model!.id });
        const started = Date.now();
        const pieces: string[] = [];
        const text = await models.complete(
          {
            model: { provider: p.id, model: model!.id },
            system: "You answer in one short word.",
            messages: [{ role: "user", content: "Reply with the single word: pong" }],
            task: "live-check",
          },
          (t) => pieces.push(t),
        ).result;
        console.log(
          `LIVE ${p.id} on ${model!.id}: ${JSON.stringify(text)} in ` +
            `${Date.now() - started} ms, ${pieces.length} pieces`,
        );
        expect(text.length).toBeGreaterThan(0);
      }
    } finally {
      await models.shutdown();
      await rm(device, { recursive: true, force: true });
    }
  }, 600_000);
});
