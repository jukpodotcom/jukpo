import { describe, expect, it } from "vitest";
import { fakePort, type FakePort } from "../testing/fake-port";
import type { IdeaId } from "../ids";
import { createNotebook, type Notebook } from "./notebook";
import { createNotesDevice, type NotesDevice } from "./notes-device";
import { openRecord } from "../record/record";
import { recentRead as readWithin, type Reads } from "./reads";
import { DEFAULT_RULES } from "../learning/rules";
import { hashText } from "../record/sha256";

/**
 * Was any of `keys` read lately: in the rules' default window (the one the notes device here keeps) unless a test names
 * one.
 */
const recentRead = (
  reads: Reads,
  keys: readonly string[],
  now: number,
  windowMs = DEFAULT_RULES.notesMinutes * 60_000,
) => readWithin(reads, keys, now, windowMs);

async function setup() {
  const port: FakePort = fakePort();
  const record = await openRecord(port);
  const spaceId = await record.createSpace({ title: "Stoicism" });
  const space = record.space(spaceId);
  const area = await space.outline.addArea({ title: "Control" });
  const area2 = await space.outline.addArea({ title: "Virtue" });
  const a = await space.outline.addIdea(area, { title: "Dichotomy", kind: "concept" });
  const b = await space.outline.addIdea(area, { title: "Premeditation", kind: "concept" });
  const c = await space.outline.addIdea(area2, { title: "Cardinal virtues", kind: "concept" });
  const device: NotesDevice = createNotesDevice(
    port.device,
    () => port.time.now,
    () => undefined,
  );
  await device.load();
  const nb: Notebook = createNotebook({ space, spaceId, device, now: () => port.time.now });
  await nb.refresh();
  const path = (key: string) => `spaces/${spaceId}/notes/${key === "space" ? "space" : `ideas/${key}`}.md`;
  const card = (key: string) => nb.snapshot().cards.find((x) => x.key === key)!;
  return {
    port,
    record,
    space,
    spaceId,
    a,
    b,
    c,
    area,
    nb,
    device,
    path,
    card,
    keys: () => nb.snapshot().cards.map((x) => x.key),
  };
}

