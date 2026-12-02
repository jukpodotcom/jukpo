/**
 * How much of the record one refresh reads: the window's refresh (the focus, the minute's tick) and what the page on
 * screen reads again for it, counted as the port's calls. A Space is read when its log folder is listed; each Space is
 * read once per refresh, whatever the page, and the counts are pinned so a second reading cannot come back unnoticed.
 * (A Space whose logs changed is read once more for its activity's days, which are kept only until they change.)
 */
import { describe, expect, it } from "vitest";
import { fakePort, type FakePort } from "../testing/fake-port";
import type { IdeaId, SpaceId } from "../ids";
import { openRecord } from "../record/record";
import { createWorkspace, type Workspace } from "./workspace";

/**
 * A record of `n` Spaces, each with an area, two ideas and a key point, and a bridge between the first two. With
 * `split`, the last is split in two (its successors read its logs) and one successor is written to (it has a log of its
 * own).
 */
async function recordOf(n: number, split = false): Promise<{ port: FakePort; ids: SpaceId[] }> {
  const port = fakePort({}, { now: Date.UTC(2026, 10, 1) });
  const record = await openRecord(port);
  const ids: SpaceId[] = [];
  const ideas: IdeaId[] = [];
  for (let i = 0; i < n; i++) {
    const id = await record.createSpace({ title: `Space ${i}` });
    const space = record.space(id);
    const area = await space.outline.addArea({ title: "Area" });
    const idea = await space.outline.addIdea(area, { title: `Idea ${i}`, kind: "concept" });
    await space.outline.addIdea(area, { title: `Other ${i}`, kind: "concept" });
    await space.outline.addKeyPoint(idea, "A key point");
    ids.push(id);
    ideas.push(idea);
  }
  if (n > 1) await record.addBridge([ideas[0]!, ideas[1]!], "They meet");
  if (split) {
    const source = ids[ids.length - 1]!;
    const space = record.space(source);
    const [first] = (await space.state()).areas.filter((a) => a.id !== "unsorted");
    const second = await space.outline.addArea({ title: "Second area" });
    await space.outline.addIdea(second, { title: "Second idea", kind: "concept" });
    const parts = await record.splitSpace(source, [
      { title: "Part one", areas: [first!.id as never] },
      { title: "Part two", areas: [second] },
    ]);
    await record
      .space(parts[0]!)
      .outline.addIdea(first!.id as never, { title: "Written after the split", kind: "concept" });
    ids.push(...parts);
  }
  return { port, ids };
}

interface Count {
  /** Listings of a Space's log folder: how many times a Space was read. */
  spaceReads: number;
  lists: number;
  readTexts: number;
}

/** What `run` asks of the record's files. */
async function counted(port: FakePort, run: () => Promise<unknown>): Promise<Count> {
  const listed = port.record.listed.length;
  const reads = port.record.reads;
  await run();
  const lists = port.record.listed.slice(listed);
  return {
    spaceReads: lists.filter((p) => /^spaces\/[^/]+\/log$/.test(p)).length,
    lists: lists.length,
    readTexts: port.record.reads - reads,
  };
}

async function opened(n: number, split = false): Promise<{ w: Workspace; port: FakePort; ids: SpaceId[] }> {
  const { port, ids } = await recordOf(n, split);
  const w = createWorkspace(port);
  await w.start();
  return { w, port, ids };
}

/** Holds the next listing of the Spaces' folder (a read of the record, before it reads anything) until `release`. */
function holdListing(port: FakePort): { reached: Promise<void>; release(): void } {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let reached!: () => void;
  const at = new Promise<void>((r) => (reached = r));
  const list = port.record.list.bind(port.record);
  let holding = true;
  port.record.list = async (path) => {
    if (path === "spaces" && holding) {
      holding = false;
      reached();
      await gate;
    }
    return list(path);
  };
  return { reached: at, release };
}

/** The minute's tick: a new minute counts as new, so the page on screen reads again. */
const tick = (port: FakePort) => (port.time.now += 60_000);

