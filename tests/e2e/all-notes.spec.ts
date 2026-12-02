/**
 * All notes, the page under Home that holds every note: the list (by Space, Recent, the Space filter, ideas without
 * notes), a note open with the panel's editor, Quote, the recall-due cover, search (its own and the window's),
 * Ctrl+Shift+F, export, the empty page and a narrow window.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { noteEditor, notesScene, openAllNotes, pane, row, type Scene } from "../support/notes-page";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";
import { openPlus, space, windowUp } from "../support/ui";

/** The device's notes file; nothing written yet reads as nothing read. */
const notesJson = async (home: string) =>
  JSON.parse(await readFile(join(home, "notes.json"), "utf8").catch(() => '{"reads":{}}')) as {
    reads: Record<string, unknown>;
    pageHintDismissed?: boolean;
  };

test(
  "the list: by Space with the notebook " +
    "first and ideas under their areas, " +
    "Recent, the Space filter, and the " +
    "first visit's line, " +
    "dismissed for good",
  async () => {
    let scene!: Scene;
    const launched = await launch({ before: async (home) => void (scene = await notesScene(home)) });
    try {
      const win = await launched.app.firstWindow();
      await openAllNotes(win);
      await expect(
        win.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name: "All notes" }),
      ).toHaveAttribute("aria-current", "page");
      // The first visit says what the page is, beside the panel.
      await expect(win.getByTestId("notes-page-hint")).toContainText("This page holds every note");
      const hashing = win.getByRole("group", { name: "Hashing", exact: true });
      await expect(hashing.getByTestId("note-row").first()).toContainText("Space notebook");
      await expect(hashing.getByRole("group", { name: "Partitioning" }).getByTestId("note-row")).toHaveText([
        /Ring/,
        /Vnodes/,
      ]);
      await expect(hashing.getByTestId("without-notes")).toContainText("Ideas without notes (1)");
      // Ring's recall is due: its row says so and covers its first line.
      await expect(row(win, "Ring").getByTestId("due-chip")).toHaveText("Due");
      await expect(row(win, "Ring").locator("[data-covered]")).toContainText("My words about the ring.");
      await expect(row(win, "Vnodes").getByTestId("due-chip")).toHaveCount(0);

      // Recent: every written note, newest first, under its day.
      await win.getByRole("radio", { name: "Recent" }).click();
      await expect(win.getByRole("group", { name: "Today" }).getByTestId("note-row")).toHaveCount(3);
      await expect(win.getByRole("group", { name: "Last 7 days" }).getByTestId("note-row")).toHaveText([/Dichotomy/]);
      // The filter keeps one Space.
      await win.getByTestId("notes-filter").click();
      await win.getByRole("menuitemradio", { name: "Stoicism" }).click();
      await expect(win.getByTestId("note-row")).toHaveText([/Dichotomy/]);
      await win.getByRole("radio", { name: "By Space" }).click();
      await expect(win.getByTestId("notes-space")).toHaveCount(1);
      await expect(win.getByTestId("note-row")).toHaveText([/Space notebook/, /Dichotomy/]);

      await win.getByTestId("notes-page-hint").getByRole("button", { name: "Dismiss" }).click();
      await expect(win.getByTestId("notes-page-hint")).toHaveCount(0);
      await expect.poll(async () => (await notesJson(launched.home)).pageHintDismissed).toBe(true);
      void scene;
    } finally {
      await launched.close();
    }
  },
);