describe("a Space's notebook", () => {
  it("lists the Space notebook first, then an idea's card once it has a note, in area and idea order", async () => {
    const t = await setup();
    expect(t.keys()).toEqual(["space"]);
    expect(t.card("space")).toMatchObject({
      title: "Space notebook",
      text: "# Stoicism\n\n",
      save: "saved",
      firstLine: "",
    });
    expect(t.nb.snapshot().current).toBe("space");
    await t.nb.add(t.c);
    await t.nb.add(t.a);
    expect(t.keys()).toEqual(["space", t.a, t.c]);
    expect(t.card(t.a)).toMatchObject({ title: "Dichotomy", area: "Control", text: "# Dichotomy\n\n" });
    expect(t.nb.snapshot().current).toBe(t.a);
    expect(t.nb.snapshot().revealed).toMatchObject({ key: t.a });
    expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\n");
  });

  it("shows the learner's draft at once and writes it only on save, as one conditional write", async () => {
    const t = await setup();
    t.nb.edit("space", "# Stoicism\n\nlinks and questions");
    expect(t.card("space")).toMatchObject({
      text: "# Stoicism\n\nlinks and questions",
      save: "unsaved",
      firstLine: "links and questions",
    });
    expect(t.port.record.text(t.path("space"))).toBeNull();
    await t.nb.save("space");
    expect(t.port.record.text(t.path("space"))).toBe("# Stoicism\n\nlinks and questions");
    expect(t.card("space").save).toBe("saved");
    // A second edit writes against the version the first write left.
    t.nb.edit("space", "# Stoicism\n\nlinks and questions, and plans");
    await t.nb.save("space");
    expect(t.port.record.text(t.path("space"))).toBe("# Stoicism\n\nlinks and questions, and plans");
    expect(
      t.port.record.calls
        .filter((x) => x.op === "write" && x.path === t.path("space"))
        .map((x) => (x as { written?: boolean }).written),
    ).toEqual([true, true]);
  });

  it("typing the note back to what it was leaves nothing unsaved", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nx");
    t.nb.edit(t.a, "# Dichotomy\n\n");
    expect(t.card(t.a).save).toBe("saved");
    expect(t.nb.unsaved()).toBe(false);
  });

  it(
    "a note with Windows line ends keeps them: showing it is no edit, and an edit writes back only " + "what was typed",
    async () => {
      const t = await setup();
      const crlf = "# Stoicism\r\n\r\nline one\r\nline two\r\n";
      t.port.record.put(t.path("space"), crlf);
      await t.nb.refresh();
      const writes = () => t.port.record.calls.filter((x) => x.op === "write" && x.path === t.path("space")).length;
      const before = writes();
      expect(t.card("space")).toMatchObject({ text: crlf, save: "saved", firstLine: "line one" });
      // The editor handing back the text as it was read (an undo with nothing to undo) leaves nothing to save.
      t.nb.edit("space", crlf);
      await t.nb.saveAll();
      expect(t.card("space").save).toBe("saved");
      expect(writes()).toBe(before);
      t.nb.edit("space", `${crlf}x`);
      await t.nb.save("space");
      expect(t.port.record.text(t.path("space"))).toBe(`${crlf}x`);
    },
  );

  it("a file changed underneath is never overwritten: the learner's text stays and the choice is theirs", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nmine");
    t.port.record.put(t.path(t.a), "# Dichotomy\n\ntheirs");
    await t.nb.save(t.a);
    expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\ntheirs");
    expect(t.card(t.a)).toMatchObject({
      text: "# Dichotomy\n\nmine",
      elsewhere: "# Dichotomy\n\ntheirs",
      save: "unsaved",
    });
    // While waiting for the choice, saving again writes nothing.
    await t.nb.save(t.a);
    expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\ntheirs");
  });

  it(
    "a sync that replaces the file between the write and its re-read keeps the learner's text, as a " + "choice",
    async () => {
      const t = await setup();
      await t.nb.add(t.a);
      const realWrite = t.space.notes.write.bind(t.space);
      t.space.notes.write = async (ref, text, expected) => {
        const done = await realWrite(ref, text, expected);
        t.port.record.put(t.path(t.a), "# Dichotomy\n\ntheirs");
        return done;
      };
      t.nb.edit(t.a, "# Dichotomy\n\nmine");
      await t.nb.save(t.a);
      expect(t.card(t.a)).toMatchObject({
        text: "# Dichotomy\n\nmine",
        elsewhere: "# Dichotomy\n\ntheirs",
        save: "unsaved",
      });
      expect(t.nb.unsaved()).toBe(true);
    },
  );

  it("the same text written elsewhere is no conflict", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nsame");
    t.port.record.put(t.path(t.a), "# Dichotomy\n\nsame");
    await t.nb.save(t.a);
    expect(t.card(t.a)).toMatchObject({ elsewhere: null, save: "saved" });
  });

  it("keep mine writes the learner's text over the other device's, against what the file is now", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nmine");
    t.port.record.put(t.path(t.a), "# Dichotomy\n\ntheirs");
    await t.nb.save(t.a);
    await t.nb.choose(t.a, "mine");
    expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\nmine");
    expect(t.card(t.a)).toMatchObject({ elsewhere: null, save: "saved", text: "# Dichotomy\n\nmine" });
  });

  it("take theirs drops the learner's text and writes nothing", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nmine");
    t.port.record.put(t.path(t.a), "# Dichotomy\n\ntheirs");
    await t.nb.save(t.a);
    const writes = t.port.record.calls.length;
    await t.nb.choose(t.a, "theirs");
    expect(t.port.record.calls.length).toBe(writes);
    expect(t.card(t.a)).toMatchObject({ text: "# Dichotomy\n\ntheirs", elsewhere: null, save: "saved" });
  });

  it("keep both writes theirs and the learner's as two sections", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nmine");
    t.port.record.put(t.path(t.a), "# Dichotomy\n\ntheirs");
    await t.nb.save(t.a);
    await t.nb.choose(t.a, "both");
    expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\ntheirs\n\n## From this device\n\nmine\n");
    expect(t.card(t.a).elsewhere).toBeNull();
  });

  it("a third change while choosing is a new choice, not an overwrite", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nmine");
    t.port.record.put(t.path(t.a), "# Dichotomy\n\ntheirs");
    await t.nb.save(t.a);
    t.port.record.put(t.path(t.a), "# Dichotomy\n\nthird");
    await t.nb.choose(t.a, "mine");
    expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\nthird");
    expect(t.card(t.a)).toMatchObject({ text: "# Dichotomy\n\nmine", elsewhere: "# Dichotomy\n\nthird" });
  });

  it("a re-read with a draft shows the change at once; without one it just shows the new text", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    await t.nb.add(t.b);
    t.nb.edit(t.a, "# Dichotomy\n\nmine");
    t.port.record.put(t.path(t.a), "# Dichotomy\n\ntheirs");
    t.port.record.put(t.path(t.b), "# Premeditation\n\nelsewhere");
    await t.nb.refresh();
    expect(t.card(t.a)).toMatchObject({ text: "# Dichotomy\n\nmine", elsewhere: "# Dichotomy\n\ntheirs" });
    expect(t.card(t.b)).toMatchObject({ text: "# Premeditation\n\nelsewhere", elsewhere: null, save: "saved" });
  });

  it("a re-read keeps a draft when nothing changed, and a note that arrives by sync appears as a card", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nmine");
    t.port.record.put(t.path(t.c), "# Cardinal virtues\n\nfrom another device");
    await t.nb.refresh();
    expect(t.card(t.a)).toMatchObject({ text: "# Dichotomy\n\nmine", elsewhere: null, save: "unsaved" });
    expect(t.keys()).toEqual(["space", t.a, t.c]);
  });

  it("editing a note back to what the other device wrote leaves no choice to make", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nmine");
    t.port.record.put(t.path(t.a), "# Dichotomy\n\ntheirs");
    await t.nb.refresh();
    t.nb.edit(t.a, "# Dichotomy\n\ntheirs");
    expect(t.card(t.a)).toMatchObject({ elsewhere: null, save: "saved" });
  });

  it("an idea made by a split shows its source's note until the first edit makes it its own", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nsource words");
    await t.nb.save(t.a);
    const [one] = (await t.space.outline.reshape.splitIdea(t.a, [{ title: "Split one", keyPoints: [] }])) ?? [];
    // On a device that has the split but not the copied file: only the source's file is there.
    t.port.record.put(t.path(t.a), "# Dichotomy\n\nsource words");
    await t.port.record.list("");
    expect(one).toBeDefined();
    await t.nb.refresh();
    expect(t.card(one as string)).toMatchObject({ text: expect.stringContaining("source words") });
  });

  it("a note of a removed idea is listed as Notes from it", async () => {
    const t = await setup();
    await t.nb.add(t.b);
    await t.space.outline.remove(t.b as IdeaId);
    await t.nb.refresh();
    expect(t.card(t.b)).toMatchObject({ kind: "removed", title: "Notes from Premeditation" });
    expect(t.keys().at(-1)).toBe(t.b);
  });

  it("sync copies are shown with the note, and dismissed on this device by what they say", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    const copy = `spaces/${t.spaceId}/notes/ideas/${t.a}.sync-conflict-20261122-120000-ABC.md`;
    t.port.record.put(copy, "# Dichotomy\n\nthe other copy");
    await t.nb.refresh();
    expect(t.card(t.a).copies).toEqual([expect.objectContaining({ text: "# Dichotomy\n\nthe other copy" })]);
    t.nb.dismissCopy(t.a, t.card(t.a).copies[0]!.name);
    expect(t.card(t.a).copies).toEqual([]);
    // The file is still in the record: only this device stops showing it, until it changes.
    expect(t.port.record.text(copy)).toBe("# Dichotomy\n\nthe other copy");
    await t.nb.refresh();
    expect(t.card(t.a).copies).toEqual([]);
    t.port.record.put(copy, "# Dichotomy\n\nthe other copy, changed");
    await t.nb.refresh();
    expect(t.card(t.a).copies).toHaveLength(1);
  });

  it("a dismissal survives a restart of the device", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.port.record.put(`spaces/${t.spaceId}/notes/ideas/${t.a} (conflicted copy 2026-11-22).md`, "dropbox");
    await t.nb.refresh();
    t.nb.dismissCopy(t.a, t.card(t.a).copies[0]!.name);
    await t.device.flush();
    const again = createNotesDevice(
      t.port.device,
      () => t.port.time.now,
      () => undefined,
    );
    await again.load();
    const nb = createNotebook({ space: t.space, spaceId: t.spaceId, device: again, now: () => t.port.time.now });
    await nb.refresh();
    expect(nb.snapshot().cards.find((c) => c.key === t.a)!.copies).toEqual([]);
  });

  it("keeping a copy makes it the note, or a section of it, and dismisses it", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.port.record.put(`spaces/${t.spaceId}/notes/ideas/${t.a}.sync-conflict-1.md`, "# Dichotomy\n\ncopy words");
    await t.nb.refresh();
    const name = t.card(t.a).copies[0]!.name;
    t.nb.keepCopy(t.a, name, "append");
    expect(t.card(t.a)).toMatchObject({
      text: "# Dichotomy\n\n## From a sync copy\n\ncopy words\n",
      copies: [],
      save: "unsaved",
    });
    await t.nb.save(t.a);
    expect(t.port.record.text(t.path(t.a))).toContain("copy words");
  });
});