const home = async (w: Workspace) => {
  await w.refresh();
  await w.pages.home();
};
const spacePage = async (w: Workspace, id: SpaceId) => {
  await w.refresh();
  await Promise.all([w.pages.space(id), w.pages.activity(id), w.sittings.chosen(id)]);
};
const search = async (w: Workspace) => {
  await w.refresh();
  await Promise.all([w.pages.home(), w.pages.search(), w.pages.searchNotes()]);
};
/**
 * All notes: the Spaces from the reading, and every Space's notebook read again with the refresh (notes are files the
 * token does not cover).
 */
const notesPage = async (w: Workspace, ids: readonly SpaceId[]) => {
  for (const id of ids) w.notes.notebook(id);
  await w.refresh();
  await w.pages.notes();
};

/**
 * Listings per refresh, by number of Spaces: each Space's log folder and its one device's folder, then the record's own
 * (the Spaces' folder, the erased markers, the bridges' log); search and All notes (every Space's notebook) list each
 * Space's notes too, from the same reading. Before one reading was shared, Home's refresh read each Space fourteen
 * times (700 log listings for 50 Spaces), a Space's page twelve, search seventeen.
 */
const PINNED: Record<number, { onHome: Count; onSpace: Count; searching: Count; onNotes: Count }> = {
  1: {
    onHome: { spaceReads: 1, lists: 6, readTexts: 0 },
    onSpace: { spaceReads: 1, lists: 6, readTexts: 0 },
    searching: { spaceReads: 1, lists: 9, readTexts: 0 },
    onNotes: { spaceReads: 1, lists: 9, readTexts: 0 },
  },
  20: {
    onHome: { spaceReads: 20, lists: 45, readTexts: 0 },
    onSpace: { spaceReads: 20, lists: 45, readTexts: 0 },
    searching: { spaceReads: 20, lists: 105, readTexts: 0 },
    onNotes: { spaceReads: 20, lists: 105, readTexts: 0 },
  },
  50: {
    onHome: { spaceReads: 50, lists: 105, readTexts: 0 },
    onSpace: { spaceReads: 50, lists: 105, readTexts: 0 },
    searching: { spaceReads: 50, lists: 255, readTexts: 0 },
    onNotes: { spaceReads: 50, lists: 255, readTexts: 0 },
  },
};