test(
  "a note opens with the panel's " +
    "editor, counts as " +
    "read, saves what is " +
    "typed; Quote puts a highlight at " +
    "the cursor; Start a note; Open idea",
  async () => {
    let scene!: Scene;
    const launched = await launch({ before: async (home) => void (scene = await notesScene(home)) });
    try {
      const win = await launched.app.firstWindow();
      await openAllNotes(win);
      await row(win, "Vnodes").click();
      // The test's window is a narrower one: the breadcrumb leaves the Space out.
      await expect(pane(win).getByTestId("note-crumbs")).toHaveText("Partitioning›Vnodes");
      await expect(noteEditor(win)).toBeFocused();
      // Opened by the learner: read now, as the panel's rule says.
      await expect
        .poll(async () => Object.keys((await notesJson(launched.home)).reads))
        .toContain(`idea:${scene.vnodes}`);
      await expect(pane(win).getByTestId("note-highlights")).toContainText("Highlights from the lesson (2)");
      await expect(pane(win).getByTestId("kept").first()).toContainText("Lesson · card 2");

      await win.keyboard.press("ControlOrMeta+End");
      await win.keyboard.type(" Weighted too.");
      await expect(pane(win).getByTestId("note-status")).toHaveText("Saved");
      await expect(row(win, "Vnodes")).toContainText("Small arcs smooth the load. Weighted too.");
      // Quote: the passage, with its card, on lines of its own where the cursor was.
      await pane(win).getByRole("button", { name: "Quote into note: Weights follow capacity" }).click();
      await expect(pane(win).getByTestId("note-status")).toHaveText("Saved");
      const file = join(launched.home, "record", "spaces", scene.hashing, "notes", "ideas", `${scene.vnodes}.md`);
      await expect
        .poll(() => readFile(file, "utf8"))
        .toBe(
          "# Vnodes\n\n" +
            "Small arcs smooth " +
            "the load. Weighted too.\n" +
            "\n> Weights follow capacity\n" +
            ">\n> — Lesson · card 3\n\n",
        );

      // An idea without a note: started in place, and shown, ready to type in.
      await win.getByTestId("without-notes").first().getByRole("button", { name: "Ideas without notes (1)" }).click();
      await win.getByRole("button", { name: "Start a note: Spread" }).click();
      await expect(row(win, "Spread")).toHaveAttribute("aria-current", "true");
      await expect(pane(win).getByTestId("note-crumbs")).toContainText("Spread");
      await expect(noteEditor(win)).toBeFocused();

      // Open idea goes the other way: the idea's page, with the panel for its note.
      await row(win, "Vnodes").click();
      await pane(win).getByTestId("open-idea").click();
      await expect(win.getByTestId("idea-head")).toBeVisible();
    } finally {
      await launched.close();
    }
  },
);

test(
  "a due note is covered: Start " +
    "the recall opens the idea at " +
    "its question; " +
    "Show notes counts " +
    "as reading and uncovers it",
  async () => {
    let scene!: Scene;
    const launched = await launch({ before: async (home) => void (scene = await notesScene(home)) });
    try {
      const win = await launched.app.firstWindow();
      await openAllNotes(win);
      // The Space notebook, the page's pick (so not read, which would uncover Ring), lists Ring's highlight covered:
      // its words are not read out, Quote's name included.
      await expect(pane(win).getByTestId("note-crumbs")).toContainText("Space notebook");
      await expect(pane(win).getByRole("group", { name: "Ring" }).locator("[data-covered]")).toContainText("few move");
      await expect(pane(win).getByRole("button", { name: /few move/ })).toHaveCount(0);
      await expect(
        pane(win).getByRole("group", { name: "Ring" }).getByRole("button", { name: "Quote into note", exact: true }),
      ).toBeDisabled();
      await row(win, "Ring").click();
      await expect(pane(win).getByTestId("due-cover")).toContainText("Recall due — answer first");
      await expect(pane(win).getByTestId("level-chip")).toHaveText("Recall due");
      await expect(pane(win).getByTestId("note-scroll")).toHaveAttribute("inert", "");
      // Not read while covered.
      expect(Object.keys((await notesJson(launched.home)).reads)).not.toContain(`idea:${scene.ring}`);
      // Start the recall opens the idea at its question, which reads nothing: back on the page, Ring is still covered.
      await pane(win).getByRole("button", { name: "Start the recall" }).click();
      await expect(win.getByTestId("idea-head")).toBeVisible();
      await expect(win.getByText(/Which moves when a node joins/)).toBeVisible();
      await win.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name: "All notes" }).click();
      await row(win, "Ring").click();
      await expect(pane(win).getByTestId("due-cover")).toBeVisible();
      await pane(win).getByRole("button", { name: "Show notes" }).click();
      await expect(pane(win).getByTestId("due-cover")).toHaveCount(0);
      await expect
        .poll(async () => Object.keys((await notesJson(launched.home)).reads))
        .toContain(`idea:${scene.ring}`);
      // Read now, so an answer is practice: nothing is covered any more, and the panel's line says why.
      await expect(row(win, "Ring").getByTestId("due-chip")).toHaveCount(0);
      await expect(pane(win).getByTestId("practice-hint")).toContainText("practice for the next 30 minutes");
    } finally {
      await launched.close();
    }
  },
);