describe("reading is recorded while a card is open and the panel shows", () => {
  it(
    "nothing is read while the panel is not showing, and the Space notebook is read for every idea " + "once it is",
    async () => {
      const t = await setup();
      t.nb.edit("space", "# Stoicism\n\nplans");
      expect(recentRead(t.device.get().reads, [`space:${t.spaceId}`, `idea:${t.a}`], t.port.time.now)).toBeNull();
      t.nb.setVisible(true);
      t.port.time.now = 1_000_000;
      expect(recentRead(t.device.get().reads, [`space:${t.spaceId}`, `idea:${t.a}`], t.port.time.now)).toMatchObject({
        open: true,
      });
      t.nb.setVisible(false);
      // Closing the panel does not undo having read: answers are practice for 30 minutes more.
      t.port.time.now = 1_000_000 + 29 * 60_000;
      expect(recentRead(t.device.get().reads, [`idea:${t.b}`, `space:${t.spaceId}`], t.port.time.now)).toMatchObject({
        open: false,
      });
      t.port.time.now = 1_000_000 + 31 * 60_000;
      expect(recentRead(t.device.get().reads, [`idea:${t.b}`, `space:${t.spaceId}`], t.port.time.now)).toBeNull();
    },
  );

  it("an idea's note counts for that idea only, and only while it is the one shown", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    await t.nb.add(t.b);
    t.nb.show("space");
    t.nb.setVisible(true);
    t.port.time.now = 10_000;
    // The notebook, empty, is shown: nothing is practice.
    expect(recentRead(t.device.get().reads, [`idea:${t.a}`, `space:${t.spaceId}`], t.port.time.now)).toBeNull();
    t.nb.show(t.a);
    expect(recentRead(t.device.get().reads, [`idea:${t.a}`, `space:${t.spaceId}`], t.port.time.now)).toMatchObject({
      open: true,
    });
    expect(recentRead(t.device.get().reads, [`idea:${t.b}`, `space:${t.spaceId}`], t.port.time.now)).toBeNull();
    t.port.time.now = 20_000;
    t.nb.show(t.b);
    expect(recentRead(t.device.get().reads, [`idea:${t.a}`], 20_000)).toMatchObject({ open: false, at: 20_000 });
    expect(recentRead(t.device.get().reads, [`idea:${t.b}`], 20_000)).toMatchObject({ open: true });
  });

  it(
    "an idea with no note can be shown (the panel offers to start one), and nothing is read until it " + "has one",
    async () => {
      const t = await setup();
      t.nb.setVisible(true);
      t.nb.show(t.c);
      expect(t.nb.snapshot()).toMatchObject({ current: t.c, hint: null });
      expect(t.keys()).toEqual(["space"]);
      expect(recentRead(t.device.get().reads, [`idea:${t.c}`], t.port.time.now)).toBeNull();
      await t.nb.add(t.c);
      expect(recentRead(t.device.get().reads, [`idea:${t.c}`], t.port.time.now)).toMatchObject({ open: true });
    },
  );

  it("the heartbeat keeps an open card's last-read time near, so a crash loses little", async () => {
    const t = await setup();
    t.nb.edit("space", "# Stoicism\n\nplans");
    t.nb.setVisible(true);
    t.port.time.now = 5 * 60_000;
    t.nb.tick();
    await t.device.flush();
    const again = createNotesDevice(
      t.port.device,
      () => 6 * 60_000,
      () => undefined,
    );
    await again.load();
    expect(recentRead(again.get().reads, [`space:${t.spaceId}`], 6 * 60_000)).toMatchObject({
      open: false,
      at: 5 * 60_000,
    });
  });

  it("the practice line is not shown for an idea with no ready points, and counts nothing", async () => {
    const t = await setup();
    t.nb.setVisible(true);
    expect(t.nb.snapshot().hint).toBeNull();
    expect(t.device.get().hintSeen).toBe(0);
  });
});

