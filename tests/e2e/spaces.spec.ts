import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { launch } from "./launch";

test("a Space made in the app is a log of events in the record on disk, under this device's id, and nothing is rewritten", async () => {
  const { app, home, close } = await launch();
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId("spaces")).toBeAttached();
    await expect(win.getByTestId("spaces").locator("li")).toHaveCount(0);

    await win.getByLabel("Space title").fill("Stoicism");
    await win.getByRole("button", { name: "Create Space" }).click();
    await expect(win.getByTestId("spaces").locator("li")).toHaveText(["Stoicism"]);

    // The record is JUKPO_HOME/record; the device folder is JUKPO_HOME itself.
    const record = join(home, "record");
    const spaces = await readdir(join(record, "spaces"));
    expect(spaces).toHaveLength(1);
    expect(spaces[0]).toMatch(/^s_[0-9a-hjkmnp-tv-z]{12}$/);
    const marker = JSON.parse(await readFile(join(record, "jukpo-record.json"), "utf8"));
    expect(marker.format).toBe(1);

    // This device's id is in the device folder, never inside the record; its log is named for it.
    const device = JSON.parse(await readFile(join(home, "device.json"), "utf8"));
    expect(await readdir(record)).not.toContain("device.json");
    const logs = join(record, "spaces", spaces[0]!, "log");
    expect(await readdir(logs)).toEqual([device.id]);
    const [file] = await readdir(join(logs, device.id));
    expect(file).toMatch(/^\d{4}-\d{2}\.jsonl$/);
    const lines = (await readFile(join(logs, device.id, file!), "utf8")).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: "space.create", v: 1, map: true, dev: device.id, space: spaces[0], title: "Stoicism" });
    expect(lines[0].id).toMatch(/^e_[0-9a-hjkmnp-tv-z]{12}$/);

    // A second Space is a second log, and the first one's file only grew.
    await win.getByLabel("Space title").fill("Chess");
    await win.getByRole("button", { name: "Create Space" }).click();
    await expect(win.getByTestId("spaces").locator("li")).toHaveCount(2);
    const first = (await readFile(join(logs, device.id, file!), "utf8")).trim().split("\n");
    expect(first).toHaveLength(1);
    await win.screenshot({ path: "test-results/spaces.png" });
  } finally {
    await close();
  }
});
