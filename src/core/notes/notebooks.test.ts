import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import type { SpaceId } from "../ids";
import { openRecord } from "../record/record";
import { createNotebooks } from "./notebooks";
import { createNotesDevice } from "./notes-device";
import { hashText } from "../record/sha256";
import { settle } from "../../../tests/support/settle";

async function setup() {
  const port = fakePort();
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "Stoicism" });
  const device = createNotesDevice(
    port.device,
    () => port.time.now,
    () => undefined,
  );
  await device.load();
  let changed = 0;
  let open: typeof record | null = record;
  /** What the rescue was given (`up` false: it fails), and what it said. */
  const rescue = { up: true, texts: [] as string[], kept: [] as SpaceId[], notKept: [] as SpaceId[] };
  const make = () =>
    createNotebooks({
      record: () => open,
      device,
      now: () => port.time.now,
      readsChanged: () => void changed++,
      rescue: {
        async keep(_space, drafts) {
          if (!rescue.up) throw new Error("disk full");
          rescue.texts.push(...Object.values(drafts).map((d) => d.text));
        },
        kept: (s) => void rescue.kept.push(s),
        notKept: (s) => void rescue.notKept.push(s),
      },
    });
  const notebooks = make();
  return {
    port,
    record,
    spaceId,
    device,
    notebooks,
    make,
    rescue,
    changed: () => changed,
    close: () => void (open = null),
  };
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

  it(
    "let go of a gone Space's notebook, keeping what was typed in it and saying so; one with nothing " +
      "typed says nothing",
    async () => {
      const t = await setup();
      const nb = t.notebooks.get(t.spaceId);
      await t.notebooks.refresh();
      nb.edit("space", "# Stoicism\n\nunsaved");
      t.notebooks.keepSpaces(new Set());
      await settle();
      await t.notebooks.flush();
      expect(t.rescue.kept).toEqual([t.spaceId]);
      expect(t.rescue.texts).toEqual(["# Stoicism\n\nunsaved"]);
      expect(t.port.device.paths().filter((p) => p.startsWith("drafts/"))).toEqual([]);
      expect(t.notebooks.get(t.spaceId)).not.toBe(nb);
      t.notebooks.keepSpaces(new Set());
      await settle();
      expect(t.rescue.kept).toEqual([t.spaceId]);
    },
  );

  it("rescue what was typed each time a Space goes, not only the first time", async () => {
    const t = await setup();
    const first = t.notebooks.get(t.spaceId);
    await t.notebooks.refresh();
    // Archived with nothing typed: nothing to rescue.
    t.notebooks.keepSpaces(new Set());
    await settle();
    // Unarchived, typed in, and archived again on another device before a save.
    const second = t.notebooks.get(t.spaceId);
    expect(second).not.toBe(first);
    await t.notebooks.refresh();
    second.edit("space", "# Stoicism\n\nthe second time");
    t.notebooks.keepSpaces(new Set());
    await settle();
    await t.notebooks.flush();
    expect(t.rescue.texts).toEqual(["# Stoicism\n\nthe second time"]);
    expect(t.rescue.kept).toEqual([t.spaceId]);
  });

  it(
    "keep a gone Space's text on this device until a rescue of it succeeds, whatever forgets the Space " + "meanwhile",
    async () => {
      const t = await setup();
      const nb = t.notebooks.get(t.spaceId);
      await t.notebooks.refresh();
      nb.edit("space", "# Stoicism\n\nthe only copy");
      t.rescue.up = false;
      t.notebooks.keepSpaces(new Set());
      await settle();
      await t.notebooks.flush();
      expect(t.rescue.notKept).toEqual([t.spaceId]);
      expect(t.rescue.texts).toEqual([]);
      // The sweep forgets what the device keeps for the erased Space.
      await t.device.forgetSpaces(new Set([t.spaceId]));
      // Not again this session; at a later start the Space is still gone, and its text is rescued from the device then.
      t.rescue.up = true;
      await t.notebooks.rescueStashes(new Set([t.spaceId]));
      expect(t.rescue.texts).toEqual([]);
      const again = t.make();
      await again.rescueStashes(new Set([t.spaceId]));
      expect(t.rescue.texts).toEqual(["# Stoicism\n\nthe only copy"]);
      expect(t.rescue.kept).toEqual([t.spaceId]);
      expect(t.port.device.paths().filter((p) => p.startsWith("drafts/"))).toEqual([]);
      // Rescued once: nothing is left to rescue again.
      await t.make().rescueStashes(new Set([t.spaceId]));
      expect(t.rescue.texts).toHaveLength(1);
    },
  );

  it("keep every draft on this device while the window closes, each until its own write lands", async () => {
    const t = await setup();
    const space = t.record.space(t.spaceId);
    const a = await space.outline.addIdea(await space.outline.addArea({ title: "Control" }), {
      title: "Dichotomy",
      kind: "concept",
    });
    const nb = t.notebooks.get(t.spaceId);
    await nb.add(a);
    nb.edit("space", "# Stoicism\n\nfirst");
    nb.edit(a, "# Dichotomy\n\nsecond");
    // The window goes while the second write is under way: the first one landing must not take the second off the
    // device.
    const held = t.port.record.hold("writeText", (p) => p.endsWith(`/ideas/${a}.md`));
    const closing = t.notebooks.flush();
    await held.reached;
    await t.device.flush();
    expect(t.port.record.text(`spaces/${t.spaceId}/notes/space.md`)).toBe("# Stoicism\n\nfirst");
    expect(await t.device.readStash(t.spaceId)).toMatchObject({ [a]: { text: "# Dichotomy\n\nsecond" } });
    held.release();
    await closing;
    expect(await t.device.readStash(t.spaceId)).toEqual({});
  });

  it(
    "save what an earlier session left before an export reads the notes, even while the notebook is " +
      "still being read",
    async () => {
      const t = await setup();
      t.device.writeStash(t.spaceId, {
        space: { text: "# Stoicism\n\nfrom last time", base: hashText("# Stoicism\n\n") },
      });
      await t.device.flush();
      t.notebooks.get(t.spaceId);
      expect(await t.notebooks.saveAll([t.spaceId])).toEqual([]);
      expect(t.port.record.text(`spaces/${t.spaceId}/notes/space.md`)).toBe("# Stoicism\n\nfrom last time");
    },
  );

  it("let a Space erased here go with its text, unrescued", async () => {
    const t = await setup();
    const nb = t.notebooks.get(t.spaceId);
    await t.notebooks.refresh();
    nb.edit("space", "# Stoicism\n\ngoing");
    // And an earlier session left text on the device.
    t.device.writeStash(t.spaceId, { space: { text: "# Stoicism\n\nleft", base: "x" } });
    await t.device.flush();
    await t.notebooks.discard(new Set([t.spaceId]));
    t.notebooks.keepSpaces(new Set());
    await t.notebooks.rescueStashes(new Set([t.spaceId]));
    await settle();
    expect(t.rescue.texts).toEqual([]);
    expect(t.port.device.paths().filter((p) => p.startsWith("drafts/"))).toEqual([]);
  });
});