test(
  "search: grouped by note, " +
    "the lines and highlights " +
    "that hold it, a due one covered; Ctrl+Shift+F " +
    "from anywhere; Ctrl+F stays find in the " +
    "note; the window's search opens a note here",
  async () => {
    let scene!: Scene;
    const launched = await launch({ before: async (home) => void (scene = await notesScene(home)) });
    try {
      const win = await launched.app.firstWindow();
      await windowUp(win);
      // The window has read the record (its Spaces are listed): All notes opened before then says "No notes yet" for a
      // moment, its search not there, and what is typed is lost.
      await expect(space(win, "Hashing")).toBeVisible();
      // Ctrl+Shift+F from Home: All notes, with the cursor in its search.
      await win.keyboard.press("ControlOrMeta+Shift+F");
      await expect(win.getByTestId("notes-search")).toBeFocused();
      await win.keyboard.type("quorum");
      await expect(win.getByTestId("notes-found")).toHaveText("2 matches in 2 notes, 1 of them in highlights");
      const results = win.getByRole("list", { name: "Search results" }).getByTestId("note-row");
      await expect(results).toHaveText([/Space notebook.*quorum/, /Vnodes.*A quorum of vnodes/]);
      // A list of items, each a button holding only phrasing content, in the region named for the list.
      await expect(
        win
          .getByRole("region", { name: "Note list" })
          .getByRole("list", { name: "Search results" })
          .getByRole("listitem"),
      ).toHaveCount(2);
      await expect(win.getByTestId("note-row").locator("div, p, ul, li")).toHaveCount(0);
      await expect(results.nth(1).getByTestId("notes-match").locator("mark")).toHaveText("quorum");
      // A due note's matches are covered.
      await win.getByTestId("notes-search").fill("few move");
      await expect(results).toHaveText([/Ring/]);
      await expect(results.first().locator("[data-covered]")).toContainText("few move");
      await win.getByTestId("notes-search").fill("arcs");
      await results.first().click();
      await expect(pane(win).getByTestId("note-crumbs")).toContainText("Vnodes");
      // Ctrl+F in the note is the editor's find.
      await noteEditor(win).click();
      await win.keyboard.press("ControlOrMeta+f");
      await expect(pane(win).getByRole("textbox", { name: "Find in note" })).toBeFocused();
      await win.keyboard.press("Escape");
      // Ctrl+Shift+F on the page goes back to its search.
      await noteEditor(win).click();
      await win.keyboard.press("ControlOrMeta+Shift+F");
      await expect(win.getByTestId("notes-search")).toBeFocused();

      // The window's search finds a note and opens it here.
      await win.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name: "Home" }).click();
      await win.keyboard.press("ControlOrMeta+k");
      // A due idea's note is found there too, its snippet covered and not read out, as on this page.
      await win.getByRole("combobox", { name: "Search Spaces, areas and ideas" }).fill("words about");
      const ringHit = win.getByRole("group", { name: "Notes" }).getByRole("option");
      await expect(ringHit).toHaveCount(1);
      await expect(ringHit.getByTestId("note-snippet")).toHaveAttribute("data-covered", "true");
      await expect(ringHit.getByTestId("note-snippet")).toHaveAttribute("aria-hidden", "true");
      await expect(ringHit).not.toHaveAccessibleName(/words about/);
      await win.getByRole("combobox", { name: "Search Spaces, areas and ideas" }).fill("up to us");
      await expect(
        win.getByRole("group", { name: "Notes" }).getByRole("option").getByTestId("note-snippet"),
      ).not.toHaveAttribute("data-covered");
      await expect(win.getByRole("group", { name: "Notes" }).getByRole("option")).toContainText("Stoicism › Dichotomy");
      await win.keyboard.press("Enter");
      await expect(win.getByTestId("notes-page-title")).toHaveText("All notes");
      await expect(pane(win).getByTestId("note-crumbs")).toContainText("Dichotomy");
      await expect(row(win, "Dichotomy")).toHaveAttribute("aria-current", "true");
      // The cursor is in it, though the editor was loaded before: closing the search leaves the focus the note took.
      await expect(noteEditor(win)).toBeFocused();
      void scene;
    } finally {
      await launched.close();
    }
  },
);

