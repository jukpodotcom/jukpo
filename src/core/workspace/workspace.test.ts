import { describe, expect, it } from "vitest";
import { fakePort, type FakePort } from "../testing/fake-port";
import type { AreaId, FolderId, IdeaId, SpaceId } from "../ids";
import { lessonId } from "../record/lesson-id";
import { openRecord } from "../record/record";
import { createWorkspace, type Workspace } from "./workspace";
import { createLessons } from "../study/lessons";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";
import { createTeaching } from "../teaching";
import { DEFAULT_RULES } from "../learning/rules";
import { CONTEXTS, bankReply, lessonReply, refillAnswer, refillReply } from "../teaching/fixtures";
import { settle, until } from "../../../tests/support/settle";
import { createNotesDevice, type NotesDevice } from "../notes/notes-device";
import { markerPath, markerText } from "../record/erase";
import { STRANDED_AFTER } from "../record/stranded";
import { ev, tid } from "../testing/testkit";
import { recovered, type Route } from "./route";

const titles = (w: Workspace) => w.snapshot().spaces.map((s) => s.title);
const rowNames = (w: Workspace) =>
  w
    .snapshot()
    .rows.map((r) =>
      r.kind === "folder"
        ? `[${r.folder.title}${r.folder.open ? "" : " (closed)"}]`
        : r.folder
          ? `  ${r.space.title}`
          : r.space.title,
    );
const editedFolder = (w: Workspace): FolderId => {
  const editing = w.snapshot().editing;
  if (editing?.kind !== "folder") throw new Error("no folder is being renamed");
  return editing.id;
};

/**
 * A model that answers a Space's sketch with a Space titled by what was asked for and one area, so a test can make a
 * Space by naming it.
 */
const echo = (request: { messages: readonly { content: string }[] }) => {
  const asked = /string: ("(?:[^"\\]|\\.)*")/.exec(request.messages[0]!.content);
  const title = asked ? (JSON.parse(asked[1]!) as string) : "Untitled";
  return [
    JSON.stringify({
      title,
      contexts: ["a lab", "a garden", "a classroom", "a farm", "a kitchen", "a hospital"],
      areas: [{ title: "First area", afterThis: "Say what it is." }],
    }),
  ];
};

async function started(port: FakePort = fakePort()) {
  await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
  port.models.script = echo;
  const w = createWorkspace(port);
  await w.start();
  return { w, port };
}
/** This device's notes as another window would read them (notes-device): where a Space's unsaved note text is kept. */
const notesOn = (port: FakePort): NotesDevice =>
  createNotesDevice(
    port.device,
    () => port.time.now,
    () => undefined,
  );
/** Unsaved note text kept on this device for `space`, as a closing window keeps it. */
async function keepUnsaved(port: FakePort, space: SpaceId): Promise<void> {
  const notes = notesOn(port);
  notes.writeStash(space, { space: { text: "half a thought", base: "" } });
  await notes.flush();
}
/** A Space made on the New space page, by naming what it is for (the echo model gives it that title). */
async function named(w: Workspace, title: string): Promise<SpaceId> {
  w.work.openNewSpace();
  w.work.setGoal(title);
  const made = await w.work.startNewSpace();
  if (!made) throw new Error("the Space was not made");
  return made.id;
}

describe("starting", () => {
  it("opens the record and shows no Spaces, Home selected", async () => {
    const { w } = await started();
    expect(w.snapshot()).toMatchObject({ status: "ready", route: { page: "home" }, spaces: [], rows: [] });
  });
  it("a record that will not open is a failure with a reason, and Settings still works", async () => {
    const port = fakePort({ "jukpo-record.json": "{ torn" });
    const { w } = await started(port);
    expect(w.snapshot()).toMatchObject({
      status: "failed",
      problem: "jukpo-record.json does not parse; it was left alone",
    });
    w.navigation.go({ page: "settings" });
    w.setAppearance({ theme: "dark" });
    expect(w.snapshot().route.page).toBe("settings");
    await settle();
    expect(port.device.text("appearance.json")).toContain('"dark"');
  });
  it("reads what the device folder remembers", async () => {
    const port = fakePort();
    await port.device.writeText("sidebar.json", JSON.stringify({ sort: "name-desc", width: 300 }));
    await port.device.writeText("appearance.json", JSON.stringify({ theme: "light", reduceMotion: true }));
    const { w } = await started(port);
    expect(w.snapshot().sidebar).toMatchObject({ sort: "name-desc", width: 300 });
    expect(w.snapshot().appearance).toMatchObject({ theme: "light", reduceMotion: true });
  });
});