describe("one refresh reads each Space once", () => {
  for (const n of [1, 20, 50]) {
    it(`with ${n} Space${n === 1 ? "" : "s"}, on Home, on a Space's page and with search open`, async () => {
      const { w, port, ids } = await opened(n);
      // What is kept until the logs change (the activity's days) is read once, at the first.
      await home(w);
      tick(port);
      const onHome = await counted(port, () => home(w));
      w.navigation.go({ page: "space", space: ids[0]! });
      await spacePage(w, ids[0]!);
      tick(port);
      const onSpace = await counted(port, () => spacePage(w, ids[0]!));
      w.navigation.go({ page: "home" });
      await home(w);
      tick(port);
      const searching = await counted(port, () => search(w));
      w.navigation.go({ page: "notes" });
      await notesPage(w, ids);
      tick(port);
      const onNotes = await counted(port, () => notesPage(w, ids));
      expect({ onHome, onSpace, searching, onNotes }).toEqual(PINNED[n]);
    }, 60_000);
  }

  it("what another device changed is drawn after the next refresh, and only the file it wrote is read", async () => {
    const { w, port, ids } = await opened(20);
    await home(w);
    const other = fakePort({}, { record: port.record, now: port.time.now, seed: 2, machine: "machine-2" });
    const theirs = await openRecord(other);
    await theirs.space(ids[3]!).outline.set(ids[3]!, { title: "Renamed elsewhere" });
    expect((await w.pages.home()).spaces.some((s) => s.state.title === "Renamed elsewhere")).toBe(false);
    let drawn: Awaited<ReturnType<Workspace["pages"]["home"]>> | null = null;
    const count = await counted(port, async () => {
      await w.refresh();
      drawn = await w.pages.home();
    });
    expect(drawn!.spaces.find((s) => s.entry.id === ids[3])).toMatchObject({
      entry: { title: "Renamed elsewhere" },
      state: { title: "Renamed elsewhere" },
    });
    expect(w.snapshot().spaces.find((s) => s.id === ids[3])?.title).toBe("Renamed elsewhere");
    // The other device's folder is new to this Space's log: one more listing, and its one file read. The changed
    // Space's days for the activity grid are worked out again from its logs (they are kept only until the logs change):
    // its log folder, its two devices' folders and their two files, once.
    expect(count).toEqual({ spaceReads: 21, lists: 49, readTexts: 3 });
  });

  it("a split Space and its parts: each scope is read once, its lineage's logs with it", async () => {
    const { w, port, ids } = await opened(20, true);
    const parts = ids.slice(-2);
    await home(w);
    tick(port);
    const onHome = await counted(port, () => home(w));
    w.navigation.go({ page: "space", space: parts[0]! });
    await spacePage(w, parts[0]!);
    tick(port);
    const onSpace = await counted(port, () => spacePage(w, parts[0]!));
    w.navigation.go({ page: "home" });
    await home(w);
    tick(port);
    const searching = await counted(port, () => search(w));
    // 19 Spaces once, and the three of the split (the source and its two parts) each read with the lineage's logs it
    // folds: 3 x 3. Search's notes of the parts copy what the split left them from the source's notes, two files read.
    expect({ onHome, onSpace, searching }).toEqual({
      onHome: { spaceReads: 28, lists: 58, readTexts: 0 },
      onSpace: { spaceReads: 28, lists: 58, readTexts: 0 },
      searching: { spaceReads: 28, lists: 123, readTexts: 2 },
    });
  });

  it("what this window wrote is drawn before the read it asks for has finished", async () => {
    const { w, port, ids } = await opened(3);
    await home(w);
    // The read the rename asks for is held at its listing of the Spaces, before it reads anything.
    const held = holdListing(port);
    const renamed = w.spaces.rename(ids[1]!, "Renamed here");
    await held.reached;
    const onPage = await counted(port, async () =>
      expect((await w.pages.space(ids[1]!))?.state.title).toBe("Renamed here"),
    );
    const onHome = await counted(port, async () =>
      expect((await w.pages.home()).spaces.find((s) => s.entry.id === ids[1])?.state.title).toBe("Renamed here"),
    );
    // Nothing is read from disk for it; Home's grid works out the renamed Space's days again (its logs changed): its
    // log folder, the folder of the device that made it, which is this one (reopened, it keeps its id), and its one
    // file.
    expect({ onPage, onHome }).toEqual({
      onPage: { spaceReads: 0, lists: 0, readTexts: 0 },
      onHome: { spaceReads: 1, lists: 2, readTexts: 1 },
    });
    held.release();
    await renamed;
    expect(w.snapshot().spaces.find((s) => s.id === ids[1])?.title).toBe("Renamed here");
  });

  it("what is drawn before the first reading is shown shares one reading", async () => {
    const { port, ids } = await recordOf(20);
    // Made by a newer Jukpo, so the answers left waiting are not looked for at the start: what is counted is only what
    // is drawn.
    const marker = JSON.parse((await port.record.readText("jukpo-record.json"))!) as Record<string, unknown>;
    port.record.put("jukpo-record.json", JSON.stringify({ ...marker, format: 2 }));
    const w = createWorkspace(port);
    // The start's reading is held at its listing of the Spaces while Home and a Space's grid ask.
    const held = holdListing(port);
    const starting = w.start();
    await held.reached;
    const count = await counted(port, () => Promise.all([w.pages.home(), w.pages.activity(ids[0]!), w.pages.home()]));
    // One reading for them all: each Space once (its one file read), and once more for its activity's days, worked out
    // the first time they are asked; the marker read once.
    expect(count).toEqual({ spaceReads: 40, lists: 84, readTexts: 41 });
    held.release();
    await starting;
    expect(w.snapshot().spaces).toHaveLength(20);
  });
});
