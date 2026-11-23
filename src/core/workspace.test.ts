import { describe, expect, it } from "vitest";
import { fakePort, type FakePort } from "./fake-port";
import type { FolderId, SpaceId } from "./ids";
import { createWorkspace, type Workspace } from "./workspace";

const titles = (w: Workspace) => w.snapshot().spaces.map((s) => s.title);
const rowNames = (w: Workspace) => w.snapshot().rows.map((r) => (r.kind === "folder" ? `[${r.folder.title}${r.folder.open ? "" : " (closed)"}]` : r.folder ? `  ${r.space.title}` : r.space.title));
const editedFolder = (w: Workspace): FolderId => {
  const editing = w.snapshot().editing;
  if (editing?.kind !== "folder") throw new Error("no folder is being renamed");
  return editing.id;
};
const settle = () => new Promise((r) => setTimeout(r, 0));

async function started(port: FakePort = fakePort()) {
  const w = createWorkspace(port);
  await w.start();
  return { w, port };
}
async function named(w: Workspace, title: string): Promise<SpaceId> {
  await w.createSpace();
  const route = w.snapshot().route;
  if (route.page !== "space") throw new Error("not on a Space");
  await w.renameSpace(route.space, title);
  return route.space;
}

describe("starting", () => {
  it("opens the record and shows no Spaces, Home selected", async () => {
    const { w } = await started();
    expect(w.snapshot()).toMatchObject({ status: "ready", route: { page: "home" }, spaces: [], rows: [] });
  });
  it("a record that will not open is a failure with a reason, and Settings still works", async () => {
    const port = fakePort({ "jukpo-record.json": "{ torn" });
    const { w } = await started(port);
    expect(w.snapshot()).toMatchObject({ status: "failed", problem: expect.stringContaining("damaged") });
    w.go({ page: "settings" });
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
  it("a new Space is New space, then New space 2, opens, and is being renamed", async () => {
    const { w } = await started();
    await w.createSpace();
    await w.createSpace();
    expect(titles(w)).toEqual(["New space", "New space 2"]);
    const s = w.snapshot();
    expect(s.route).toMatchObject({ page: "space" });
    expect(s.editing).toMatchObject({ kind: "space" });
  });
  it("renaming changes the title in the record; a blank name changes nothing", async () => {
    const { w } = await started();
    const id = await named(w, "Chemistry");
    await w.renameSpace(id, "   ");
    expect(titles(w)).toEqual(["Chemistry"]);
    expect(w.snapshot().editing).toBeNull();
  });
  it("deleting the selected Space goes Home; its row is gone, and the folder it was in stays", async () => {
    const { w } = await started();
    const id = await named(w, "Chemistry");
    w.moveTo(id, { kind: "new", title: "Science" });
    await w.deleteSpace(id);
    expect(w.snapshot()).toMatchObject({ spaces: [], route: { page: "home" } });
    expect(rowNames(w)).toEqual(["[Science]"]);
  });
  it("a failure is a notice, not a change on screen", async () => {
    const { w } = await started();
    await named(w, "A");
    await w.renameSpace("s_zzzzzzzzzzzz" as SpaceId, "B");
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
    w.createFolder();
    const f = editedFolder(w);
    w.renameFolder(f, "Science");
    w.drop(b, { kind: "folder", id: f });
    expect(rowNames(w)).toEqual(["[Science]", "  Biology", "Art"]);
    w.toggleFolder(f);
    expect(rowNames(w)).toEqual(["[Science (closed)]", "Art"]);
    w.setSort("name-desc");
    expect(w.snapshot().sidebar.sort).toBe("name-desc");
  });
  it("a new folder opens straight into rename, as New folder, New folder 2", async () => {
    const { w } = await started();
    w.createFolder();
    expect(w.snapshot().editing).toMatchObject({ kind: "folder" });
    w.edit(null);
    w.createFolder();
    expect(w.snapshot().sidebar.folders.folders.map((f) => f.title)).toEqual(["New folder", "New folder 2"]);
  });
  it("Move to… with a new name makes the folder and moves in; with none, makes New folder to rename", async () => {
    const { w } = await started();
    const id = await named(w, "Chem");
    w.moveTo(id, { kind: "new", title: "Science" });
    expect(rowNames(w)).toEqual(["[Science]", "  Chem"]);
    expect(w.snapshot().editing).toBeNull();
    w.moveTo(id, { kind: "new", title: null });
    expect(w.snapshot().editing).toMatchObject({ kind: "folder" });
    expect(w.snapshot().sidebar.folders.folders.map((f) => f.title)).toEqual(["Science", "New folder"]);
  });
  it("deleting a folder keeps its Spaces", async () => {
    const { w } = await started();
    const id = await named(w, "Chem");
    w.moveTo(id, { kind: "new", title: "Science" });
    w.deleteFolder(w.snapshot().sidebar.folders.folders[0]!.id);
    expect(rowNames(w)).toEqual(["Chem"]);
  });
  it("the sort, the width (kept inside 180 to 420) and the folders are kept in the device folder, and read back", async () => {
    const { w, port } = await started();
    await named(w, "Chem");
    w.setSort("created-asc");
    w.setWidth(1000);
    await settle();
    expect(JSON.parse(port.device.text("sidebar.json")!)).toMatchObject({ sort: "created-asc", width: 420 });
    w.setWidth(333);
    await settle();
    const again = createWorkspace(port);
    await again.start();
    expect(again.snapshot().sidebar).toMatchObject({ sort: "created-asc", width: 333 });
  });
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
});

describe("going somewhere", () => {
  it("Settings remembers its section while the window is open", async () => {
    const { w } = await started();
    expect(w.snapshot().settingsSection).toBe("appearance");
    w.go({ page: "settings" });
    w.setSettingsSection("storage");
    w.go({ page: "home" });
    w.go({ page: "settings" });
    expect(w.snapshot().settingsSection).toBe("storage");
  });
  it("opening a Space unfolds its folder; opening what is already open writes nothing", async () => {
    const { w, port } = await started();
    const id = await named(w, "Chem");
    w.moveTo(id, { kind: "new", title: "Science" });
    const f = w.snapshot().sidebar.folders.folders[0]!.id;
    w.toggleFolder(f);
    expect(rowNames(w)).toEqual(["[Science (closed)]"]);
    w.go({ page: "home" });
    w.open({ space: id });
    expect(rowNames(w)).toEqual(["[Science]", "  Chem"]);
    expect(w.snapshot().route).toEqual({ page: "space", space: id });
    await settle();
    const written = (await port.device.stat("sidebar.json"))!.modified;
    port.time.now += 60_000;
    w.open({ space: id });
    await settle();
    expect((await port.device.stat("sidebar.json"))!.modified).toBe(written);
  });
  it("search finds Spaces in a closed folder, with the folder in their path", async () => {
    const { w } = await started();
    const id = await named(w, "Chem");
    w.moveTo(id, { kind: "new", title: "Science" });
    w.toggleFolder(w.snapshot().sidebar.folders.folders[0]!.id);
    expect((await w.searchIndex()).map((i) => [...i.path, i.title].join(" › "))).toEqual(["Science › Chem"]);
  });
  it("a Space that another device deleted is replaced by Home on refresh", async () => {
    const port = fakePort();
    const { w } = await started(port);
    const id = await named(w, "Chem");
    const other = createWorkspace(port);
    await other.start();
    await other.deleteSpace(id);
    await w.refresh();
    expect(w.snapshot()).toMatchObject({ route: { page: "home" }, spaces: [] });
  });
  it("tells subscribers of each change, and stops when they leave", async () => {
    const { w } = await started();
    let n = 0;
    const off = w.subscribe(() => n++);
    w.setSort("name-desc");
    expect(n).toBe(1);
    off();
    w.setSort("name-asc");
    expect(n).toBe(1);
  });
});