describe("a slow refresh never puts old text back", () => {
  it(
    "a refresh that started before a save is run after it, so the card shows what was saved and the " +
      "next save is not refused",
    async () => {
      const t = await setup();
      await t.nb.add(t.a);
      // The file is read slowly: the list a refresh takes is old by the time it lands.
      const realList = t.port.record.list.bind(t.port.record);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((r) => (release = r));
      let slow = true;
      t.port.record.list = async (path: string) => {
        const before = await realList(path);
        if (slow) await gate;
        return before;
      };
      t.nb.edit(t.a, "# Dichotomy\n\nmine");
      const refreshing = t.nb.refresh();
      slow = false;
      const saving = t.nb.save(t.a);
      release();
      await Promise.all([refreshing, saving]);
      expect(t.card(t.a)).toMatchObject({ text: "# Dichotomy\n\nmine", save: "saved", elsewhere: null });
      t.nb.edit(t.a, "# Dichotomy\n\nmine, and more");
      await t.nb.save(t.a);
      expect(t.card(t.a)).toMatchObject({ elsewhere: null, save: "saved" });
      expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\nmine, and more");
    },
  );

  it("an undo back to the saved text while a save is writing is kept, and written by the next save", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    const held = t.port.record.hold("writeText", (p) => p === t.path(t.a));
    t.nb.edit(t.a, "# Dichotomy\n\nB");
    const saving = t.nb.save(t.a);
    await held.reached;
    t.nb.edit(t.a, "# Dichotomy\n\n");
    held.release();
    await saving;
    expect(t.card(t.a)).toMatchObject({ text: "# Dichotomy\n\n", save: "unsaved" });
    await t.nb.save(t.a);
    expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\n");
    expect(t.card(t.a).save).toBe("saved");
  });
});

