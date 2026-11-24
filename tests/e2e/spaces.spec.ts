import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { newSpace, spaceRows, windowUp } from "../support/ui";

test("a Space made in the app is a log of events in the record on disk, under this device's id, and nothing is rewritten", async () => {
  const { app, home, close } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    expect(await spaceRows(win)).toEqual([]);

    await newSpace(win, "Stoicism");
    expect(await spaceRows(win)).toEqual(["Stoicism"]);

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
    // The Space was sketched on the New space page: its create event, its contexts and its area, appended together.
    expect(lines).toHaveLength(3);
    // The model gave no hue: the app picked one and wrote it with the Space, so it is stored.
    expect(lines[1]).toMatchObject({ kind: "space.set", set: { contexts: expect.arrayContaining(["a lab"]), colour: expect.stringMatching(/^hue:\d+$/) } });
    expect(lines[2]).toMatchObject({ kind: "area.create", title: "First area" });
    expect(lines[0]).toMatchObject({ kind: "space.create", v: 1, map: true, dev: device.id, space: spaces[0], title: "Stoicism" });
    expect(lines[0].id).toMatch(/^e_[0-9a-hjkmnp-tv-z]{12}$/);

    // A second Space is a second log, and the first one's file only grew.
    await newSpace(win, "Chess");
    expect(await spaceRows(win)).toEqual(["Chess", "Stoicism"]);
    const first = (await readFile(join(logs, device.id, file!), "utf8")).trim().split("\n");
    expect(first).toHaveLength(3);
    // Two Spaces made without a hue from the model do not share one.
    const colourOf = async (dir: string) => {
      const [f] = await readdir(join(record, "spaces", dir, "log", device.id));
      const events = (await readFile(join(record, "spaces", dir, "log", device.id, f!), "utf8")).trim().split("\n").map((l) => JSON.parse(l));
      return events.find((e) => e.kind === "space.set" && e.set.colour)?.set.colour as string;
    };
    const [a, b] = await Promise.all((await readdir(join(record, "spaces"))).map(colourOf));
    expect(a).toMatch(/^hue:/);
    expect(a).not.toBe(b);
  } finally {
    await close();
  }
});
