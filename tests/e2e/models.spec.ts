/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Port } from "../../src/core/port";
import { installFakeClaude } from "../../src/desktop/models/fake-claude";
import { launch } from "./launch";

declare global {
  interface Window {
    jukpo: Port;
  }
}

/** A codex whose app-server says nobody is signed in. */
const FAKE_CODEX = `#!/usr/bin/env node
const rl = require("node:readline").createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "initialize") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { userAgent: "fake" } }));
  if (m.method === "account/read") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { account: null } }));
});
`;

/** A fake environment: only these CLIs (a signed-in claude, a signed-out codex, no agy), found on a PATH of their own, under a HOME of their own. */
async function fakeEnvironment(root: string) {
  const bin = join(root, "fakebin");
  await installFakeClaude(bin, { auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" }, models: { sonnet: "claude-sonnet-4-5", opus: "claude-opus-5-5", haiku: "claude-haiku-4-5" }, reply: ["Hi ", "there"] });
  await writeFile(join(bin, "codex"), FAKE_CODEX);
  await chmod(join(bin, "codex"), 0o755);
  const home = join(root, "fakehome");
  await mkdir(home, { recursive: true });
  return { PATH: `${bin}:${dirname(process.execPath)}`, HOME: home, JUKPO_DIAGNOSTICS: "1" };
}

test("the diagnostics page lists the four providers' states and gets a reply through the port", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "jukpo-e2e-fake-"));
  const { app, close } = await launch({ env: await fakeEnvironment(scratch) });
  try {
    const win = await app.firstWindow();
    const providers = win.getByTestId("providers").locator("li");
    await expect(providers).toHaveCount(4);
    await expect(win.locator('[data-provider="antigravity"]')).toHaveAttribute("data-state", "not-installed");
    await expect(win.locator('[data-provider="claude"]')).toHaveAttribute("data-state", "available");
    await expect(win.locator('[data-provider="claude"]')).toContainText("a@b.c · pro");
    await expect(win.locator('[data-provider="claude"]')).toContainText("3 models");
    await expect(win.locator('[data-provider="codex"]')).toHaveAttribute("data-state", "signed-out");
    await expect(win.locator('[data-provider="openai"]')).toHaveAttribute("data-state", "off");

    await win.getByLabel("Model for the tier").selectOption({ label: "Claude: Haiku 4.5" });
    await win.getByRole("button", { name: "Ask" }).click();
    await expect(win.getByTestId("reply")).toHaveText("Hi there");
    await win.screenshot({ path: "test-results/models-diagnostics.png" });

    // The API key goes in and only "has a key" comes back; it is not in anything the renderer can read.
    const seen = await win.evaluate(async () => {
      await window.jukpo.models.setProvider("openai", { baseUrl: "http://127.0.0.1:9/v1", apiKey: "sk-e2e-secret" });
      const list = await window.jukpo.models.providers();
      const files = await Promise.all(["secrets.json", "settings.json"].map((f) => window.jukpo.device.readText(f).catch((e: Error) => e.message)));
      return JSON.stringify({ list, files });
    });
    expect(seen).not.toContain("sk-e2e-secret");
    expect(seen).toContain('"hasKey":true');
    // Bad arguments never reach the adapter.
    const bad = await win.evaluate(() => (window.jukpo.models.setProvider as (a: unknown, b: unknown) => Promise<unknown>)("claude", { command: "rm -rf" }).catch((e: Error) => e.message));
    expect(bad).toContain("must be an enabled flag");
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("without the flag the window does not show the diagnostics page", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId("home-summary")).toContainText("hello.txt");
    await expect(win.getByTestId("diagnostics")).toHaveCount(0);
  } finally {
    await close();
  }
});