describe("what is read for the 30-minute rule", () => {
  it("an empty notebook (only its title) counts for nothing; it counts once it has words", async () => {
    const t = await setup();
    t.nb.setVisible(true);
    expect(recentRead(t.device.get().reads, [`space:${t.spaceId}`], t.port.time.now)).toBeNull();
    t.nb.edit("space", "# Stoicism\n\nplans");
    expect(recentRead(t.device.get().reads, [`space:${t.spaceId}`], t.port.time.now)).toMatchObject({ open: true });
  });

  it("only the note shown counts, not the others the learner opened before", async () => {
    const t = await setup();
    t.nb.setVisible(true);
    await t.nb.add(t.a);
    await t.nb.add(t.b);
    expect(recentRead(t.device.get().reads, [`idea:${t.a}`], t.port.time.now)).toMatchObject({ open: false });
    expect(recentRead(t.device.get().reads, [`idea:${t.b}`], t.port.time.now)).toMatchObject({ open: true });
  });
});

describe("keeping a sync copy saves at once", () => {
  it("Use this copy writes the note without another keystroke", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.port.record.put(`spaces/${t.spaceId}/notes/ideas/${t.a}.sync-conflict-1.md`, "# Dichotomy\n\ncopy words");
    await t.nb.refresh();
    await t.nb.keepCopy(t.a, t.card(t.a).copies[0]!.name, "replace");
    expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\ncopy words");
    expect(t.card(t.a).save).toBe("saved");
  });
});

