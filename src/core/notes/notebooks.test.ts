import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import type { SpaceId } from "../ids";
import { openRecord } from "../record/record";
import { createNotebooks } from "./notebooks";
import { createNotesDevice } from "./notes-device";

async function setup() {
  const port = fakePort();
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "Stoicism" });
  const device = createNotesDevice(port.device, () => port.time.now, () => undefined);
  await device.load();
  let changed = 0;
  let open: typeof record | null = record;
  const notebooks = createNotebooks({ record: () => open, device, now: () => port.time.now, readsChanged: () => void changed++ });
  return { port, spaceId, notebooks, changed: () => changed, close: () => void (open = null) };
}

describe("the window's notebooks", () => {
  it("are one per Space, the same each time; none without the record", async () => {
    const t = await setup();
    expect(t.notebooks.get(t.spaceId)).toBe(t.notebooks.get(t.spaceId));
    t.close();
    expect(() => t.notebooks.get("s_000000000000" as SpaceId)).toThrow();
  });

  it("say when a note opened or closed changes the device's reads", async () => {
    const t = await setup();
    const nb = t.notebooks.get(t.spaceId);
    await t.notebooks.refresh(t.spaceId);
    nb.edit("space", "# Stoicism\n\nsomething to read");
    await nb.saveAll();
    expect(t.changed()).toBe(0);
    nb.setVisible(true);
    nb.show("space");
    expect(t.changed()).toBeGreaterThan(0);
  });

  it("let go of a gone Space's notebook, keeping what was typed in it and saying so; one with nothing typed says nothing", async () => {
    const t = await setup();
    const nb = t.notebooks.get(t.spaceId);
    await t.notebooks.refresh();
    nb.edit("space", "# Stoicism\n\nunsaved");
    const orphaned: SpaceId[] = [];
    const rescued: string[] = [];
    t.notebooks.keepSpaces(new Set(), async (_s, drafts) => void rescued.push(...Object.values(drafts).map((d) => d.text)), (s) => orphaned.push(s), () => {});
    await new Promise((r) => setTimeout(r, 0));
    await t.notebooks.flush();
    expect(orphaned).toEqual([t.spaceId]);
    expect(rescued).toEqual(["# Stoicism\n\nunsaved"]);
    expect(t.notebooks.get(t.spaceId)).not.toBe(nb);
    const none: SpaceId[] = [];
    t.notebooks.keepSpaces(new Set(), async () => {}, (s) => none.push(s), () => {});
    await new Promise((r) => setTimeout(r, 0));
    expect(none).toEqual([]);
  });
});
