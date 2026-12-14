import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { emptyNoteState, NoteDoc, noteLinkTypes, type BlockJson } from "@jukpo/core/note-doc";
import { emptyTreeState, SpaceTree } from "@jukpo/core/space-tree";
import { afterEach, describe, expect, it } from "vitest";
import type { HighlightedText, SearchResult } from "../bridge";
import type { SqlConnection, SqlDriver } from "../client/ports";
import { openStore, type Store } from "../client/store";
import { createDesktopSqlDriver } from "./sql-driver";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

// Answers as an engine built without FTS5 does, such as the sql.js one behind Mobile's browser build.
function withoutFts5(driver: SqlDriver): SqlDriver {
  const hide = (connection: SqlConnection): SqlConnection => ({
    execute: (sql, params) => connection.execute(sql, params),
    query: async (sql, params) => (sql.includes("ENABLE_FTS5") ? [{ fts5: 0 }] : connection.query(sql, params)),
  });
  return {
    ...hide(driver),
    transaction: (fn) => driver.transaction((tx) => fn(hide(tx))),
    close: () => driver.close(),
  };
}

const engines = [
  { name: "FTS5", driver: (file: string) => createDesktopSqlDriver(file), fts: true },
  { name: "an engine without FTS5", driver: (file: string) => withoutFts5(createDesktopSqlDriver(file)), fts: false },
] as const;

const plain = (text: HighlightedText): string => text.map((part) => part.text).join("");
const marked = (text: HighlightedText): string[] => text.filter((part) => part.match).map((part) => part.text);
const titles = (results: readonly SearchResult[]): string[] => results.map((result) => plain(result.title));

const paragraph = (text: string): BlockJson => ({ type: "paragraph", content: [{ type: "text", text }] });
const mention = (noteId: string, before = "", after = ""): BlockJson => ({
  type: "paragraph",
  content: [
    ...(before ? [{ type: "text", text: before }] : []),
    { type: noteLinkTypes.mention, attrs: { note: noteId } },
    ...(after ? [{ type: "text", text: after }] : []),
  ],
});

/** The Yjs update that gives a Page with `state` this title and body. */
function editOf(state: Uint8Array, change: { title?: string; blocks?: BlockJson[] }): Uint8Array {
  const doc = new NoteDoc(state);
  const updates: Uint8Array[] = [];
  doc.onEdit((update) => updates.push(update));
  if (change.title !== undefined) doc.title = change.title;
  if (change.blocks !== undefined) doc.blocks = change.blocks;
  doc.destroy();
  const [update] = updates;
  if (update === undefined || updates.length > 1) throw new Error("Expected exactly one edit.");
  return update;
}

type Space = { store: Store; driver: SqlDriver; accountId: string; spaceId: string };

async function openSpace(driver: SqlDriver): Promise<Space> {
  const store = await openStore(driver);
  const account = await store.accounts.upsert({
    id: randomUUID(),
    serverOrigin: "https://notes.example",
    serverName: "The House",
    userId: randomUUID(),
    username: "alex",
    displayName: "Alex",
    role: "user",
  });
  const spaceId = await addSpace(store, account.id);
  return { store, driver, accountId: account.id, spaceId };
}

async function addSpace(store: Store, accountId: string): Promise<string> {
  const id = randomUUID();
  await store.spaces.create({
    id,
    accountId,
    serverOrigin: "https://notes.example",
    name: "Personal",
    color: null,
    icon: null,
  });
  return id;
}

async function writePage(
  { store, accountId, spaceId }: Space,
  page: { title: string; blocks?: BlockJson[]; parentId?: string | null; now?: number },
  inSpace = spaceId,
): Promise<string> {
  const created = await store.notes.create(accountId, inSpace, {
    title: page.title,
    parentId: page.parentId ?? null,
    now: page.now,
  });
  if (page.blocks !== undefined) {
    const update = editOf(created.state, { blocks: page.blocks });
    await store.notes.saveLocalUpdate(accountId, inSpace, created.id, update, page.now);
  }
  return created.id;
}

