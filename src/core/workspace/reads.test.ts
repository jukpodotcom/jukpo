/**
 * How much of the record one refresh reads: the window's refresh (the focus, the minute's tick) and what the page on screen
 * reads again for it, counted as the port's calls. A Space is read when its log folder is listed; each Space is read once
 * per refresh, whatever the page, and the counts are pinned so a second reading cannot come back unnoticed. (A Space whose
 * logs changed is read once more for its activity's days, which are kept only until they change.)
 */
import { beforeAll, describe, expect, it } from "vitest";
import { fakePort, type FakePort } from "../testing/fake-port";
import type { IdeaId, SpaceId } from "../ids";
import { openRecord } from "../record/record";
import { createWorkspace, type Workspace } from "./workspace";
import { whenIconsLoaded } from "../look/style";

beforeAll(() => whenIconsLoaded());

/** A record of `n` Spaces, each with an area, two ideas and a key point, and a bridge between the first two. */
async function recordOf(n: number): Promise<{ port: FakePort; ids: SpaceId[] }> {
  const port = fakePort({}, { now: Date.UTC(2026, 10, 1) });
  const record = await openRecord(port);
  const ids: SpaceId[] = [];
  const ideas: IdeaId[] = [];
  for (let i = 0; i < n; i++) {
    const id = await record.createSpace({ title: `Space ${i}` });
    const space = record.space(id);
    const area = await space.addArea({ title: "Area" });
    const idea = await space.addIdea(area, { title: `Idea ${i}`, kind: "concept" });
    await space.addIdea(area, { title: `Other ${i}`, kind: "concept" });
    await space.addKeyPoint(idea, "A key point");
    ids.push(id);
    ideas.push(idea);
  }
  if (n > 1) await record.addBridge([ideas[0]!, ideas[1]!], "They meet");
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
  return { spaceReads: lists.filter((p) => /^spaces\/[^/]+\/log$/.test(p)).length, lists: lists.length, readTexts: port.record.reads - reads };
}

async function opened(n: number): Promise<{ w: Workspace; port: FakePort; ids: SpaceId[] }> {
  const { port, ids } = await recordOf(n);
  const w = createWorkspace(port);
  await w.start();
  return { w, port, ids };
}

/** The minute's tick: a new minute counts as new, so the page on screen reads again. */
const tick = (port: FakePort) => (port.time.now += 60_000);

const home = async (w: Workspace) => {
  await w.refresh();
  await Promise.all([w.readHome(), w.sittings.chosen()]);
};
const spacePage = async (w: Workspace, id: SpaceId) => {
  await w.refresh();
  await Promise.all([w.readSpace(id), w.readActivity(id), w.sittings.chosen(id)]);
};
const search = async (w: Workspace) => {
  await w.refresh();
  await Promise.all([w.readHome(), w.sittings.chosen(), w.searchIndex(), w.searchNotes()]);
};

/**
 * Listings per refresh, by number of Spaces: each Space's log folder and its one device's folder, then the record's own
 * (the Spaces' folder, the erased markers, the bridges' log); search lists each Space's notes too. Before one reading was
 * shared, Home's refresh read each Space fourteen times (700 log listings for 50 Spaces), a Space's page twelve, search seventeen.
 */
const PINNED: Record<number, { onHome: Count; onSpace: Count; searching: Count }> = {
  1: { onHome: { spaceReads: 1, lists: 6, readTexts: 0 }, onSpace: { spaceReads: 1, lists: 6, readTexts: 0 }, searching: { spaceReads: 1, lists: 9, readTexts: 0 } },
  20: { onHome: { spaceReads: 20, lists: 45, readTexts: 0 }, onSpace: { spaceReads: 20, lists: 45, readTexts: 0 }, searching: { spaceReads: 20, lists: 105, readTexts: 0 } },
  50: { onHome: { spaceReads: 50, lists: 105, readTexts: 0 }, onSpace: { spaceReads: 50, lists: 105, readTexts: 0 }, searching: { spaceReads: 50, lists: 255, readTexts: 0 } },
};

describe("one refresh reads each Space once", () => {
  for (const n of [1, 20, 50]) {
    it(`with ${n} Space${n === 1 ? "" : "s"}, on Home, on a Space's page and with search open`, async () => {
      const { w, port, ids } = await opened(n);
      // What is kept until the logs change (the activity's days) is read once, at the first.
      await home(w);
      tick(port);
      const onHome = await counted(port, () => home(w));
      w.go({ page: "space", space: ids[0]! });
      await spacePage(w, ids[0]!);
      tick(port);
      const onSpace = await counted(port, () => spacePage(w, ids[0]!));
      w.go({ page: "home" });
      await home(w);
      tick(port);
      const searching = await counted(port, () => search(w));
      expect({ onHome, onSpace, searching }).toEqual(PINNED[n]);
    }, 60_000);
  }

  it("what another device changed is drawn after the next refresh, and only the file it wrote is read", async () => {
    const { w, port, ids } = await opened(20);
    await home(w);
    const other = fakePort({}, { record: port.record, now: port.time.now, seed: 2, machine: "machine-2" });
    const theirs = await openRecord(other);
    await theirs.space(ids[3]!).set(ids[3]!, { title: "Renamed elsewhere" });
    expect((await w.readHome()).spaces.some((s) => s.state.title === "Renamed elsewhere")).toBe(false);
    let drawn: Awaited<ReturnType<Workspace["readHome"]>> | null = null;
    const count = await counted(port, async () => {
      await w.refresh();
      drawn = await w.readHome();
    });
    expect(drawn!.spaces.find((s) => s.entry.id === ids[3])).toMatchObject({ entry: { title: "Renamed elsewhere" }, state: { title: "Renamed elsewhere" } });
    expect(w.snapshot().spaces.find((s) => s.id === ids[3])?.title).toBe("Renamed elsewhere");
    // The other device's folder is new to this Space's log: one more listing, and its one file read. The changed Space's days
    // for the activity grid are worked out again from its logs (they are kept only until the logs change): its log folder,
    // its two devices' folders and their two files, once.
    expect(count).toEqual({ spaceReads: 21, lists: 49, readTexts: 3 });
  });
});