test(
  "Ctrl+Shift+F puts the cursor " +
    "in the search once: Tab " +
    "away at once and what is " +
    "typed next does " +
    "not land there",
  async () => {
    const launched = await launch({ before: async (home) => void (await notesScene(home)) });
    try {
      const win = await launched.app.firstWindow();
      await windowUp(win);
      await expect(space(win, "Hashing")).toBeVisible();
      await win.keyboard.press("ControlOrMeta+Shift+F");
      const search = win.getByTestId("notes-search");
      await expect(search).toBeFocused();
      await win.keyboard.press("Tab");
      await expect(search).not.toBeFocused();
      // Typed slowly, over the moments the page settles in: none of it may be taken back into the search.
      await win.keyboard.type("quorum", { delay: 80 });
      await expect(search).toHaveValue("");
      await expect(search).not.toBeFocused();
    } finally {
      await launched.close();
    }
  },
);

test(
  "Ctrl+Shift+F over the New " +
    "space page opened from All " +
    "notes shows All notes again, " +
    "with the cursor in its search",
  async () => {
    const launched = await launch({ before: async (home) => void (await notesScene(home)) });
    try {
      const win = await launched.app.firstWindow();
      await windowUp(win);
      await expect(space(win, "Hashing")).toBeVisible();
      await openAllNotes(win);
      await openPlus(win, "New space");
      await expect(win.getByRole("region", { name: "New space" })).toBeVisible();
      await win.keyboard.press("ControlOrMeta+Shift+F");
      await expect(win.getByTestId("notes-search")).toBeFocused();
    } finally {
      await launched.close();
    }
  },
);

test(
  "Ctrl+Shift+F on All notes with " +
    "nothing written " +
    "is spent there: " +
    "a later visit, once there are " +
    "notes, leaves the focus alone",
  async () => {
    const launched = await launch({
      before: (home) => seed(home, async (s) => void (await s.space("Stoicism", { Control: ["Dichotomy"] }))),
    });
    try {
      const win = await launched.app.firstWindow();
      await windowUp(win);
      await expect(space(win, "Stoicism")).toBeVisible();
      const nav = win.getByRole("navigation", { name: "Spaces" });
      await nav.getByRole("button", { name: "All notes" }).click();
      await expect(win.getByTestId("notes-empty")).toContainText("No notes yet");
      await win.keyboard.press("ControlOrMeta+Shift+F");
      // A note written from the Space's panel; then All notes again, an ordinary visit.
      await space(win, "Stoicism").getByRole("button").first().click();
      await win.getByTestId("notes-rail").getByRole("button").click();
      const editor = win.getByTestId("notes-panel").getByTestId("note-text").first();
      await editor.click();
      await win.keyboard.type("Only my judgements are mine.");
      await nav.getByRole("button", { name: "All notes" }).click();
      await expect(win.getByTestId("note-list")).toBeVisible();
      await expect(win.getByTestId("notes-search")).not.toBeFocused();
    } finally {
      await launched.close();
    }
  },
);