describe("words are never lost", () => {
  it(
    "every unsaved draft is in the device folder before a checkpoint writes any, and is restored on " +
      "the next start",
    async () => {
      const t = await setup();
      await t.nb.add(t.a);
      t.nb.edit(t.a, "# Dichotomy\n\ntyped, never saved");
      t.nb.edit("space", "# Stoicism\n\nalso typed");
      const held = t.port.record.hold("writeText");
      void t.nb.saveAll();
      await held.reached;
      await t.device.flush();
      // The window went before a write landed: a new session (the window reloaded, or the app opened again) finds both.
      const reopened = (await openRecord(t.port)).space(t.spaceId);
      const again = createNotebook({
        space: reopened,
        spaceId: t.spaceId,
        device: t.device,
        now: () => t.port.time.now,
      });
      await again.refresh();
      const cards = Object.fromEntries(again.snapshot().cards.map((c) => [c.key, c]));
      expect(cards[t.a]).toMatchObject({ text: "# Dichotomy\n\ntyped, never saved", save: "unsaved" });
      expect(cards["space"]).toMatchObject({ text: "# Stoicism\n\nalso typed", save: "unsaved" });
      held.release();
    },
  );

  it("a draft in Changed elsewhere is stashed when it becomes so, and comes back as the same choice", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nmine");
    t.port.record.put(t.path(t.a), "# Dichotomy\n\ntheirs");
    await t.nb.save(t.a);
    // No call to stash: a draft that cannot be written is kept as soon as that is known.
    await t.device.flush();
    const again = createNotebook({ space: t.space, spaceId: t.spaceId, device: t.device, now: () => t.port.time.now });
    await again.refresh();
    expect(again.snapshot().cards.find((c) => c.key === t.a)).toMatchObject({
      text: "# Dichotomy\n\nmine",
      elsewhere: "# Dichotomy\n\ntheirs",
    });
  });

  it("a stash that is no longer needed is forgotten, and one whose text is already the note does nothing", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    t.nb.edit(t.a, "# Dichotomy\n\nx");
    await t.nb.saveAll();
    await t.device.flush();
    const again = createNotebook({ space: t.space, spaceId: t.spaceId, device: t.device, now: () => t.port.time.now });
    await again.refresh();
    expect(again.snapshot().cards.find((c) => c.key === t.a)).toMatchObject({
      save: "saved",
      text: "# Dichotomy\n\nx",
    });
    expect(t.port.device.paths().filter((p) => p.startsWith("drafts/"))).toEqual([]);
  });

  it(
    "a restored draft stays in the device folder until its write lands: the app may stop while it is " +
      "being written",
    async () => {
      const t = await setup();
      await t.nb.add(t.a);
      // An earlier session left a draft against the note as it still is.
      t.device.writeStash(t.spaceId, {
        [t.a]: { text: "# Dichotomy\n\nfrom last time", base: hashText("# Dichotomy\n\n") },
      });
      await t.device.flush();
      const held = t.port.record.hold("writeText", (p) => p === t.path(t.a));
      const again = createNotebook({
        space: t.space,
        spaceId: t.spaceId,
        device: t.device,
        now: () => t.port.time.now,
      });
      await again.refresh();
      await held.reached;
      await t.device.flush();
      expect(await t.device.readStash(t.spaceId)).toMatchObject({ [t.a]: { text: "# Dichotomy\n\nfrom last time" } });
      held.release();
      await again.saveAll();
      await t.device.flush();
      expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\nfrom last time");
      expect(await t.device.readStash(t.spaceId)).toEqual({});
    },
  );

  it(
    "a stashed draft whose note file is gone comes back as a rescued note, and its stash is kept until " +
      "it is written",
    async () => {
      const t = await setup();
      await t.nb.add(t.a);
      // An earlier session left a draft on the device.
      t.device.writeStash(t.spaceId, {
        [t.a]: { text: "# Dichotomy\n\ntyped, never saved", base: hashText("# Dichotomy\n\n") },
      });
      await t.device.flush();
      // A sync removes the note's file before the next start.
      t.port.record.drop(t.path(t.a));
      const again = createNotebook({
        space: t.space,
        spaceId: t.spaceId,
        device: t.device,
        now: () => t.port.time.now,
      });
      await again.refresh();
      await t.device.flush();
      expect(again.snapshot().cards.find((c) => c.key === t.a)).toMatchObject({
        kind: "removed",
        title: "Notes from Dichotomy",
        text: "# Dichotomy\n\ntyped, never saved",
        elsewhere: "",
      });
      // A third session still finds it: the refresh did not write an empty stash over it.
      const third = createNotebook({
        space: t.space,
        spaceId: t.spaceId,
        device: t.device,
        now: () => t.port.time.now,
      });
      await third.refresh();
      expect(third.snapshot().cards.find((c) => c.key === t.a)).toMatchObject({
        text: "# Dichotomy\n\ntyped, never saved",
      });
      await third.choose(t.a, "mine");
      expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\ntyped, never saved");
    },
  );
});