/** Lists a Page in the Space's tree as another Device does, before its title and body arrive. */
async function syncBlankPage({ store, spaceId }: Space, id = randomUUID()): Promise<string> {
  const remote = new SpaceTree(emptyTreeState, 4242);
  try {
    remote.edit({ type: "addNote", id, parent: null, at: 10 }, () => emptyNoteState);
    await store.notes.applyRemoteTreeUpdate(spaceId, remote.state, 100);
  } finally {
    remote.destroy();
  }
  return id;
}

async function rename({ store, accountId, spaceId }: Space, noteId: string, title: string): Promise<void> {
  const note = await store.notes.get(spaceId, noteId);
  await store.notes.saveLocalUpdate(accountId, spaceId, noteId, editOf(note?.state ?? emptyNoteState, { title }));
}

describe.each(engines)("Page search on $name", (engine) => {
  const open = async () => openSpace(engine.driver(":memory:"));

  it("ranks Pages whose title matches above Pages whose body matches, by word prefix", async () => {
    const space = await open();
    try {
      await writePage(space, { title: "Field log", blocks: [paragraph("Saw lichen on the boulders.")], now: 300 });
      await writePage(space, { title: "Lichen survey", blocks: [paragraph("Grid squares.")], now: 100 });
      await writePage(space, { title: "Unrelated", blocks: [paragraph("Lichenometry is a dating method.")], now: 200 });

      const results = await space.store.search.query(space.spaceId, "lich", 20);
      expect(titles(results)[0]).toBe("Lichen survey");
      expect(new Set(titles(results))).toEqual(new Set(["Lichen survey", "Field log", "Unrelated"]));
      expect(marked(results[0]?.title ?? [])).toEqual(["Lichen"]);

      const both = await space.store.search.query(space.spaceId, "lichen boulders", 20);
      expect(titles(both)).toEqual(["Field log"]);
      expect(marked(both[0]?.snippet ?? [])).toEqual(["lichen", "boulders"]);
      expect(await space.store.search.query(space.spaceId, "lichens", 20)).toEqual([]);
    } finally {
      await space.store.close();
    }
  });

  it("matches across case, accents, and composed or decomposed Unicode", async () => {
    const space = await open();
    try {
      await writePage(space, { title: "Café notes", blocks: [paragraph("Crème brûlée recipe")] });

      for (const query of ["cafe", "CAFÉ", "Café", "creme brulee", "BRÛL"]) {
        expect(titles(await space.store.search.query(space.spaceId, query, 20)), query).toEqual(["Café notes"]);
      }
      const [result] = await space.store.search.query(space.spaceId, "creme", 20);
      expect(marked(result?.snippet ?? [])).toEqual(["Crème"]);
    } finally {
      await space.store.close();
    }
  });

  it("reads any text as plain words, so search syntax in a query never fails", async () => {
    const space = await open();
    try {
      await writePage(space, { title: "Parser", blocks: [paragraph("foo:bar (baz) and NEAR or NOT")] });

      expect(titles(await space.store.search.query(space.spaceId, "foo:bar (baz)*", 20))).toEqual(["Parser"]);
      for (const query of ['"', '"foo', "*", "-foo", "NEAR(foo bar)", "title:foo", "foo OR", "AND", "^foo", "{", ")"]) {
        await expect(space.store.search.query(space.spaceId, query, 20), query).resolves.toBeDefined();
      }
      expect(titles(await space.store.search.query(space.spaceId, "near not", 20))).toEqual(["Parser"]);
      expect(await space.store.search.query(space.spaceId, "!!! ???", 20)).toEqual([]);
    } finally {
      await space.store.close();
    }
  });

  it("finds a Page by the titles of the Pages it links to, and follows their renames", async () => {
    const space = await open();
    try {
      const trip = await writePage(space, { title: "Alpine trip", now: 100 });
      const journal = await writePage(space, { title: "Journal", blocks: [mention(trip, "Planning the ")], now: 50 });

      const found = await space.store.search.query(space.spaceId, "alpine", 20);
      expect(titles(found)).toEqual(["Alpine trip", "Journal"]);
      expect(plain(found[1]?.snippet ?? [])).toBe("Planning the Alpine trip");

      await rename(space, trip, "Glacier hike");
      expect(titles(await space.store.search.query(space.spaceId, "glacier", 20))).toEqual(["Glacier hike", "Journal"]);
      expect(await space.store.search.query(space.spaceId, "alpine", 20)).toEqual([]);

      // A link can arrive before the Page it names; the Page's first title makes the linking Page findable.
      const later = randomUUID();
      const linking = await space.store.notes.get(space.spaceId, journal);
      await space.store.notes.saveLocalUpdate(
        space.accountId,
        space.spaceId,
        journal,
        editOf(linking?.state ?? emptyNoteState, { blocks: [mention(trip), mention(later)] }),
      );
      expect(await space.store.search.query(space.spaceId, "moraine", 20)).toEqual([]);
      await space.store.notes.applyRemoteNoteUpdate(space.spaceId, later, editOf(emptyNoteState, { title: "Moraine" }));
      expect(new Set(titles(await space.store.search.query(space.spaceId, "moraine", 20)))).toEqual(
        new Set(["Moraine", "Journal"]),
      );
    } finally {
      await space.store.close();
    }
  });

  it("leaves out deleted and erased Pages, and finds a restored one again", async () => {
    const space = await open();
    try {
      await writePage(space, { title: "Kept", blocks: [paragraph("granite")] });
      const trashed = await writePage(space, { title: "Trashed", blocks: [paragraph("granite")] });
      const erased = await writePage(space, { title: "Erased", blocks: [paragraph("granite")] });
      await writePage(space, { title: "Linker", blocks: [mention(erased, "Was ")] });
      const search = async (query: string) => titles(await space.store.search.query(space.spaceId, query, 20));

      await space.store.notes.delete(space.accountId, space.spaceId, trashed);
      await space.store.notes.markErased(space.spaceId, erased);
      expect(new Set(await search("granite"))).toEqual(new Set(["Kept"]));
      // Its title leaves the Page that linked to it, too.
      expect(await search("erased")).toEqual([]);
      expect(new Set(titles(await space.store.search.query(space.spaceId, "", 20)))).toEqual(
        new Set(["Kept", "Linker"]),
      );

      await space.store.notes.restore(space.accountId, space.spaceId, trashed);
      expect(new Set(await search("granite"))).toEqual(new Set(["Kept", "Trashed"]));
    } finally {
      await space.store.close();
    }
  });

  it("drops a linked Page's title from the Pages that link to it while it is in the Trash", async () => {
    const space = await open();
    try {
      const trip = await writePage(space, { title: "Alpine trip", now: 100 });
      await writePage(space, { title: "Journal", blocks: [mention(trip, "Planning the ")], now: 50 });
      const search = async (query: string) => titles(await space.store.search.query(space.spaceId, query, 20));
      expect(await search("alpine")).toEqual(["Alpine trip", "Journal"]);

      await space.store.notes.delete(space.accountId, space.spaceId, trip);
      expect(await search("alpine")).toEqual([]);
      const [journal] = await space.store.search.query(space.spaceId, "planning", 20);
      expect(plain(journal?.snippet ?? [])).not.toContain("Alpine");

      await space.store.notes.restore(space.accountId, space.spaceId, trip);
      expect(await search("alpine")).toEqual(["Alpine trip", "Journal"]);
    } finally {
      await space.store.close();
    }
  });

  it("folds accents only where they are accents, matching Greek, Cyrillic, Hangul, kana, and Devanagari", async () => {
    const space = await open();
    try {
      await writePage(space, { title: "Άλφα" });
      await writePage(space, { title: "ΟΣ" });
      await writePage(space, { title: "Forest", blocks: [paragraph("Ёлка stands")] });
      await writePage(space, { title: "한글" });
      await writePage(space, { title: "がっこう" });
      await writePage(space, { title: "कला" });
      await writePage(space, { title: "किला" });
      const search = async (query: string) => space.store.search.query(space.spaceId, query, 20);

      for (const query of ["αλφα", "ΑΛΦΑ", "Άλφα", "άλ"]) {
        const found = await search(query);
        expect(titles(found), query).toEqual(["Άλφα"]);
        expect(marked(found[0]?.title ?? []), query).toEqual(["Άλφα"]);
      }
      for (const query of ["οσ", "ος", "ΟΣ"]) {
        const found = await search(query);
        expect(titles(found), query).toEqual(["ΟΣ"]);
        expect(marked(found[0]?.title ?? []), query).toEqual(["ΟΣ"]);
      }
      for (const query of ["елка", "ЁЛКА", "ёлка"]) {
        const found = await search(query);
        expect(titles(found), query).toEqual(["Forest"]);
        expect(marked(found[0]?.snippet ?? []), query).toEqual(["Ёлка"]);
      }
      expect(await search("하")).toEqual([]);
      expect(titles(await search("한"))).toEqual(["한글"]);
      expect(await search("か")).toEqual([]);
      expect(titles(await search("が"))).toEqual(["がっこう"]);
      expect(await search("कु")).toEqual([]);
      expect(titles(await search("कि"))).toEqual(["किला"]);
      expect(new Set(titles(await search("क")))).toEqual(new Set(["कला", "किला"]));
    } finally {
      await space.store.close();
    }
  });

  it("ranks a long title match above a body that repeats the word", async () => {
    const space = await open();
    try {
      const longTitle = `${"Notes from the field season about rocks and ".repeat(2)}more words still on basalt`;
      expect(longTitle.split(" ")).toHaveLength(21);
      await writePage(space, { title: longTitle, blocks: [paragraph("Nothing here.")], now: 100 });
      await writePage(space, { title: "Rocks", blocks: [paragraph("basalt basalt basalt basalt")], now: 300 });

      expect(titles(await space.store.search.query(space.spaceId, "basalt", 20))).toEqual([longTitle, "Rocks"]);
    } finally {
      await space.store.close();
    }
  });

  it("keeps every word of a long query, and matches nothing past 500 characters", async () => {
    const space = await open();
    try {
      const words = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa";
      await writePage(space, { title: "Alphabet", blocks: [paragraph(words)] });
      await writePage(space, { title: "Café", blocks: [paragraph("A short note")] });
      const search = async (query: string) => titles(await space.store.search.query(space.spaceId, query, 20));

      expect(await search(words)).toEqual(["Alphabet"]);
      expect(await search(`${words} quebec`)).toEqual([]);
      expect(await search(`${words} alpha`)).toEqual(["Alphabet"]);

      const variants = "cafe café CAFÉ Café cafè CAFÈ cafë CAFË cafê CAFÊ cafē CAFĒ cafĕ CAFĔ cafė CAFĖ";
      expect(variants.split(" ")).toHaveLength(16);
      expect(await search(variants)).toEqual(["Café"]);
      expect(await search(`${variants} short`)).toEqual(["Café"]);
      expect(await search(`${variants} zebra`)).toEqual([]);

      // Cutting the 501-character query to 500 would leave "br", which "bravo" matches.
      const fits = `${"alpha ".repeat(83)}br`;
      expect(fits).toHaveLength(500);
      expect(await search(fits)).toEqual(["Alphabet"]);
      expect(await search(`${fits}a`)).toEqual([]);
    } finally {
      await space.store.close();
    }
  });

  it("finds a Page with a blank title by the word it is listed under", async () => {
    const space = await open();
    try {
      await writePage(space, { title: "", blocks: [paragraph("Loose thoughts")] });
      await writePage(space, { title: "Untitled plan" });
      await writePage(space, { title: "Other" });

      const found = await space.store.search.query(space.spaceId, "untitled", 20);
      expect(new Set(titles(found))).toEqual(new Set(["Untitled", "Untitled plan"]));
      for (const result of found) expect(marked(result.title)).toEqual(["Untitled"]);
      expect(titles(await space.store.search.query(space.spaceId, "untitled loose", 20))).toEqual(["Untitled"]);
      expect(titles(await space.store.search.query(space.spaceId, "", 20))).toContain("Untitled");
    } finally {
      await space.store.close();
    }
  });

  it("finds a Page synced before its title, and the Pages that link to it, as Untitled until its title arrives", async () => {
    const space = await open();
    try {
      const stub = randomUUID();
      await writePage(space, { title: "Journal", blocks: [mention(stub, "See ")] });
      expect(await space.store.search.query(space.spaceId, "untitled", 20)).toEqual([]);

      await syncBlankPage(space, stub);
      const found = await space.store.search.query(space.spaceId, "untitled", 20);
      expect(titles(found)).toEqual(["Untitled", "Journal"]);
      expect(marked(found[0]?.title ?? [])).toEqual(["Untitled"]);
      expect(plain(found[1]?.snippet ?? [])).toBe("See Untitled");
      expect(marked(found[1]?.snippet ?? [])).toEqual(["Untitled"]);

      await space.store.notes.applyRemoteNoteUpdate(space.spaceId, stub, editOf(emptyNoteState, { title: "Moraine" }));
      expect(await space.store.search.query(space.spaceId, "untitled", 20)).toEqual([]);
      expect(titles(await space.store.search.query(space.spaceId, "moraine", 20))).toEqual(["Moraine", "Journal"]);
    } finally {
      await space.store.close();
    }
  });

  it("splits words at symbols newer than the engine and folds letters as FTS5 does, marking what it finds", async () => {
    const space = await open();
    try {
      await writePage(space, { title: "🧪Lab notes", blocks: [paragraph("🥑avocado toast 🦄🤖🦀crab")] });
      await writePage(space, {
        title: "Budget",
        blocks: [paragraph("₺250 rent, ₽80 and ₿1 for \u2066Dana\u2069today")],
      });
      await writePage(space, { title: "Sieve", blocks: [paragraph("10 µm mesh at ϑ angle")] });
      await writePage(space, { title: "Old print", blocks: [paragraph("ſugar and ẛpice")] });
      const search = (query: string) => space.store.search.query(space.spaceId, query, 20);

      const expectations: [query: string, title: string, marks: string[]][] = [
        ["lab", "🧪Lab notes", ["Lab"]],
        ["avocado", "🧪Lab notes", ["avocado"]],
        ["crab", "🧪Lab notes", ["crab"]],
        ["250", "Budget", ["250"]],
        ["80", "Budget", ["80"]],
        ["dana today", "Budget", ["Dana", "today"]],
        ["μm", "Sieve", ["µm"]],
        ["µm", "Sieve", ["µm"]],
        ["θ", "Sieve", ["ϑ"]],
        ["sugar", "Old print", ["ſugar"]],
        ["ſugar", "Old print", ["ſugar"]],
        ["spice", "Old print", ["ẛpice"]],
      ];
      for (const [query, title, marks] of expectations) {
        const found = await search(query);
        expect(titles(found), query).toEqual([title]);
        const [result] = found;
        expect([...marked(result?.title ?? []), ...marked(result?.snippet ?? [])], query).toEqual(marks);
      }
    } finally {
      await space.store.close();
    }
  });

  it("ranks a Page that repeats a word above one that holds it once", async () => {
    const space = await open();
    try {
      await writePage(space, { title: "Lichen lichen lichen", now: 100 });
      await writePage(space, { title: "Recent lichen", now: 300 });

      expect(titles(await space.store.search.query(space.spaceId, "lichen", 1))).toEqual(["Lichen lichen lichen"]);
      expect(titles(await space.store.search.query(space.spaceId, "lichen", 20))).toEqual([
        "Lichen lichen lichen",
        "Recent lichen",
      ]);
    } finally {
      await space.store.close();
    }
  });

  it("keeps each Space's Pages to that Space", async () => {
    const space = await open();
    try {
      const other = await addSpace(space.store, space.accountId);
      await writePage(space, { title: "Ours", blocks: [paragraph("shared word")] });
      await writePage(space, { title: "Theirs", blocks: [paragraph("shared word")] }, other);

      expect(titles(await space.store.search.query(space.spaceId, "shared", 20))).toEqual(["Ours"]);
      expect(titles(await space.store.search.query(other, "shared", 20))).toEqual(["Theirs"]);
      expect(titles(await space.store.search.query(other, "", 20))).toEqual(["Theirs"]);
    } finally {
      await space.store.close();
    }
  });

  it("lists recent Pages for a blank query, newest first, with their Folders and no snippet", async () => {
    const space = await open();
    try {
      const outer = await space.store.folders.create(space.accountId, space.spaceId, { name: "Field" });
      const inner = await space.store.folders.create(space.accountId, space.spaceId, {
        name: "2026",
        parentId: outer.id,
      });
      await writePage(space, { title: "Oldest", now: 100 });
      await writePage(space, { title: "Newest", parentId: inner.id, now: 300 });
      await writePage(space, { title: "Middle", now: 200 });

      const recent = await space.store.search.query(space.spaceId, "   ", 2);
      expect(titles(recent)).toEqual(["Newest", "Middle"]);
      expect(recent[0]).toMatchObject({ folderPath: ["Field", "2026"], snippet: [], icon: null, updatedAt: 300 });
      expect(recent[0]?.title).toEqual([{ text: "Newest", match: false }]);
      expect(recent[1]?.folderPath).toEqual([]);
    } finally {
      await space.store.close();
    }
  });

  it("returns a snippet around the first match, marking each matched word", async () => {
    const space = await open();
    try {
      const filler = "Lorem ipsum dolor sit amet consectetur ".repeat(6);
      await writePage(space, {
        title: "Long",
        blocks: [paragraph(`${filler}the quartz vein runs north.`), paragraph(filler)],
      });
      await writePage(space, { title: "Quartz", blocks: [paragraph("Opening line."), paragraph("Second line.")] });

      const [long] = await space.store.search.query(space.spaceId, "vein", 20);
      const snippet = long?.snippet ?? [];
      expect(snippet[0]).toEqual({ text: "…", match: false });
      expect(snippet.at(-1)).toEqual({ text: "…", match: false });
      expect(marked(snippet)).toEqual(["vein"]);
      expect(plain(snippet)).toContain("the quartz vein runs north.");

      const titleOnly = await space.store.search.query(space.spaceId, "quartz", 20);
      expect(titles(titleOnly)).toEqual(["Quartz", "Long"]);
      expect(plain(titleOnly[0]?.snippet ?? [])).toBe("Opening line. · Second line.");
    } finally {
      await space.store.close();
    }
  });

  it("never cuts a character in half, nor marks a word cut at the snippet's start, and marks long words", async () => {
    const space = await open();
    try {
      for (const lead of ["", "x", "xy", "xyz"]) {
        const body = `${lead}${"😀".repeat(40)}.quartz!${"😀".repeat(120)}`;
        await writePage(space, { title: `Emoji ${lead.length}`, blocks: [paragraph(body)] });
      }
      const emoji = await space.store.search.query(space.spaceId, "quartz", 20);
      expect(emoji).toHaveLength(4);
      for (const result of emoji) {
        expect(plain(result.snippet).isWellFormed()).toBe(true);
        expect(marked(result.snippet)).toEqual(["quartz"]);
      }

      // The window opens inside a word that only contains the term; only the real match is marked.
      await writePage(space, {
        title: "Cut",
        blocks: [paragraph(`${"x".repeat(30)}lichen${"x".repeat(41)}-lichen and more`)],
      });
      const [cut] = await space.store.search.query(space.spaceId, "lichen", 20);
      expect(cut?.snippet[0]).toEqual({ text: "…", match: false });
      expect(plain(cut?.snippet ?? [])).toMatch(/^…lichenx/);
      expect(marked(cut?.snippet ?? [])).toEqual(["lichen"]);

      const token = `basalt${"q".repeat(184)}`;
      await writePage(space, { title: "Token", blocks: [paragraph(`Start ${token} end`)] });
      const [long] = await space.store.search.query(space.spaceId, "basalt", 20);
      const [shown] = marked(long?.snippet ?? []);
      expect(shown?.startsWith("basaltqqq")).toBe(true);
      expect(token.startsWith(shown ?? "-")).toBe(true);
    } finally {
      await space.store.close();
    }
  });

  it("drops a removed Space's Pages from the index", async () => {
    const space = await open();
    try {
      await writePage(space, { title: "Gone soon", blocks: [paragraph("basalt")] });
      await space.store.spaces.detachAccount(space.accountId, space.spaceId);
      expect(await space.driver.query(`select * from note_search`)).toEqual([]);
      if (engine.fts) {
        expect(await space.driver.query(`select rowid from notes_fts where notes_fts match 'basalt'`)).toEqual([]);
        await space.driver.execute(`insert into notes_fts (notes_fts, rank) values ('integrity-check', 1)`);
      }
    } finally {
      await space.store.close();
    }
  });

  it("indexes every stored Page when a version 3 database upgrades", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "jukpo-search-"));
    dirs.push(dir);
    const file = path.join(dir, "jukpo.sqlite");
    const first = await openSpace(engine.driver(file));
    const trip = await writePage(first, { title: "Alpine trip" });
    await writePage(first, { title: "Journal", blocks: [mention(trip, "Off on the "), paragraph("Pack crampons")] });
    await syncBlankPage(first);
    await first.store.close();

    const downgrade = createDesktopSqlDriver(file);
    for (const statement of [
      "drop trigger if exists note_search_after_insert",
      "drop trigger if exists note_search_after_update",
      "drop trigger if exists note_search_after_delete",
      "drop table if exists notes_fts",
      "drop table note_search",
      "pragma user_version = 3",
    ]) {
      await downgrade.execute(statement);
    }
    await downgrade.close();

    const store = await openStore(engine.driver(file));
    try {
      expect(titles(await store.search.query(first.spaceId, "crampons", 20))).toEqual(["Journal"]);
      expect(titles(await store.search.query(first.spaceId, "alpine", 20))).toEqual(["Alpine trip", "Journal"]);
      const [blank] = await store.search.query(first.spaceId, "untitled", 20);
      expect(marked(blank?.title ?? [])).toEqual(["Untitled"]);
    } finally {
      await store.close();
    }
  });

  it("recovers after a transient failure on the first FTS5 table probe", async () => {
    const inner = engine.driver(":memory:");
    let failOnce = true;
    const flaky: SqlDriver = {
      execute: (sql, params) => inner.execute(sql, params),
      query: (sql, params) => {
        if (failOnce && sql.includes("sqlite_master") && sql.includes("notes_fts")) {
          failOnce = false;
          return Promise.reject(new Error("SQLITE_BUSY"));
        }
        return inner.query(sql, params);
      },
      transaction: (fn) => inner.transaction(fn),
      close: () => inner.close(),
    };
    const space = await openSpace(flaky);
    try {
      await writePage(space, { title: "Quartz ridge" });
      await expect(space.store.search.query(space.spaceId, "quartz", 20)).rejects.toThrow("SQLITE_BUSY");
      expect(titles(await space.store.search.query(space.spaceId, "quartz", 20))).toEqual(["Quartz ridge"]);
    } finally {
      await space.store.close();
    }
  });

  it("scopes search and recent pages to a folder subtree before applying the result limit", async () => {
    const space = await openSpace(engine.driver(":memory:"));
    try {
      const folder = await space.store.folders.create(space.accountId, space.spaceId, { name: "Fieldwork" });
      const nested = await space.store.folders.create(space.accountId, space.spaceId, {
        parentId: folder.id,
        name: "Samples",
      });
      await writePage(space, { parentId: nested.id, title: "Target", blocks: [paragraph("budget notes")] });
      for (let i = 0; i < 5; i++) {
        await writePage(space, { title: `Budget ${i}`, blocks: [paragraph("budget")] });
      }

      expect(titles(await space.store.search.query(space.spaceId, "budget", 2, folder.id))).toEqual(["Target"]);
      expect(titles(await space.store.search.query(space.spaceId, "", 2, folder.id))).toEqual(["Target"]);
      expect(titles(await space.store.search.query(space.spaceId, "budget", 2, "missing-folder"))).toEqual([]);
    } finally {
      await space.store.close();
    }
  });
});
