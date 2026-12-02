/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { chmod, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Port } from "../../src/core/port";
import { fakeEnvironment } from "../support/fakes";
import { launch } from "../support/launch";
import { scratchDir } from "../support/scratch";

declare global {
  interface Window {
    jukpo: Port;
  }
}

test("the diagnostics page lists the four providers' states and gets a reply through the port", async () => {
  const scratch = await scratchDir("jukpo-e2e-fake-");
  const { app, close } = await launch({
    env: { ...(await fakeEnvironment(scratch, "signed-in-claude")), JUKPO_DIAGNOSTICS: "1" },
  });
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

    await win.getByLabel("Model for the tier").selectOption({ label: "Claude: Haiku" });
    await win.getByRole("button", { name: "Ask" }).click();
    await expect(win.getByTestId("reply")).toHaveText("Hi there");
    await win.screenshot({ path: "test-results/models-diagnostics.png" });
    // The call is in the device's call log, summed up for the task, with none of the prompt or the reply in the log.
    await win.getByRole("button", { name: "Refresh" }).click();
    await expect(win.getByTestId("calls").locator('[data-task="diagnostics"] td').nth(1)).toHaveText("1");
    const log = await win.evaluate(() => window.jukpo.device.readText("model-calls.log"));
    expect(log).toMatch(/^model call task=diagnostics tier=standard provider=claude model=\S+ .* outcome=ok\n$/);
    expect(log).not.toMatch(/hello|Hi there/i);

    // The API key goes in and only "has a key" comes back; it is not in anything the renderer can read.
    const seen = await win.evaluate(async () => {
      await window.jukpo.models.setProvider("openai", { baseUrl: "http://127.0.0.1:9/v1", apiKey: "sk-e2e-secret" });
      const list = await window.jukpo.models.providers();
      const files = await Promise.all(
        ["secrets.json", "settings.json"].map((f) => window.jukpo.device.readText(f).catch((e: Error) => e.message)),
      );
      return JSON.stringify({ list, files });
    });
    expect(seen).not.toContain("sk-e2e-secret");
    expect(seen).toContain('"hasKey":true');
    // Bad arguments never reach the adapter.
    const bad = await win.evaluate(() =>
      (window.jukpo.models.setProvider as (a: unknown, b: unknown) => Promise<unknown>)("claude", {
        command: "rm -rf",
      }).catch((e: Error) => e.message),
    );
    expect(bad).toContain("must be an enabled flag");
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("model settings that cannot be read say so in Settings, never an endless look for providers", async () => {
  const { app, home, close } = await launch();
  try {
    await chmod(join(home, "settings.json"), 0o000);
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Model" }).click();
    await expect(win.getByTestId("providers-failed")).toBeVisible({ timeout: 10_000 });
    await expect(win.getByText("Looking for providers…")).toHaveCount(0);
  } finally {
    await chmod(join(home, "settings.json"), 0o600).catch(() => undefined);
    await close();
  }
});
