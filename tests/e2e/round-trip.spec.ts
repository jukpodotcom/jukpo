import { _electron as electron, expect, test } from "@playwright/test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the home folder's summary travels UI -> core -> port -> adapter and back", async () => {
  const home = await mkdtemp(join(tmpdir(), "jukpo-home-"));
  await writeFile(join(home, "hello.txt"), "hi");
  await mkdir(join(home, "notes"));

  const app = await electron.launch({
    args: [".", ...(process.env["CI"] || process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, JUKPO_HOME: home },
  });
  try {
    const window = await app.firstWindow();
    await expect(window.getByTestId("home-summary")).toHaveText("2 items: hello.txt, notes/");
    expect(await window.title()).toBe("Jukpo");
    // The renderer has no Node.
    expect(await window.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe("undefined");
    await window.screenshot({ path: "test-results/round-trip.png" });
  } finally {
    await app.close();
    await rm(home, { recursive: true, force: true });
  }
});