test("export: this note, this Space's notes, or everything, with the highlights at the end of each file", async () => {
  let scene!: Scene;
  const launched = await launch({ before: async (home) => void (scene = await notesScene(home)) });
  const target = await scratchDir("jukpo-e2e-all-notes-export-");
  try {
    const win = await launched.app.firstWindow();
    await launched.app.evaluate(({ dialog }, p) => {
      (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({
        canceled: false,
        filePaths: [p],
      });
    }, target);
    await openAllNotes(win);
    await row(win, "Vnodes").click();
    const exportAs = async (item: string) => {
      await pane(win).getByRole("button", { name: "Export" }).click();
      await win.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click();
    };
    await expect(pane(win).getByRole("button", { name: "Export" })).toBeVisible();
    await pane(win).getByRole("button", { name: "Export" }).click();
    await expect(win.getByRole("menuitem", { name: /^This Space’s notes/ })).toContainText("3 notes");
    await expect(win.getByRole("menuitem", { name: /^Everything/ })).toContainText("2 Spaces · 5 notes");
    await win.keyboard.press("Escape");
    await exportAs("This note");
    await expect(pane(win).getByTestId("exported")).toContainText("Vnodes");
    expect(await readFile(join(target, "Vnodes", "Vnodes.md"), "utf8")).toContain(
      "## Highlights from the lesson\n\n> A quorum of vnodes spreads the load\n>\n> — Lesson · card 2",
    );
    // A due note is exported whole.
    await exportAs("Everything");
    await expect(pane(win).getByTestId("exported")).toContainText("Jukpo notes");
    expect((await readdir(join(target, "Jukpo notes"))).sort()).toEqual(["Hashing", "Stoicism", "index.md"]);
    expect((await readdir(join(target, "Jukpo notes", "Hashing"))).sort()).toEqual([
      "Ring.md",
      "Vnodes.md",
      "index.md",
      "space.md",
    ]);
    expect(await readFile(join(target, "Jukpo notes", "Hashing", "Ring.md"), "utf8")).toContain(
      "My words about the ring.",
    );
    await exportAs("This Space’s notes");
    await expect(pane(win).getByTestId("exported")).toContainText("Hashing");
    void scene;
  } finally {
    await launched.close();
  }
});

test(
  "the note the page chose is " +
    "chosen again when " +
    "another device " +
    "takes its Space away: the newest " +
    "note left, not an empty pane",
  async () => {
    let scene!: Scene;
    const launched = await launch({ before: async (home) => void (scene = await notesScene(home)) });
    try {
      const win = await launched.app.firstWindow();
      await openAllNotes(win);
      await expect(pane(win).getByTestId("note-crumbs")).toContainText("Hashing");
      await seed(launched.home, (s) => s.record.archiveSpace(scene.hashing as never), { ids: 777 });
      await win.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(row(win, "Ring")).toHaveCount(0);
      await expect(pane(win).getByTestId("note-crumbs")).toHaveText("Control›Dichotomy");
      await expect(pane(win)).toContainText("Some things are up to us.");
    } finally {
      await launched.close();
    }
  },
);

test(
  "the panel and the page point to each " +
    "other; with nothing written the page " +
    "offers each Space's " +
    "notebook; a narrow " +
    "window shows the list, then the note",
  async () => {
    const launched = await launch({
      before: (home) =>
        seed(home, async (s) => {
          await s.space("Stoicism", { Control: ["Dichotomy"] });
          await s.space("Aristotle", { Ethics: ["Virtue"] });
        }),
    });
    try {
      const win = await launched.app.firstWindow();
      await windowUp(win);
      // From a Space's notes panel, Open in All notes.
      await space(win, "Stoicism").getByRole("button").first().click();
      await win.getByTestId("notes-rail").getByRole("button").click();
      await win.getByTestId("notes-panel").getByTestId("note-picker").click();
      await win.getByTestId("open-all-notes").click();
      await expect(win.getByTestId("notes-page-title")).toHaveText("All notes");
      await expect(pane(win).getByTestId("note-crumbs")).toHaveText("Stoicism›Space notebook");
      // Nothing written yet: what notes are for, and each Space's notebook to start (the first the primary).
      await win.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name: "Home" }).click();
      await win.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name: "All notes" }).click();
      await expect(win.getByTestId("notes-empty")).toContainText("No notes yet");
      await win.getByRole("button", { name: "Start its notebook: Aristotle" }).click();
      await expect(pane(win).getByTestId("note-crumbs")).toContainText("Aristotle");
      await expect(noteEditor(win)).toBeFocused();
      await win.keyboard.press("ControlOrMeta+End");
      await win.keyboard.type("Read the Ethics.");
      await expect(pane(win).getByTestId("note-status")).toHaveText("Saved");

      // Two columns down to a window of about 860 px (the sidebar at its usual width), then the list alone, then the
      // note alone with the way back.
      await win.setViewportSize({ width: 1024, height: 700 });
      await expect(win.getByTestId("notes-page")).toHaveAttribute("data-layout", "two");
      await win.setViewportSize({ width: 870, height: 700 });
      await expect(win.getByTestId("notes-page")).toHaveAttribute("data-layout", "two");
      await win.setViewportSize({ width: 850, height: 700 });
      await expect(win.getByTestId("notes-page")).toHaveAttribute("data-layout", "one");
      await win.setViewportSize({ width: 820, height: 700 });
      await expect(win.getByTestId("notes-page")).toHaveAttribute("data-layout", "one");
      await expect(pane(win)).toBeVisible();
      await pane(win).getByRole("button", { name: "All notes" }).click();
      await expect(win.getByTestId("note-list")).toBeVisible();
      await expect(pane(win)).toHaveCount(0);
      await row(win, "Space notebook").filter({ hasText: "Read the Ethics." }).click();
      await expect(win.getByTestId("note-list")).toHaveCount(0);
      await expect(pane(win)).toContainText("Read the Ethics.");
    } finally {
      await launched.close();
    }
  },
);