describe("Spaces", () => {
  it(
    "a Space sketched on the New space page is saved, is in the list, opens its page, and the New space page is " +
      "gone",
    async () => {
      const { w } = await started();
      w.work.openNewSpace();
      expect(w.work.state().newSpace.open).toBe(true);
      w.work.setGoal("Chemistry");
      const made = await w.work.startNewSpace();
      const s = w.snapshot();
      expect(titles(w)).toEqual(["Chemistry"]);
      expect(s.route).toEqual({ page: "space", space: made!.id });
      expect(w.work.state().newSpace.open).toBe(false);
      const view = await w.pages.space(made!.id);
      expect(view?.state.areas.map((a) => a.title)).toEqual(["First area"]);
    },
  );
  it(
    "a Space whose page was left while it was sketched is made all the same, and the learner is not " + "moved",
    async () => {
      const { w } = await started();
      w.work.openNewSpace();
      w.work.setGoal("Chemistry");
      const made = w.work.startNewSpace();
      w.work.closeNewSpace();
      w.navigation.go({ page: "settings" });
      expect(await made).toMatchObject({ here: false });
      expect(titles(w)).toEqual(["Chemistry"]);
      expect(w.snapshot().route).toEqual({ page: "settings" });
    },
  );
  it(
    "a learner who goes elsewhere while the new Space is being listed stays there: the move after the save " + "wins",
    async () => {
      const { w } = await started();
      w.work.openNewSpace();
      w.work.setGoal("Chemistry");
      let moved = false;
      // The Space is saved, and the learner goes to Settings the moment it shows in the sidebar, before the page has
      // landed anywhere.
      w.subscribe(() => {
        if (moved || w.snapshot().spaces.length === 0) return;
        moved = true;
        w.navigation.go({ page: "settings" });
      });
      expect(await w.work.startNewSpace()).not.toBeNull();
      expect(moved).toBe(true);
      expect(w.snapshot().route).toEqual({ page: "settings" });
    },
  );
  it(
    "a learner who goes elsewhere and opens a fresh New space page while the new Space is being listed keeps that " +
      "page",
    async () => {
      const { w } = await started();
      w.work.openNewSpace();
      w.work.setGoal("Chemistry");
      let moved = false;
      w.subscribe(() => {
        if (moved || w.snapshot().spaces.length === 0) return;
        moved = true;
        w.navigation.go({ page: "settings" });
        w.work.openNewSpace();
      });
      expect(await w.work.startNewSpace()).not.toBeNull();
      expect(moved).toBe(true);
      expect(w.snapshot().route).toEqual({ page: "settings" });
      expect(w.work.state().newSpace.open).toBe(true);
    },
  );
  it("a learner who leaves the page while it sketches and comes back to it lands on the new Space", async () => {
    const { w } = await started();
    w.work.openNewSpace();
    w.work.setGoal("Chemistry");
    const made = w.work.startNewSpace();
    w.navigation.go({ page: "settings" });
    w.work.openNewSpace();
    const id = (await made)!.id;
    expect(w.snapshot().route).toEqual({ page: "space", space: id });
  });
  it(
    "a Space's page lists its bridges to ideas in other Spaces, naming the other Space, from either " + "side",
    async () => {
      const { w, port } = await started();
      const rec = await openRecord(port);
      const make = async (title: string, idea: string) => {
        const id = await rec.createSpace({ title, areas: [{ title: "Area" }] });
        const [area] = (await rec.space(id).state()).areas;
        const [i] = (await rec
          .space(id)
          .outline.batch.addIdeas(area!.id as AreaId, [{ title: idea, kind: "concept", keyPoints: ["a", "b"] }]))!;
        return { id, idea: i! };
      };
      const plants = await make("Plants", "Proton gradient");
      const cells = await make("Cells", "Proton pumps");
      const third = await make("Music", "Rhythm");
      await rec.addBridge([plants.idea, cells.idea], "Both use a gradient.");
      await rec.addBridge(
        [plants.idea, plants.idea === third.idea ? cells.idea : third.idea],
        "Not alike at all",
        "model",
      );
      await w.refresh();
      const view = (await w.pages.space(plants.id))!;
      expect(view.bridges.map((b) => [b.mine === plants.idea, b.other.title, b.other.spaceTitle, b.sentence])).toEqual(
        expect.arrayContaining([
          [true, "Proton pumps", "Cells", "Both use a gradient."],
          [true, "Rhythm", "Music", "Not alike at all"],
        ]),
      );
      const back = (await w.pages.space(cells.id))!;
      expect(back.bridges).toHaveLength(1);
      expect(back.bridges[0]).toMatchObject({
        mine: cells.idea,
        other: { idea: plants.idea, title: "Proton gradient", space: plants.id, spaceTitle: "Plants" },
      });
      // Deleting the other Space takes its bridges off the page.
      await w.archive.archive(cells.id);
      await w.archive.commit();
      expect((await w.pages.space(plants.id))!.bridges.map((b) => b.other.spaceTitle)).toEqual(["Music"]);
    },
  );
  it(
    "a refresh that finds nothing new does not move the revision; one that finds another device's change " + "does",
    async () => {
      const { w, port } = await started();
      await named(w, "A");
      const rev = w.snapshot().revision;
      await w.refresh();
      await w.refresh();
      expect(w.snapshot().revision).toBe(rev);
      const rec = await openRecord(port);
      await rec.createSpace({ title: "From elsewhere" });
      await w.refresh();
      expect(w.snapshot().revision).toBeGreaterThan(rev);
      expect(titles(w).sort()).toEqual(["A", "From elsewhere"]);
    },
  );
  it("the record's revision moves when it is read again, not while work is in progress", async () => {
    const { w } = await started();
    const before = w.snapshot().revision;
    w.work.openNewSpace();
    w.work.setGoal("x");
    expect(w.snapshot().revision).toBe(before);
    await named(w, "A");
    expect(w.snapshot().revision).toBeGreaterThan(before);
  });
  it(
    "the icon and colour are set in the record, and Home reads the Spaces newest first with today's " + "date",
    async () => {
      const { w, port } = await started();
      const a = await named(w, "A");
      port.time.now += 1000;
      const b = await named(w, "B");
      await w.spaces.setStyle(a, { icon: "leaf", colour: "sage" });
      expect(w.snapshot().spaces.find((s) => s.id === a)).toMatchObject({ icon: "leaf", colour: "sage" });
      const home = await w.pages.home();
      expect(home.spaces.map((s) => s.entry.title)).toEqual(["B", "A"]);
      expect(home.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(home.activity.reduce((n, d) => n + d.changes, 0)).toBeGreaterThan(0);
      void b;
    },
  );
  it("renaming changes the title in the record; a blank name changes nothing", async () => {
    const { w } = await started();
    const id = await named(w, "Chemistry");
    await w.spaces.rename(id, "   ");
    expect(titles(w)).toEqual(["Chemistry"]);
    expect(w.snapshot().editing).toBeNull();
  });
  it("deleting the selected Space goes Home; its row is gone, and the folder it was in stays", async () => {
    const { w } = await started();
    const id = await named(w, "Chemistry");
    w.sidebar.moveTo(id, { kind: "new", title: "Science" });
    await w.archive.archive(id);
    expect(w.snapshot()).toMatchObject({ spaces: [], route: { page: "home" } });
    expect(rowNames(w)).toEqual(["[Science]"]);
  });
  it("a failure is a notice, not a change on screen", async () => {
    const { w } = await started();
    await named(w, "A");
    await w.spaces.rename("s_zzzzzzzzzzzz" as SpaceId, "B");
    expect(w.snapshot().notice).not.toBeNull();
    expect(titles(w)).toEqual(["A"]);
    w.dismissNotice();
    expect(w.snapshot().notice).toBeNull();
  });
});

describe("the sidebar", () => {
  it("lists folders first, then the Spaces in no folder, in the sort; a closed folder hides its Spaces", async () => {
    const { w } = await started();
    const b = await named(w, "Biology");
    await named(w, "Art");
    w.sidebar.createFolder();
    const f = editedFolder(w);
    w.sidebar.renameFolder(f, "Science");
    w.sidebar.drop(b, { kind: "folder", id: f });
    expect(rowNames(w)).toEqual(["[Science]", "  Biology", "Art"]);
    w.sidebar.toggleFolder(f);
    expect(rowNames(w)).toEqual(["[Science (closed)]", "Art"]);
    w.sidebar.setSort("name-desc");
    expect(w.snapshot().sidebar.sort).toBe("name-desc");
  });
  it("a new folder opens straight into rename, as New folder, New folder 2", async () => {
    const { w } = await started();
    w.sidebar.createFolder();
    expect(w.snapshot().editing).toMatchObject({ kind: "folder" });
    w.sidebar.edit(null);
    w.sidebar.createFolder();
    expect(w.snapshot().sidebar.folders.folders.map((f) => f.title)).toEqual(["New folder", "New folder 2"]);
  });
  it("Move to… with a new name makes the folder and moves in; with none, makes New folder to rename", async () => {
    const { w } = await started();
    const id = await named(w, "Chem");
    w.sidebar.moveTo(id, { kind: "new", title: "Science" });
    expect(rowNames(w)).toEqual(["[Science]", "  Chem"]);
    expect(w.snapshot().editing).toBeNull();
    w.sidebar.moveTo(id, { kind: "new", title: null });
    expect(w.snapshot().editing).toMatchObject({ kind: "folder" });
    expect(w.snapshot().sidebar.folders.folders.map((f) => f.title)).toEqual(["Science", "New folder"]);
  });
  it("deleting a folder keeps its Spaces", async () => {
    const { w } = await started();
    const id = await named(w, "Chem");
    w.sidebar.moveTo(id, { kind: "new", title: "Science" });
    w.sidebar.deleteFolder(w.snapshot().sidebar.folders.folders[0]!.id);
    expect(rowNames(w)).toEqual(["Chem"]);
  });
  it(
    "the sort, the width (kept inside 180 to 420) and the folders are kept in the device folder, and read " + "back",
    async () => {
      const { w, port } = await started();
      await named(w, "Chem");
      w.sidebar.setSort("created-asc");
      w.sidebar.setWidth(1000);
      await settle();
      expect(JSON.parse(port.device.text("sidebar.json")!)).toMatchObject({ sort: "created-asc", width: 420 });
      w.sidebar.setWidth(333);
      await settle();
      const again = createWorkspace(port);
      await again.start();
      expect(again.snapshot().sidebar).toMatchObject({ sort: "created-asc", width: 333 });
    },
  );
});

describe("a move that failed at the start", () => {
  it("is on the snapshot until it is dismissed", async () => {
    const port = fakePort();
    port.shell.info = { ...port.shell.info, notice: "The record was not moved" };
    const { w } = await started(port);
    expect(w.snapshot().moveNotice).toBe("The record was not moved");
    w.dismissMoveNotice();
    expect(w.snapshot().moveNotice).toBeNull();
  });
  it("is null when nothing failed", async () => expect((await started()).w.snapshot().moveNotice).toBeNull());
  it(
    "Open Storage pressed while the record is still being opened lands on Storage, and the start leaves it " + "there",
    async () => {
      const port = fakePort();
      port.shell.info = { ...port.shell.info, notice: "The record was not moved" };
      await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
      // The notice is shown before the record is open: every read of the record is held until `open`.
      let open!: () => void;
      const gate = new Promise<void>((r) => (open = r));
      let reached!: () => void;
      const held = new Promise<void>((r) => (reached = r));
      const list = port.record.list.bind(port.record);
      port.record.list = async (path) => (reached(), await gate, list(path));
      const w = createWorkspace(port);
      const starting = w.start();
      await held;
      expect(w.snapshot()).toMatchObject({ status: "loading", moveNotice: "The record was not moved" });
      // What Home's Open Storage does.
      w.dismissMoveNotice();
      w.navigation.setSettingsSection("storage");
      w.navigation.go({ page: "settings" });
      open();
      await starting;
      expect(w.snapshot()).toMatchObject({
        status: "ready",
        route: { page: "settings" },
        settingsSection: "storage",
        moveNotice: null,
      });
    },
  );
});

describe("going somewhere", () => {
  it("Settings remembers its section while the window is open", async () => {
    const { w } = await started();
    expect(w.snapshot().settingsSection).toBe("appearance");
    w.navigation.go({ page: "settings" });
    w.navigation.setSettingsSection("storage");
    w.navigation.go({ page: "home" });
    w.navigation.go({ page: "settings" });
    expect(w.snapshot().settingsSection).toBe("storage");
  });
  it("opening a Space unfolds its folder; opening what is already open writes nothing", async () => {
    const { w, port } = await started();
    const id = await named(w, "Chem");
    w.sidebar.moveTo(id, { kind: "new", title: "Science" });
    const f = w.snapshot().sidebar.folders.folders[0]!.id;
    w.sidebar.toggleFolder(f);
    expect(rowNames(w)).toEqual(["[Science (closed)]"]);
    w.navigation.go({ page: "home" });
    w.navigation.open({ space: id });
    expect(rowNames(w)).toEqual(["[Science]", "  Chem"]);
    expect(w.snapshot().route).toEqual({ page: "space", space: id });
    await settle();
    const written = (await port.device.stat("sidebar.json"))!.modified;
    port.time.now += 60_000;
    w.navigation.open({ space: id });
    await settle();
    expect((await port.device.stat("sidebar.json"))!.modified).toBe(written);
  });
  it("search finds Spaces in a closed folder, with the folder in their path", async () => {
    const { w } = await started();
    const id = await named(w, "Chem");
    w.sidebar.moveTo(id, { kind: "new", title: "Science" });
    w.sidebar.toggleFolder(w.snapshot().sidebar.folders.folders[0]!.id);
    expect(
      (await w.pages.search()).filter((i) => i.group === "Spaces").map((i) => [...i.path, i.title].join(" › ")),
    ).toEqual(["Science › Chem"]);
  });
  it("a Space that another device deleted is replaced by Home on refresh", async () => {
    const port = fakePort();
    const { w } = await started(port);
    const id = await named(w, "Chem");
    const other = createWorkspace(port);
    await other.start();
    await other.archive.archive(id);
    await other.archive.commit();
    await w.refresh();
    expect(w.snapshot()).toMatchObject({ route: { page: "home" }, spaces: [] });
  });
  it(
    "a refresh publishes the Space list with where the route goes: no snapshot shows a list the route's Space has " +
      "left, even with a notice to say",
    async () => {
      const port = fakePort();
      const { w } = await started(port);
      const id = await named(w, "Chem");
      w.navigation.go({ page: "space", space: id });
      // A Space whose beginning never arrives, in a record with an erased Space: the learner is told once it has waited
      // long enough.
      const waiting = tid("s", "waiting");
      const area = ev({
        kind: "area.create",
        area: tid("a", "w"),
        space: waiting,
        pos: "i",
        title: "Left",
        afterThis: "",
        by: "learner",
      });
      port.record.put(`spaces/${waiting}/log/${tid("d", "b")}/1970-01.jsonl`, `${JSON.stringify(area)}\n`);
      port.record.put(markerPath(tid("s", "gone")), markerText(tid("s", "gone")));
      await w.refresh();
      port.time.now += STRANDED_AFTER;
      const other = createWorkspace(port);
      await other.start();
      await other.archive.archive(id);
      await other.archive.commit();
      const torn: Route[] = [];
      w.subscribe(() => {
        const s = w.snapshot();
        if (recovered(s.route, (space) => !s.spaces.some((e) => e.id === space))) torn.push(s.route);
      });
      await w.refresh();
      expect(w.snapshot()).toMatchObject({
        route: { page: "home" },
        notice: expect.stringContaining("whose beginning was deleted forever"),
      });
      expect(torn).toEqual([]);
    },
  );
  it(
    "a read asked for by a change, overtaken by a later refresh that found nothing new, still has the pages read " +
      "again",
    async () => {
      const port = fakePort();
      const { w } = await started(port);
      const id = await named(w, "Chem");
      let gated = false;
      let calls = 0;
      let open!: () => void;
      const gate = new Promise<void>((r) => (open = r));
      let reached!: () => void;
      const held = new Promise<void>((r) => (reached = r));
      const list = port.record.list.bind(port.record);
      port.record.list = async (path) => {
        const out = await list(path);
        if (path === "spaces" && gated && ++calls === 1) {
          reached();
          await gate;
        }
        return out;
      };
      const revision = w.snapshot().revision;
      gated = true;
      // A change that writes nothing the record's token covers (it is live already), then the read it asks for.
      const changed = w.archive.unarchive(id);
      await held;
      await w.refresh();
      expect(w.snapshot().revision).toBe(revision);
      open();
      await changed;
      expect(w.snapshot().revision).toBe(revision + 1);
    },
  );
  it("a refresh overtaken by a later one does not send the learner Home from a Space the later one found", async () => {
    const port = fakePort();
    const { w } = await started(port);
    await named(w, "Chem");
    const synced = await (await openRecord(port)).createSpace({ title: "Physics" });
    // Physics has not synced here yet; the first listing of the Space folder after `gated` is held until `open`.
    let hidden = true;
    let gated = false;
    let calls = 0;
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let reached!: () => void;
    const held = new Promise<void>((r) => (reached = r));
    const list = port.record.list.bind(port.record);
    port.record.list = async (path) => {
      // What is listed is the folder as it was when asked: a held listing comes back late, not fresh.
      const out = (await list(path)).filter((d) => !(path === "spaces" && hidden && d.name === synced));
      if (path === "spaces" && gated && ++calls === 1) {
        reached();
        await gate;
      }
      return out;
    };
    gated = true;
    const first = w.refresh();
    await held;
    hidden = false;
    await w.refresh();
    expect(titles(w)).toContain("Physics");
    w.navigation.go({ page: "space", space: synced });
    open();
    await first;
    expect(w.snapshot().route).toEqual({ page: "space", space: synced });
    expect(titles(w)).toContain("Physics");
  });
  it("tells subscribers of each change, and stops when they leave", async () => {
    const { w } = await started();
    let n = 0;
    const off = w.subscribe(() => n++);
    w.sidebar.setSort("name-desc");
    expect(n).toBe(1);
    off();
    w.sidebar.setSort("name-asc");
    expect(n).toBe(1);
  });
});

describe("a lesson the learner started finishes wherever they go", () => {
  /** A Space with two ideas to learn; every model call is held until `release`. */
  async function held(prepareAhead: boolean) {
    const port = fakePort();
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    const models = createModels(port.models, TASKS);
    await models.work.setSettings({ callsAtOnce: 4, prepareAhead });
    const w = createWorkspace(port, models);
    await w.start();
    const r = await openRecord(port);
    const id = await r.createSpace({ title: "Physics", areas: [{ title: "Waves" }] });
    const other = await r.createSpace({ title: "Cooking", areas: [{ title: "Heat" }] });
    const h = r.space(id);
    const area = (await h.state()).areas[0]!.id as AreaId;
    const ideas: IdeaId[] = [];
    for (const title of ["One", "Two"]) {
      const idea = await h.outline.addIdea(area, { title, kind: "concept" });
      for (const n of [1, 2, 3]) await h.outline.addKeyPoint(idea, `${title} point ${n}`);
      ideas.push(idea);
    }
    port.models.script = (request) =>
      request.task === "idea.lesson"
        ? [lessonReply()]
        : request.task === "idea.bank"
          ? [bankReply()]
          : request.task === "bank.refill"
            ? [refillAnswer(request.messages[0]!.content)]
            : ["invalid"];
    const underlying = port.models.complete.bind(port.models);
    const gates: (() => void)[] = [];
    const stops: string[] = [];
    port.models.complete = (...args) => {
      const reply = underlying(...args);
      const gate = new Promise<void>((done) => gates.push(done));
      return {
        stop: () => {
          stops.push(args[0].task);
          reply.stop();
        },
        result: gate.then(() => reply.result),
      };
    };
    const release = async () => {
      for (let i = 0; i < 40; i++) {
        while (gates.length) gates.shift()!();
        await settle();
      }
    };
    await w.refresh();
    return { w, port, r, id, other, h, ideas: ideas as [IdeaId, IdeaId], release, stops };
  }
  const lessonsOf = (port: FakePort, title: string) =>
    port.models.requests.filter((q) => q.task === "idea.lesson" && q.messages[0]!.content.includes(`Idea: "${title}"`))
      .length;
  const banksOf = (port: FakePort, title: string) =>
    port.models.requests.filter((q) => q.task === "idea.bank" && q.messages[0]!.content.includes(`${title} point 1`))
      .length;

  const PLACES = {
    "the Space's page": (t: Awaited<ReturnType<typeof held>>) => ({ page: "space", space: t.id }) as const,
    Home: () => ({ page: "home" }) as const,
    "another Space": (t: Awaited<ReturnType<typeof held>>) => ({ page: "space", space: t.other }) as const,
    "another idea": (t: Awaited<ReturnType<typeof held>>) => ({ page: "idea", space: t.id, idea: t.ideas[1] }) as const,
  };
  for (const [place, to] of Object.entries(PLACES)) {
    for (const prepareAhead of [true, false]) {
      const title =
        `Start the lesson, then ${place}, Prepare ahead ${prepareAhead ? "on" : "off"}: ` +
        "the lesson and its questions are there on return, written once";
      it(title, async () => {
        const t = await held(prepareAhead);
        const [one] = t.ideas;
        t.w.navigation.go({ page: "idea", space: t.id, idea: one });
        await until(() => t.w.study.state()?.idea === one && t.w.study.state()?.step.kind === "head");
        void t.w.study.lesson.continue();
        await until(() => lessonsOf(t.port, "One") === 1);
        expect(lessonsOf(t.port, "One")).toBe(1);
        t.w.navigation.go(to(t) as never);
        await settle();
        await t.release();
        await t.w.lessons.idle();
        const view = (await t.h.state()).areas[0]!.ideas.find((i) => i.id === one)!;
        expect(view.lesson).not.toBeNull();
        expect(view.keyPoints.every((k) => k.bank.length > 0)).toBe(true);
        expect(lessonsOf(t.port, "One")).toBe(1);
        expect(banksOf(t.port, "One")).toBe(1);
        expect(t.stops).toEqual([]);
        // Back on it: the lesson is there to read, and nothing is asked again.
        t.w.navigation.go({ page: "idea", space: t.id, idea: one });
        await until(() => t.w.study.state()?.idea === one && t.w.study.state()?.step.kind === "head");
        expect(t.w.lessons.lessonState(one)?.phase ?? "ready").toBe("ready");
        expect(lessonsOf(t.port, "One")).toBe(1);
      });
    }
  }

  it("archiving the Space stops the lesson it was writing, and nothing is written", async () => {
    const t = await held(true);
    const [one] = t.ideas;
    t.w.navigation.go({ page: "idea", space: t.id, idea: one });
    await until(() => t.w.study.state()?.step.kind === "head");
    void t.w.study.lesson.continue();
    await until(() => lessonsOf(t.port, "One") === 1);
    t.w.navigation.go({ page: "home" });
    await t.r.archiveSpace(t.id);
    await t.w.refresh();
    await until(() => t.stops.includes("idea.lesson"));
    expect(t.stops).toContain("idea.lesson");
    await t.release();
    // Nothing of it was kept: its first bank, which follows a kept lesson, was never asked for.
    expect(banksOf(t.port, "One")).toBe(0);
    expect(t.w.lessons.lessonState(one)).toBeNull();
  });
});

describe("notes", () => {
  async function withNotes(port: FakePort = fakePort(), lesson = false) {
    const { w } = await started(port);
    const id = await named(w, "Stoicism");
    const handle = (await openRecord(port)).space(id);
    const area = (await handle.state()).areas[0]!.id as AreaId;
    const idea = await handle.outline.addIdea(area, { title: "Dichotomy", kind: "concept" });
    // A kept lesson: the tutor, which works from it, is offered on the idea's page.
    if (lesson)
      await handle.teaching.setLesson(idea, {
        opener: { kind: "hook", text: "Hi" },
        cards: [{ text: "Card", keyPoints: [await handle.outline.addKeyPoint(idea, "A point")] }],
        by: { provider: "claude-code", model: "m" },
      });
    await w.refresh();
    return { w, port, id, idea };
  }

  /** The idea's page open, its session at the head, with a tutor's reply asked for. */
  async function tutorReply(t: Awaited<ReturnType<typeof withNotes>>) {
    const script = t.port.models.script;
    t.port.models.script = (r) => (r.task === "idea.explain" ? ["Think of a ring."] : script(r));
    t.w.navigation.go({ page: "idea", space: t.id, idea: t.idea as never });
    await until(() => t.w.study.state()?.step.kind === "head");
    await t.w.tutor.explain(t.id, t.idea as never);
  }

  it("the words beside a highlight that are not saved yet are written as the window closes", async () => {
    const t = await withNotes(fakePort(), true);
    const handle = (await openRecord(t.port)).space(t.id);
    const lesson = (await handle.teaching.lesson(t.idea))!;
    const h = await handle.evidence.highlight({
      idea: t.idea,
      lesson: lesson.id,
      card: lesson.cards[0]!.card,
      quote: "Card",
    });
    await t.w.refresh();
    // Typed, and the window closed before the box's pause saved it.
    t.w.study.highlights.marginNote(t.id, h, "").type("why a ring");
    await t.port.window.closing();
    expect((await handle.state()).areas[0]!.ideas[0]!.highlights[0]!.note).toBe("why a ring");
  });

  it("the panel starts closed, and its open state and width are remembered on this device", async () => {
    const { w, port } = await started();
    expect(w.snapshot()).toMatchObject({ notesOpen: false, notesWidth: 360 });
    w.notes.setOpen(true);
    w.notes.setWidth(10_000);
    expect(w.snapshot()).toMatchObject({ notesOpen: true, notesWidth: 640 });
    await settle();
    const again = createWorkspace(port);
    await again.start();
    expect(again.snapshot()).toMatchObject({ notesOpen: true, notesWidth: 640 });
  });

  it("one session per Space, kept: its drafts and open cards are there when asked for again", async () => {
    const { w, id } = await withNotes();
    const nb = w.notes.notebook(id);
    await nb.refresh();
    nb.edit("space", "# Stoicism\n\nplans");
    expect(w.notes.notebook(id)).toBe(nb);
    expect(w.notes.notebook(id).snapshot().cards[0]).toMatchObject({ text: "# Stoicism\n\nplans", save: "unsaved" });
  });

  it(
    "a tutor's reply on screen is the idea's material read: answers are practice until 30 minutes after it " + "goes",
    async () => {
      const t = await withNotes(fakePort(), true);
      const { w, port, id, idea } = t;
      expect(w.notes.recentRead(id, idea)).toBeNull();
      await tutorReply(t);
      expect(w.notes.recentRead(id, idea)).toMatchObject({ open: true });
      port.time.now += 20 * 60_000;
      expect(w.notes.recentRead(id, idea)).toMatchObject({ open: true });
      w.tutor.clear();
      port.time.now += 29 * 60_000;
      expect(w.notes.recentRead(id, idea)).not.toBeNull();
      port.time.now += 2 * 60_000;
      expect(w.notes.recentRead(id, idea)).toBeNull();
    },
  );

  it(
    "a tutor's reply the page does not offer the tutor beside (as after Explain it) is not on screen, so not " + "read",
    async () => {
      const t = await withNotes();
      await tutorReply(t);
      expect(t.w.study.state()?.tutor).toBe(false);
      expect(t.w.notes.recentRead(t.id, t.idea)).toBeNull();
    },
  );

  it(
    "sync taking the Space away from under a tutor's reply closes it: the reply is no longer on screen, so no " +
      "longer read",
    async () => {
      const t = await withNotes(fakePort(), true);
      const { w, port, id, idea } = t;
      await tutorReply(t);
      expect(w.notes.recentRead(id, idea)).toMatchObject({ open: true });
      await (await openRecord(port)).archiveSpace(id);
      await w.refresh();
      expect(w.snapshot().route).toEqual({ page: "home" });
      expect(w.notes.recentRead(id, idea)).toMatchObject({ open: false });
    },
  );

  it("a highlight is removed from the Space's page, whichever lesson it was made on", async () => {
    const { w, port, id, idea } = await withNotes();
    const handle = (await openRecord(port)).space(id);
    const h = await handle.evidence.highlight({
      idea: idea as never,
      lesson: lessonId("a".repeat(32)),
      card: "c_000000000001" as never,
      quote: "an old lesson's sentence",
    });
    // Written as by another window: this one draws it once it reads the record again.
    await w.refresh();
    expect(
      (await w.pages.space(id))!.state.areas.flatMap((a) => a.ideas).find((i) => i.id === idea)!.highlights,
    ).toHaveLength(1);
    await w.notes.removeHighlight(id, h);
    expect(
      (await w.pages.space(id))!.state.areas.flatMap((a) => a.ideas).find((i) => i.id === idea)!.highlights,
    ).toEqual([]);
  });

  it("adding a note opens the panel and brings the idea's card into view; a search for its text finds it", async () => {
    const { w, id, idea } = await withNotes();
    w.notes.setOpen(false);
    await w.notes.add(id, idea);
    expect(w.snapshot().notesOpen).toBe(true);
    const nb = w.notes.notebook(id);
    nb.edit(idea, "# Dichotomy\n\nwhat is up to us");
    await nb.save(idea);
    const found = await w.pages.searchNotes();
    expect(found).toEqual([
      expect.objectContaining({ title: "Dichotomy", body: "what is up to us", target: { space: id, note: idea } }),
    ]);
  });

  it("choosing a note result opens it on All notes, leaving the panel as it was", async () => {
    const { w, id, idea } = await withNotes();
    await w.notes.add(id, idea);
    w.navigation.go({ page: "home" });
    w.notes.setOpen(false);
    w.navigation.open({ space: id, note: idea });
    expect(w.snapshot()).toMatchObject({ route: { page: "notes", open: { space: id, note: idea } }, notesOpen: false });
  });

  it(
    "All notes reads each live Space from the one reading, in the sidebar's order, and its first-visit line is " +
      "dismissed for good",
    async () => {
      const { w, port, id } = await withNotes();
      const other = await named(w, "Aristotle");
      w.sidebar.setSort("name-asc");
      expect((await w.pages.notes())?.spaces.map((s) => s.entry.id)).toEqual([other, id]);
      expect(w.snapshot().notesPageHint).toBe(true);
      w.notes.dismissPageHint();
      expect(w.snapshot().notesPageHint).toBe(false);
      await settle();
      const again = createWorkspace(port);
      await again.start();
      expect(again.snapshot().notesPageHint).toBe(false);
    },
  );

  it("All notes asked for before the window has read the record is not read yet (null), never no notes", async () => {
    const port = fakePort();
    const id = await (await openRecord(port)).createSpace({ title: "Stoicism" });
    // The start's first listing of the Spaces is held: the record is open, the window's Space list not yet read.
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let reached!: () => void;
    const held = new Promise<void>((r) => (reached = r));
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
    const w = createWorkspace(port);
    const starting = w.start();
    await held;
    expect(w.snapshot().status).toBe("loading");
    expect(await w.pages.notes()).toBeNull();
    open();
    await starting;
    expect((await w.pages.notes())?.spaces.map((s) => s.entry.id)).toEqual([id]);
  });

  it("Start the recall opens the idea's page at practice", async () => {
    const { w, id, idea } = await withNotes();
    await w.navigation.recall(id, idea);
    expect(w.snapshot().route).toEqual({ page: "idea", space: id, idea });
  });

  it("exports the Space through the shell's fixed operation, after saving what was typed", async () => {
    const { w, port, id, idea } = await withNotes();
    await w.notes.add(id, idea);
    w.notes.notebook(id).edit(idea, "# Dichotomy\n\ntyped, not saved");
    expect(await w.notes.export({ space: id })).toBe("~/exports/Stoicism");
    const out = port.shell.exported[0]!;
    expect(out.folder).toBe("Stoicism");
    expect(out.files.map((f) => f.name)).toEqual(["space.md", "Dichotomy.md", "index.md"]);
    expect(out.files[1]!.text).toBe("# Dichotomy\n\ntyped, not saved");
  });

  it("exports one note, or every Space's notes in a folder each", async () => {
    const { w, port, id, idea } = await withNotes();
    await named(w, "Aristotle");
    await w.notes.add(id, idea);
    w.notes.notebook(id).edit(idea, "# Dichotomy\n\nup to us");
    expect(await w.notes.export({ space: id, note: idea })).toBe("~/exports/Dichotomy");
    expect(port.shell.exported[0]!.files).toEqual([{ name: "Dichotomy.md", text: "# Dichotomy\n\nup to us" }]);
    expect(await w.notes.export("everything")).toBe("~/exports/Jukpo notes");
    expect(port.shell.exported[1]!.files.map((f) => f.name).sort()).toEqual([
      "Aristotle/index.md",
      "Aristotle/space.md",
      "Stoicism/Dichotomy.md",
      "Stoicism/index.md",
      "Stoicism/space.md",
      "index.md",
    ]);
  });

  it("everything is what All notes holds: a Space held for archive's Undo is in neither", async () => {
    const { w, port, id } = await withNotes();
    const other = await named(w, "Aristotle");
    await w.archive.archive(other);
    expect((await w.pages.notes())?.spaces.map((s) => s.entry.id)).toEqual([id]);
    expect(await w.notes.export("everything")).toBe("~/exports/Jukpo notes");
    expect(port.shell.exported[0]!.files.map((f) => f.name).filter((n) => n.startsWith("Aristotle/"))).toEqual([]);
    expect(port.shell.exported[0]!.files.map((f) => f.name)).toContain("Stoicism/index.md");
  });

  it("one note asked for that is not there exports nothing, never its whole Space, and says why", async () => {
    const { w, port, id, idea } = await withNotes();
    expect(await w.notes.export({ space: id, note: idea })).toBeNull();
    expect(port.shell.exported).toEqual([]);
    expect(w.snapshot().notice).toBe("Couldn't export: that note is not there any more.");
  });

  it(
    "what was typed in a note that cannot be saved (changed on another device) stops an export that takes it, and " +
      "says which note",
    async () => {
      const { w, port, id, idea } = await withNotes();
      await w.notes.add(id, idea);
      const handle = (await openRecord(port)).space(id);
      const before = await handle.notes.read({ idea });
      w.notes.notebook(id).edit(idea, "# Dichotomy\n\nmine");
      await handle.notes.write({ idea }, "# Dichotomy\n\ntheirs", before);
      for (const scope of [{ space: id }, { space: id, note: idea }, "everything"] as const) {
        w.dismissNotice();
        expect(await w.notes.export(scope)).toBeNull();
        expect(w.snapshot().notice).toBe(
          "Couldn't export: what you typed in “Dichotomy” is not saved yet. " +
            "Save it in the notes panel, then export again.",
        );
      }
      expect(port.shell.exported).toEqual([]);
      // Only what the export takes: another note of the Space exports.
      expect(await w.notes.export({ space: id, note: "space" })).toBe("~/exports/Stoicism notebook");
    },
  );

  it(
    "a Space that sync deletes while a note has unsaved text saves the text as a Markdown file in Rescued notes, " +
      "named for the learner's day, and says so once, and the next start does not sweep it",
    async () => {
      // 23:30 UTC on 24 November is already the 25th an hour east of UTC.
      const { w, port, id } = await withNotes(fakePort({}, { now: Date.UTC(2026, 10, 24, 23, 30), utcOffset: 60 }));
      const nb = w.notes.notebook(id);
      await nb.refresh();
      nb.edit("space", "# Stoicism\n\nwords I had not saved");
      await (await openRecord(port)).archiveSpace(id);
      await w.refresh();
      await settle();
      await settle();
      expect(port.device.paths().filter((p) => p.startsWith("orphans/"))).toEqual([]);
      const kept = port.record.paths().filter((p) => p.startsWith("Rescued notes/"));
      expect(kept).toEqual(["Rescued notes/Stoicism – 2026-11-25.md"]);
      expect(port.record.text(kept[0]!)).toContain("words I had not saved");
      expect(w.snapshot().notice).toBe("Your unsaved note for “Stoicism” was saved to Rescued notes.");
      // Erasing the Space (here, or by the next start's sweep) leaves the learner's file alone.
      await (await openRecord(port)).eraseSpace(id);
      await w.refresh();
      expect(port.record.paths().filter((p) => p.startsWith("Rescued notes/"))).toEqual(kept);
      w.dismissNotice();
      await w.refresh();
      expect(w.snapshot().notice).toBeNull();
    },
  );

  it("a failed export is a notice in plain words", async () => {
    const { w, port, id } = await withNotes();
    port.shell.exportNotes = async () => {
      throw new Error("Error invoking remote method 'shell:exportNotes': Error: EACCES: Stoicism");
    };
    expect(await w.notes.export({ space: id })).toBeNull();
    expect(w.snapshot().notice).toBe("Couldn't export: no permission to write in Stoicism");
  });

  it("a cancelled picker exports nothing and is no failure", async () => {
    const { w, port, id } = await withNotes();
    port.shell.exportTo = null;
    expect(await w.notes.export({ space: id })).toBeNull();
    expect(w.snapshot().notice).toBeNull();
  });

  it(
    "says whether an idea was read lately: its own card, or the Space notebook, while open and for 30 minutes " +
      "after",
    async () => {
      const { w, port, id, idea } = await withNotes();
      expect(w.notes.recentRead(id, idea)).toBeNull();
      const nb = w.notes.notebook(id);
      await nb.refresh();
      nb.setVisible(true);
      // The notebook has only its title: nothing in it to have read.
      expect(w.notes.recentRead(id, idea)).toBeNull();
      nb.edit("space", "# Stoicism\n\nplans");
      expect(w.notes.recentRead(id, idea)).toMatchObject({ open: true });
      nb.setVisible(false);
      port.time.now += 29 * 60_000;
      expect(w.notes.recentRead(id, idea)).toMatchObject({ open: false });
      port.time.now += 2 * 60_000;
      expect(w.notes.recentRead(id, idea)).toBeNull();
    },
  );
});

describe("the big picture of a Space that has none", () => {
  const WORDS = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
  it(
    "is asked for, once and in the background, when a Space without one is opened, and exposed as " +
      "work.ensureOverview",
    async () => {
      const port = fakePort();
      await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
      // The model is not able to write it when the Space is made (a bad reply), so the Space has none.
      let able = false;
      port.models.script = (r) => (r.task === "space.overview" ? (able ? [WORDS] : ["too short"]) : echo(r));
      const w = createWorkspace(port);
      await w.start();
      const id = await named(w, "Old");
      await settle();
      expect(port.models.requests.filter((r) => r.task === "space.overview")).toHaveLength(1);
      able = true;
      w.navigation.go({ page: "space", space: id });
      w.navigation.go({ page: "space", space: id });
      for (let i = 0; i < 20; i++) await settle();
      expect(port.models.requests.filter((r) => r.task === "space.overview")).toHaveLength(2);
      w.navigation.go({ page: "space", space: id });
      for (let i = 0; i < 5; i++) await settle();
      expect(port.models.requests.filter((r) => r.task === "space.overview")).toHaveLength(2);
      expect(typeof w.work.ensureOverview).toBe("function");
    },
  );
});

describe("lesson work a Space owes is settled in the background", () => {
  /**
   * A Space with one idea whose lesson is written, and a not-taught report on it that no lesson has answered (its
   * rewrite was lost).
   */
  async function owed(port: FakePort) {
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    port.models.script = (request) =>
      request.task === "idea.lesson"
        ? [lessonReply()]
        : request.task === "idea.bank"
          ? [bankReply({ request: request.messages[0]!.content })]
          : request.task === "bank.refill"
            ? [refillReply(1, 2, true)]
            : request.task === "idea.check"
              ? ['{"ok": true}']
              : echo(request);
    const record = await openRecord(port);
    const sid = await record.createSpace({ title: "Light", areas: [{ title: "First" }] });
    const space = record.space(sid);
    await space.outline.set(sid, { contexts: CONTEXTS });
    const area = (await space.state()).areas[0]!.id;
    const idea = await space.outline.addIdea(area as AreaId, {
      title: "Capture",
      kind: "concept",
      afterThis: "Say it.",
    });
    for (const n of [1, 2, 3]) await space.outline.addKeyPoint(idea, `Key point ${n}`);
    await space.outline.set(idea, { opened: true });
    const lessons = createLessons({
      modelWork: createModels(port.models, TASKS).work,
      teaching: createTeaching(createModels(port.models, TASKS).asking),
      record: () => record,
      rules: () => DEFAULT_RULES,
      now: () => port.clock.now(),
      changed: async () => undefined,
    });
    await lessons.ensure(sid, idea);
    await lessons.idle();
    return { record, sid, space, idea };
  }
  const rewritten = (port: FakePort) => port.models.requests.filter((r) => r.task === "idea.lesson").length;
  it("a report a restart left unanswered gets its rewrite when the learner opens its Space, not at start", async () => {
    const port = fakePort();
    const o = await owed(port);
    const asked = (await o.space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank[0]!;
    await o.space.evidence.report({ what: "notTaught", idea: o.idea, question: asked.id });
    expect(rewritten(port)).toBe(1);
    const w = createWorkspace(port);
    await w.start();
    for (let i = 0; i < 10; i++) await settle();
    await w.lessons.idle();
    // A Space not opened this session has no background work.
    expect(rewritten(port)).toBe(1);
    w.navigation.go({ page: "space", space: o.sid });
    await until(() => rewritten(port) === 2);
    expect(rewritten(port)).toBe(2);
    await w.lessons.idle();
    expect((await o.space.state()).areas[0]!.ideas[0]!.complaints).toEqual([]);
  });

  it(
    "after the record changes (another device's report arriving by sync), the Space on screen is settled; nothing " +
      "owed asks no model",
    async () => {
      const port = fakePort();
      const o = await owed(port);
      const w = createWorkspace(port);
      await w.start();
      w.navigation.go({ page: "space", space: o.sid });
      await w.lessons.idle();
      await settle();
      const before = port.models.requests.length;
      // Nothing owed: refreshing asks nothing of a model.
      await w.refresh();
      await settle();
      expect(port.models.requests.length).toBe(before);
      const asked = (await o.space.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank[0]!;
      await o.space.evidence.report({ what: "notTaught", idea: o.idea, question: asked.id });
      await w.refresh();
      await until(() => rewritten(port) === 2);
      expect(rewritten(port)).toBe(2);
      await w.lessons.idle();
    },
  );

  it("a Space opened has its next New idea written ahead", async () => {
    const port = fakePort();
    const o = await owed(port);
    const area = (await o.space.state()).areas[0]!.id;
    const next = await o.space.outline.addIdea(area as AreaId, {
      title: "Next",
      kind: "concept",
      afterThis: "Say it.",
    });
    for (const n of [1, 2, 3]) await o.space.outline.addKeyPoint(next, `Key point ${n}`);
    const w = createWorkspace(port);
    await w.start();
    await w.lessons.idle();
    expect(
      port.models.requests.filter((r) => r.task === "idea.lesson" && r.messages[0]!.content.includes('Idea: "Next"')),
    ).toHaveLength(0);
    w.navigation.go({ page: "space", space: o.sid });
    await until(() =>
      port.models.requests.some((r) => r.task === "idea.lesson" && r.messages[0]!.content.includes('Idea: "Next"')),
    );
    await w.lessons.idle();
    expect((await o.space.state()).areas[0]!.ideas.find((i) => i.title === "Next")!.lesson).not.toBeNull();
  });
});

describe("starting a sitting", () => {
  /**
   * A Space with one idea ready to be learned, and every first lesson held until `release`; `writing` resolves when one
   * is asked for.
   */
  async function heldLesson() {
    const { w, port } = await started();
    const r = await openRecord(port);
    const id = await r.createSpace({ title: "Sitting", areas: [{ title: "Alpha" }] });
    const h = r.space(id);
    const area = (await h.state()).areas[0]!.id as AreaId;
    const idea = await h.outline.addIdea(area, { title: "One", kind: "concept" });
    for (const n of [1, 2, 3]) await h.outline.addKeyPoint(idea, `Point ${n}`);
    port.models.script = (request) =>
      request.task === "idea.lesson" ? [lessonReply()] : request.task === "idea.bank" ? [bankReply()] : ["invalid"];
    const underlying = port.models.complete.bind(port.models);
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    let asked!: () => void;
    const writing = new Promise<void>((done) => (asked = done));
    port.models.complete = (...args) => {
      const reply = underlying(...args);
      if (args[0].task !== "idea.lesson") return reply;
      asked();
      return { stop: reply.stop, result: held.then(() => reply.result) };
    };
    return { w, port, id, writing, release };
  }

  it(
    "opens the sitting's page before its first lesson is written: the sitting shows the lesson being " + "written",
    async () => {
      const { w, id, writing, release } = await heldLesson();
      const start = w.navigation.startSitting({ space: id });
      await writing;
      try {
        expect(w.snapshot().route).toEqual({ page: "sitting", space: id });
        expect(w.sittings.state()?.step.kind).toBe("lesson");
      } finally {
        release();
        await start;
      }
      expect(w.snapshot().route).toEqual({ page: "sitting", space: id });
    },
  );

  it(
    "a sitting left is started again when its Space is entered from outside, its page opened before its first " +
      "lesson is written",
    async () => {
      const { w, id, writing, release } = await heldLesson();
      const start = w.navigation.startSitting({ space: id });
      await writing;
      w.navigation.go({ page: "home" });
      await start;
      expect(w.sittings.state()).toBeNull();
      // A new sitting asks for its lesson again, held as the first was.
      w.navigation.go({ page: "space", space: id });
      await until(() => w.snapshot().route.page === "sitting");
      expect(w.snapshot().route).toEqual({ page: "sitting", space: id });
      expect(w.sittings.state()?.space).toBe(id);
      release();
      // From inside the Space its own page is one click away, and then it is the place.
      w.navigation.go({ page: "space", space: id });
      expect(w.snapshot().route).toEqual({ page: "space", space: id });
      w.navigation.go({ page: "home" });
      w.navigation.go({ page: "space", space: id });
      await settle();
      expect(w.snapshot().route).toEqual({ page: "space", space: id });
    },
  );

  it("a Start the learner left while it was being planned does not take them back to it", async () => {
    const { w, id, writing, release } = await heldLesson();
    const start = w.navigation.startSitting({ space: id });
    await writing;
    w.navigation.go({ page: "home" });
    release();
    await start;
    expect(w.snapshot().route).toEqual({ page: "home" });
    expect(w.sittings.state()).toBeNull();
  });
});

describe("where the learner was in each Space", () => {
  /** Two Spaces, the first with two ideas; the workspace knows them. */
  async function twoSpaces(port: FakePort = fakePort()) {
    const { w } = await started(port);
    port.models.script = (request) =>
      request.task === "idea.lesson" ? [lessonReply()] : request.task === "idea.bank" ? [bankReply()] : ["invalid"];
    const r = await openRecord(port);
    const a = await r.createSpace({ title: "Alpha", areas: [{ title: "First" }] });
    const area = (await r.space(a).state()).areas[0]!.id as AreaId;
    const one = await r.space(a).outline.addIdea(area, { title: "One", kind: "concept" });
    const two = await r.space(a).outline.addIdea(area, { title: "Two", kind: "concept" });
    const b = await r.createSpace({ title: "Beta", areas: [{ title: "Second" }] });
    await w.refresh();
    return { w, port, r, a, b, one, two };
  }
  it(
    "going into a Space from Home or another Space returns to the idea it was on; from inside, the Space's page is " +
      "one click away",
    async () => {
      const { w, a, b, one } = await twoSpaces();
      w.navigation.go({ page: "idea", space: a, idea: one });
      w.navigation.go({ page: "home" });
      w.navigation.go({ page: "space", space: b });
      expect(w.snapshot().route).toEqual({ page: "space", space: b });
      w.navigation.go({ page: "space", space: a });
      await until(() => w.snapshot().route.page === "idea");
      expect(w.snapshot().route).toEqual({ page: "idea", space: a, idea: one });
      // The breadcrumb: the Space's own page, which is then where the learner was.
      w.navigation.go({ page: "space", space: a });
      expect(w.snapshot().route).toEqual({ page: "space", space: a });
      w.navigation.go({ page: "home" });
      w.navigation.open({ space: a });
      await settle();
      expect(w.snapshot().route).toEqual({ page: "space", space: a });
      await w.lessons.idle();
    },
  );

  it("a search result that names an idea goes to it, not to where the learner was", async () => {
    const { w, a, one, two } = await twoSpaces();
    w.navigation.go({ page: "idea", space: a, idea: one });
    w.navigation.go({ page: "home" });
    w.navigation.open({ space: a, idea: two });
    expect(w.snapshot().route).toEqual({ page: "space", space: a, idea: two });
    await w.lessons.idle();
  });

  it("an idea that is gone by the time its Space is entered again lands on the Space's page", async () => {
    const { w, r, a, one } = await twoSpaces();
    w.navigation.go({ page: "idea", space: a, idea: one });
    w.navigation.go({ page: "home" });
    await r.space(a).outline.remove(one);
    await w.refresh();
    w.navigation.go({ page: "space", space: a });
    await until(() => w.snapshot().route.page !== "home");
    expect(w.snapshot().route).toEqual({ page: "space", space: a });
    await w.lessons.idle();
  });

  it("a learner who goes somewhere else while the Space is being entered stays there", async () => {
    const { w, a, one } = await twoSpaces();
    w.navigation.go({ page: "idea", space: a, idea: one });
    w.navigation.go({ page: "home" });
    w.navigation.go({ page: "space", space: a });
    w.navigation.go({ page: "settings" });
    await settle();
    await w.lessons.idle();
    expect(w.snapshot().route).toEqual({ page: "settings" });
  });

  it("a restart is a fresh session: the window starts on Home, and a Space opens on its page", async () => {
    const port = fakePort();
    const { w, a, one } = await twoSpaces(port);
    w.navigation.go({ page: "idea", space: a, idea: one });
    await w.lessons.idle();
    const again = createWorkspace(port);
    await again.start();
    expect(again.snapshot().route).toEqual({ page: "home" });
    again.navigation.go({ page: "space", space: a });
    await settle();
    expect(again.snapshot().route).toEqual({ page: "space", space: a });
    await again.lessons.idle();
  });
});

describe("archiving a Space: Undo, the Archive, Delete forever", () => {
  it(
    "archiving is held back: the Space leaves the sidebar at once, Undo brings it back, and nothing is written " +
      "meanwhile",
    async () => {
      const { w, port } = await started();
      const id = await named(w, "Chemistry");
      w.navigation.go({ page: "space", space: id });
      const appends = port.record.calls.length;
      await w.archive.archive(id);
      expect(w.snapshot()).toMatchObject({
        spaces: [],
        archive: [],
        route: { page: "home" },
        pendingArchive: { id, title: "Chemistry", seconds: 10 },
      });
      expect((await w.pages.home()).spaces).toEqual([]);
      expect(port.record.calls.length).toBe(appends);
      w.archive.undo();
      expect(titles(w)).toEqual(["Chemistry"]);
      expect(w.snapshot().pendingArchive).toBeNull();
      await w.archive.commit();
      expect(port.record.calls.length).toBe(appends);
    },
  );

  it("when the undo time is over it is in the Archive; Unarchive brings it back with its folder", async () => {
    const { w } = await started();
    const id = await named(w, "Chemistry");
    w.sidebar.moveTo(id, { kind: "new", title: "Science" });
    await w.archive.archive(id);
    await w.archive.commit();
    expect(w.snapshot().pendingArchive).toBeNull();
    expect(w.snapshot().archive.map((t) => [t.entry.title, t.unarchivable, t.daysAgo])).toEqual([
      ["Chemistry", true, 0],
    ]);
    await w.archive.unarchive(id);
    expect(w.snapshot().archive).toEqual([]);
    expect(rowNames(w)).toEqual(["[Science]", "  Chemistry"]);
  });

  it("a second archiving writes the first; closing the window writes one still undoable", async () => {
    const { w, port } = await started();
    const a = await named(w, "A");
    const b = await named(w, "B");
    await w.archive.archive(a);
    await w.archive.archive(b);
    expect(w.snapshot().archive.map((t) => t.entry.id)).toEqual([a]);
    expect(w.snapshot().pendingArchive?.id).toBe(b);
    await port.window.closing();
    expect(
      w
        .snapshot()
        .archive.map((t) => t.entry.id)
        .sort(),
    ).toEqual([a, b].sort());
  });

  it("while the archiving is written the Space stays out of the sidebar", async () => {
    const { w, port } = await started();
    const id = await named(w, "Chemistry");
    await w.archive.archive(id);
    const writing = port.record.hold("appendText");
    const committing = w.archive.commit();
    await writing.reached;
    expect(titles(w)).toEqual([]);
    writing.release();
    await committing;
    expect(titles(w)).toEqual([]);
    expect(w.snapshot().archive.map((t) => t.entry.id)).toEqual([id]);
  });

  it(
    "archivings that overlap each keep their intent: every one but the last is written, the last asked is the one " +
      "held",
    async () => {
      const { w, port } = await started();
      const a = await named(w, "A");
      const b = await named(w, "B");
      const c = await named(w, "C");
      await w.archive.archive(a);
      // B writes A's while C asks: neither B nor C is lost, and Undo is C's, the one asked last.
      const writing = port.record.hold("appendText");
      const asking = w.archive.archive(b);
      await writing.reached;
      expect(titles(w)).toEqual(["C"]);
      const last = w.archive.archive(c);
      writing.release();
      await Promise.all([asking, last]);
      expect(w.snapshot().pendingArchive?.id).toBe(c);
      expect(titles(w)).toEqual([]);
      expect(
        w
          .snapshot()
          .archive.map((t) => t.entry.id)
          .sort(),
      ).toEqual([a, b].sort());
      await port.window.closing();
      expect(
        w
          .snapshot()
          .archive.map((t) => t.entry.id)
          .sort(),
      ).toEqual([a, b, c].sort());
    },
  );

  it(
    "Delete forever erases the Space and forgets this device's folder entry, page state, unsent answers and unsaved " +
      "notes for it",
    async () => {
      const { w, port } = await started();
      const id = await named(w, "Chemistry");
      const other = await named(w, "Physics");
      w.sidebar.moveTo(id, { kind: "new", title: "Science" });
      w.spaceViews.set(id, { graph: true });
      // Unsent answers and guesses name their Space, so they are found once its folder (which said which ideas were
      // its) is gone.
      const [idea, kept] = ["i_000000000001", "i_000000000002"];
      await port.device.writeText(
        `drafts/${idea}.json`,
        JSON.stringify({ question: "q_000000000001", text: "half", space: id }),
      );
      await port.device.writeText(
        `drafts/${idea}.guess.json`,
        JSON.stringify({ lesson: "x", text: "guess", space: id }),
      );
      await keepUnsaved(port, id);
      await port.device.writeText(`orphans/notes-${id}.json`, "{}");
      await port.device.writeText(
        `drafts/${kept}.json`,
        JSON.stringify({ question: "q_000000000001", text: "mine", space: other }),
      );
      await w.archive.archive(id);
      await w.archive.commit();
      await w.archive.erase(id);
      expect(port.device.paths().filter((p) => p.includes(id) || p.includes(idea))).toEqual([]);
      expect(port.device.text(`drafts/${kept}.json`)).toContain("mine");
      expect(w.snapshot().archive).toEqual([]);
      expect(w.snapshot().notice).toBeNull();
      expect(port.record.paths().filter((p) => p.startsWith(`spaces/${id}/`))).toEqual([]);
      expect(w.snapshot().sidebar.folders.of).toEqual({});
      await w.notes.flush();
      expect(port.device.text("notes.json") ?? "").not.toContain(id);
      expect(port.device.text("sidebar.json") ?? "").not.toContain(id);
    },
  );

  it(
    "nothing in the Archive is ever erased without Delete forever, however long it stays and however often the " +
      "record is read",
    async () => {
      const port = fakePort({}, { now: Date.UTC(2026, 10, 1) });
      const { w } = await started(port);
      const id = await named(w, "Old");
      await w.archive.archive(id);
      await w.archive.commit();
      for (let day = 1; day <= 400; day += 7) {
        port.time.now += 7 * 86_400_000;
        await w.refresh();
      }
      const again = createWorkspace(port);
      await again.start();
      await again.refresh();
      expect(again.snapshot().archive.map((t) => t.entry.title)).toEqual(["Old"]);
      expect(port.record.paths().some((p) => p.startsWith(`spaces/${id}/`))).toBe(true);
      expect(port.record.calls.some((c) => c.op === "erase")).toBe(false);
    },
  );

  it(
    "a Space another device erased goes from this one when it reads the record again, folder entry and " + "all",
    async () => {
      const port = fakePort();
      const { w } = await started(port);
      const id = await named(w, "Chem");
      w.sidebar.moveTo(id, { kind: "new", title: "Science" });
      const other = await openRecord(port);
      await other.archiveSpace(id);
      await other.eraseSpace(id);
      await w.refresh();
      expect(w.snapshot()).toMatchObject({ spaces: [], archive: [] });
      expect(w.snapshot().sidebar.folders.of).toEqual({});
    },
  );

  it(
    "Delete forever takes this device's unsent answers and unsaved notes for the Space at once, even if the read " +
      "after it fails",
    async () => {
      const { w, port } = await started();
      const id = await named(w, "Chemistry");
      const idea = "i_000000000001";
      await port.device.writeText(
        `drafts/${idea}.json`,
        JSON.stringify({ question: "q_000000000001", text: "half", space: id }),
      );
      await keepUnsaved(port, id);
      await port.device.writeText(`orphans/notes-${id}.json`, "{}");
      await w.archive.archive(id);
      await w.archive.commit();
      // Once the folder is gone, the record cannot be listed: the read that follows the erasure fails.
      const erase = port.record.eraseSpace.bind(port.record);
      port.record.eraseSpace = async (space) => {
        await erase(space);
        port.record.list = async () => {
          throw new Error("the record went away");
        };
      };
      await w.archive.erase(id);
      expect(w.snapshot().notice).toBe("the record went away");
      expect(port.device.paths().filter((p) => p.includes(id) || p.includes(idea))).toEqual([]);
    },
  );

  it(
    "unsent answers and unsaved notes of a Space erased elsewhere are cleared here, even when sync took the folder " +
      "away before this device looked",
    async () => {
      const port = fakePort();
      const { w } = await started(port);
      const id = await named(w, "Chem");
      const idea = "i_000000000001";
      await port.device.writeText(
        `drafts/${idea}.json`,
        JSON.stringify({ question: "q_000000000001", text: "half", space: id }),
      );
      await keepUnsaved(port, id);
      await port.device.writeText(`orphans/notes-${id}.json`, "{}");
      await (await openRecord(port)).archiveSpace(id);
      // The folder is gone already (another device's erasure, and the sync tool's removal); this device only sees the
      // marker.
      await port.record.eraseSpace(id);
      await w.refresh();
      expect(port.device.paths().filter((p) => p.includes(id) || p.includes(idea))).toEqual([]);
    },
  );

  it(
    "a removal of what this device keeps for an erased Space that always fails is said once, and the Space list is " +
      "still read",
    async () => {
      const port = fakePort();
      const { w } = await started(port);
      const id = await named(w, "Chem");
      await port.device.writeText(
        `drafts/i_000000000001.json`,
        JSON.stringify({ question: "q_000000000001", text: "half", space: id }),
      );
      await keepUnsaved(port, id);
      await (await openRecord(port)).archiveSpace(id);
      await port.record.eraseSpace(id);
      port.device.remove = async () => {
        throw new Error("EPERM: the device folder refused");
      };
      await w.refresh();
      expect(w.snapshot().notice).toContain("the device folder refused");
      w.dismissNotice();
      await (await openRecord(port)).createSpace({ title: "Physics" });
      await w.refresh();
      await w.refresh();
      expect(titles(w)).toEqual(["Physics"]);
      expect(w.snapshot().notice).toBeNull();
      expect(await notesOn(port).readStash(id)).not.toEqual({});
    },
  );

  it(
    "a removal of what this device keeps for an erased Space that never ends does not stop the Space list being " +
      "read",
    async () => {
      const port = fakePort();
      const { w } = await started(port);
      const id = await named(w, "Chem");
      await port.device.writeText(
        `drafts/i_000000000001.json`,
        JSON.stringify({ question: "q_000000000001", text: "half", space: id }),
      );
      await (await openRecord(port)).archiveSpace(id);
      await port.record.eraseSpace(id);
      port.device.remove = () => new Promise<void>(() => undefined);
      void w.refresh();
      await (await openRecord(port)).createSpace({ title: "Physics" });
      await w.refresh();
      expect(titles(w)).toEqual(["Physics"]);
    },
  );

  it(
    "a record made by a newer Jukpo is left as it is, and so is what this device keeps for a Space erased in " + "it",
    async () => {
      const port = fakePort();
      const made = await openRecord(port);
      const id = await made.createSpace({ title: "Chem" });
      await made.archiveSpace(id);
      // Erased on another device: a valid marker, the folder gone.
      await port.record.eraseSpace(id);
      const marker = JSON.parse(port.record.text("jukpo-record.json")!) as Record<string, unknown>;
      port.record.put("jukpo-record.json", JSON.stringify({ ...marker, format: 2 }));
      const idea = "i_000000000001";
      const files = [
        `drafts/${idea}.json`,
        `drafts/${idea}.guess.json`,
        `orphans/notes-${id}.json`,
        `orphans/${id}/x.jsonl`,
      ];
      await keepUnsaved(port, id);
      await port.device.writeText(files[0]!, JSON.stringify({ question: "q_000000000001", text: "half", space: id }));
      await port.device.writeText(files[1]!, JSON.stringify({ lesson: "x", text: "guess", space: id }));
      for (const f of files.slice(2)) await port.device.writeText(f, "{}");
      const { w } = await started(port);
      await w.refresh();
      expect(w.snapshot()).toMatchObject({ status: "ready", readOnly: true });
      for (const f of files) expect(port.device.text(f)).not.toBeNull();
      expect(await notesOn(port).readStash(id)).not.toEqual({});
    },
  );
});

it(
  "turning background work on settles the owed work of every Space opened this session, not only the one on screen, " +
    "and of no other",
  async () => {
    const port = fakePort();
    await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
    port.models.script = (r) =>
      r.task === "idea.lesson" ? [lessonReply()] : r.task === "idea.bank" ? [bankReply()] : ['{"ok": true}'];
    const record = await openRecord(port);
    const id = await record.createSpace({ title: "A", areas: [{ title: "One" }] });
    const h = record.space(id);
    const i = await h.outline.addIdea((await h.state()).areas[0]!.id as AreaId, { title: "An idea", kind: "concept" });
    for (const n of [1, 2, 3]) await h.outline.addKeyPoint(i, `Key point ${n}`);
    const models = createModels(port.models, TASKS, port.device);
    // Its own models, so it takes no part in the settings changes below.
    const earlier = createModels(port.models, TASKS);
    const seed = createLessons({
      modelWork: earlier.work,
      teaching: createTeaching(earlier.asking),
      record: () => record,
      rules: () => DEFAULT_RULES,
      now: () => port.clock.now(),
      changed: async () => {},
    });
    await seed.ensure(id, i);
    await seed.idle();
    const q = (await h.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank[0]!;
    await h.evidence.report({ what: "notTaught", idea: i, question: q.id });
    await models.work.setSettings({ callsAtOnce: 4, prepareAhead: false });
    const w = createWorkspace(port, models);
    await w.start();
    await settle();
    expect(w.snapshot().route.page).toBe("home");
    const count = () => port.models.requests.filter((r) => r.task === "idea.lesson").length;
    expect(count()).toBe(1);
    // Never opened this session: turning background work on leaves it alone.
    await models.work.setSettings({ callsAtOnce: 4, prepareAhead: true });
    await settle();
    await w.lessons.idle();
    expect(count()).toBe(1);
    // Opened (with background work off), then left: turning it on again settles it, though it is not on screen.
    await models.work.setSettings({ callsAtOnce: 4, prepareAhead: false });
    w.navigation.go({ page: "space", space: id });
    await settle();
    w.navigation.go({ page: "home" });
    await settle();
    expect(count()).toBe(1);
    await models.work.setSettings({ callsAtOnce: 4, prepareAhead: true });
    await settle();
    await w.lessons.idle();
    expect(count()).toBe(2);
  },
);

it("sync recovering the window to Home leaves no Space on screen for lesson work", async () => {
  const port = fakePort();
  const r = await openRecord(port);
  const id = await r.createSpace({ title: "Archived" });
  const models = createModels(port.models, TASKS);
  const read = models.work.settings.bind(models.work);
  let seen = 0;
  models.work.settings = () => {
    seen++;
    return read();
  };
  const w = createWorkspace(port, models);
  await w.start();
  w.navigation.go({ page: "space", space: id });
  await settle();
  await r.archiveSpace(id);
  await w.refresh();
  expect(w.snapshot().route).toEqual({ page: "home" });
  seen = 0;
  // Not on screen: nothing of it is prepared ahead; it does not even look whether Prepare ahead is on.
  await w.lessons.prepare(id);
  expect(seen).toBe(0);
});

it("the Archive says how many whole days ago each Space was archived", async () => {
  const port = fakePort({}, { now: Date.UTC(2026, 10, 1, 12) });
  const { w } = await started(port);
  const id = await named(w, "Old");
  await w.archive.archive(id);
  await w.archive.commit();
  port.time.now += 365 * 86_400_000 - 1;
  await w.refresh();
  expect(w.snapshot().archive.map((t) => [t.entry.title, t.daysAgo])).toEqual([["Old", 364]]);
  port.time.now += 1;
  await w.refresh();
  expect(w.snapshot().archive.map((t) => [t.entry.title, t.daysAgo])).toEqual([["Old", 365]]);
});