describe("many notes are listed once, and read only when they changed", () => {
  it("a refresh lists each folder once however many notes there are, and reads no file that is as it was", async () => {
    const t = await setup();
    for (let n = 0; n < 40; n++) {
      const idea = await t.space.outline.addIdea(t.area, { title: `Idea ${n}`, kind: "concept" });
      t.port.record.put(t.path(idea), `# Idea ${n}\n\nwords ${n}`);
    }
    await t.nb.refresh();
    expect(t.nb.snapshot().cards).toHaveLength(41);
    t.port.record.listed.length = 0;
    t.port.record.reads = 0;
    await t.nb.refresh();
    expect(
      t.port.record.listed.filter((p) => p.endsWith("/notes") || p.endsWith("/notes/ideas")).length,
    ).toBeLessThanOrEqual(4);
    expect(t.port.record.reads).toBe(0);
    // One file changed: that one is read again, and only that one.
    const [, first] = t.nb.snapshot().cards;
    t.port.record.put(t.path(first!.key), "# changed\n\nelsewhere");
    await t.nb.refresh();
    expect(t.port.record.reads).toBe(1);
    expect(t.nb.snapshot().cards[1]!.text).toBe("# changed\n\nelsewhere");
  });
});

describe("a write that succeeded but whose re-read failed", () => {
  it("shows the text that was written, and reads again before the next save", async () => {
    const t = await setup();
    await t.nb.add(t.a);
    const realRead = t.space.notes.read.bind(t.space);
    let failNext = true;
    t.space.notes.read = async (ref) => {
      if (failNext) {
        failNext = false;
        throw new Error("EIO: a hiccup");
      }
      return realRead(ref);
    };
    t.nb.edit(t.a, "# Dichotomy\n\nwritten");
    await t.nb.save(t.a);
    // It is what is on disk, so it is what the card shows; nothing is a draft or a conflict.
    expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\nwritten");
    expect(t.card(t.a)).toMatchObject({ text: "# Dichotomy\n\nwritten", save: "saved", elsewhere: null });
    // The next save reads the version first, so it is neither refused nor a false conflict.
    t.nb.edit(t.a, "# Dichotomy\n\nwritten, and more");
    await t.nb.save(t.a);
    expect(t.card(t.a)).toMatchObject({ save: "saved", elsewhere: null });
    expect(t.port.record.text(t.path(t.a))).toBe("# Dichotomy\n\nwritten, and more");
  });

  it(
    "a card that is open only because it is the default, or because the page showed it, is not read " +
      "until the learner opens it",
    async () => {
      const t = await setup();
      const book = await t.space.notes.read("space");
      await t.space.notes.write("space", "# Stoicism\n\nplans", book);
      await t.nb.add(t.a);
      await t.space.notes.write({ idea: t.a }, "# Dichotomy\n\nwords", await t.space.notes.read({ idea: t.a }));
      await t.nb.refresh();
      t.nb.show("space", { page: true });
      t.nb.setVisible(true);
      // The notebook is shown by default and has words, and the page then shows the idea's note: neither is read.
      expect(t.nb.snapshot().current).toBe("space");
      t.nb.show(t.a, { page: true });
      expect(t.nb.snapshot()).toMatchObject({ current: t.a, revealed: { key: t.a, focus: false } });
      expect(
        recentRead(t.device.get().reads, [`space:${t.spaceId}`, `idea:${t.a}`], t.port.time.now, 30 * 60_000),
      ).toBeNull();
      // The cursor in the idea's note opens it for the learner: now it is read, and the notebook still is not.
      t.nb.touch(t.a);
      expect(recentRead(t.device.get().reads, [`idea:${t.a}`], t.port.time.now, 30 * 60_000)).toMatchObject({
        open: true,
      });
      expect(recentRead(t.device.get().reads, [`space:${t.spaceId}`], t.port.time.now, 30 * 60_000)).toBeNull();
      // Picking the notebook, and typing in it, are the learner's own.
      t.nb.show("space");
      expect(t.nb.snapshot().revealed).toMatchObject({ key: "space", focus: true });
      expect(recentRead(t.device.get().reads, [`space:${t.spaceId}`], t.port.time.now, 30 * 60_000)).toMatchObject({
        open: true,
      });
    },
  );

  it(
    "the page showing the note the learner already chose leaves it theirs; the page showing another is " +
      "not read until picked",
    async () => {
      const t = await setup();
      await t.nb.add(t.a);
      await t.nb.add(t.b);
      t.nb.show(t.a);
      t.nb.setVisible(true);
      t.nb.show(t.a, { page: true });
      expect(recentRead(t.device.get().reads, [`idea:${t.a}`], t.port.time.now, 30 * 60_000)).toMatchObject({
        open: true,
      });
      t.port.time.now = 5_000;
      t.nb.show(t.b, { page: true });
      expect(recentRead(t.device.get().reads, [`idea:${t.a}`], t.port.time.now, 30 * 60_000)).toMatchObject({
        open: false,
      });
      expect(recentRead(t.device.get().reads, [`idea:${t.b}`], t.port.time.now, 30 * 60_000)).toBeNull();
      t.nb.show(t.b);
      expect(recentRead(t.device.get().reads, [`idea:${t.b}`], t.port.time.now, 30 * 60_000)).toMatchObject({
        open: true,
      });
    },
  );

  it(
    "a page that is a view of its own showing the note the learner chose in the panel shows it as the " +
      "page's: not read until touched",
    async () => {
      const t = await setup();
      await t.nb.add(t.a);
      t.nb.show(t.a);
      t.nb.setVisible(false);
      t.port.time.now = 5_000;
      t.nb.show(t.a, { page: true, anew: true });
      expect(t.nb.snapshot().revealed).toMatchObject({ key: t.a, focus: false });
      t.port.time.now = 10_000;
      t.nb.setVisible(true);
      expect(recentRead(t.device.get().reads, [`idea:${t.a}`], t.port.time.now, 30 * 60_000)).toBeNull();
      t.nb.touch(t.a);
      expect(recentRead(t.device.get().reads, [`idea:${t.a}`], t.port.time.now, 30 * 60_000)).toMatchObject({
        open: true,
      });
    },
  );
});
