/**
 * Captures every screen and state the app has, in both themes, into
 * test-results/screens/<nn>-<screen>-<graphite|paper>.png: a window of 1440×900 (1000×700 where the name
 * says so), against fake providers, a fake model and a seeded record (four Spaces with areas, ideas,
 * builds-on links, answers over weeks, colours, icons, two bridges, a folder). The window is drawn at 1.165
 * scale for the capture only (the app is never zoomed), so a picture is 1440×900 of a 1236×772 page, the scale
 * a comparison against other 1440×900 pictures expects.
 *
 * It is not an assertion test, but it never hides a failure: a screen that cannot be reached fails the run,
 * and so does a capture whose state is not what its name says (each step waits for what it shows).
 * `npm run screens:compare <reference folder>` lays these beside another folder's pictures of the same names.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { IdeaId, SpaceId } from "../../src/core";
import { EXPLAIN_MARKER } from "../../src/core/tutor";
import { fakeEnvironment, fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { moveTo, newFolder, space } from "../support/ui";
import { bare, open, ring } from "../support/ring";
import { sittingSpace } from "../support/sitting";
import { THEMES, scaled } from "../support/screens";
import { scratchDir } from "../support/scratch";

const DAY = 86_400_000;
const A = "Distributed systems for system design interviews";
const B = "Statistics for A/B testing";
const C = "Read chord progressions by ear";
const D = "Conversational Spanish for a trip to Mexico";
const E = "Bread baking basics";
const E2 = "Sourdough starters";

async function snap(win: Page, name: string, theme: string) {
  await win.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    );
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await win.screenshot({ path: `test-results/screens/${name}-${theme}.png` });
}

/** The page's own scroller, scrolled: stands in for a person scrolling. */
/** Scrolls the page's body: the first element in the page that scrolls up and down. */
const scroll = (win: Page, to: number | "end") =>
  win.evaluate((y) => {
    const el = [...document.querySelectorAll("main *")].find((e) => getComputedStyle(e).overflowY === "auto");
    if (el) el.scrollTop = y === "end" ? el.scrollHeight : y;
  }, to);
const settings = (win: Page, section: "Appearance" | "Model" | "Storage" | "About") =>
  win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: section }).click();
/** A Space's page, once it has been read (not "Reading this Space…"). */
const openSpace = async (win: Page, title: string) => {
  await space(win, title).getByRole("button").first().click();
  await expect(win.getByTestId("space-title")).toHaveText(title);
  await expect(win.getByText("Reading this Space…")).toHaveCount(0);
};
/** The pointer parked out of the way and nothing focused, so no hover or tooltip is in the picture. */
const rest = async (win: Page) => {
  await win.mouse.move(1400, 880);
  await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};
const checked = (win: Page) =>
  expect
    .poll(() =>
      win
        .locator('[data-testid^="status-"]')
        .allTextContents()
        .then((t) => t.length > 0 && !t.some((x) => x.includes("Checking"))),
    )
    .toBe(true);
const palette = async (win: Page, query: string, empty = false) => {
  await win.keyboard.press("Control+k");
  await expect(win.getByRole("dialog", { name: "Search" })).toBeVisible();
  // What is findable is read when the palette opens: its tabs (All, Spaces, Areas, Ideas) are there once it has.
  if (empty === false) await expect(win.getByRole("tab", { name: "Ideas" })).toBeVisible();
  if (query) await win.keyboard.type(query);
};

/** Fast, Standard and Deep chosen (Claude's three models), as in a window that has been set up. */
async function tiersChosen(home: string) {
  await mkdir(home, { recursive: true });
  const pick = (model: string) => ({ provider: "claude", model });
  await writeFile(
    join(home, "settings.json"),
    `${JSON.stringify({ models: { tiers: { fast: pick("haiku"), standard: pick("sonnet"), deep: pick("opus") } } })}\n`,
  );
}

/**
 * Four Spaces in the shapes the screens show, with ideas that build on one another, answers over weeks, a colour and an
 * icon each (one has none), and two bridges.
 */
async function seeded(home: string) {
  await seed(home, async (s) => {
    const t = Date.parse("2026-10-05T09:00:00Z");
    const make = async (
      title: string,
      areas: Record<string, string[]>,
      at: number,
      style: { icon?: string; colour: string },
    ) => {
      const id = (await s.space(title, areas, at)) as SpaceId;
      const state = await s.record.space(id).state();
      // Each idea builds on the one before it in its area.
      for (const area of state.areas)
        for (let i = 1; i < area.ideas.length; i++)
          await s.record.space(id).outline.setBuildsOn(area.ideas[i]!.id as IdeaId, area.ideas[i - 1]!.id as IdeaId);
      await s.record.space(id).outline.set(id, { colour: style.colour, ...(style.icon ? { icon: style.icon } : {}) });
      // How the learner stands: in each area the first idea is held, the second opened and being learned, the rest not
      // started.
      for (const area of state.areas) {
        if (area.ideas[0])
          await s.record.space(id).outline.set(area.ideas[0].id as IdeaId, { opened: true, mastered: true });
        if (area.ideas[1]) await s.record.space(id).outline.set(area.ideas[1].id as IdeaId, { opened: true });
      }
      return id;
    };
    const d = await make(
      D,
      {
        "Ser and estar": ["Ser versus estar", "Estar with adjectives", "Me gusta"],
        Greetings: [],
        Food: [],
        Travel: [],
      },
      t,
      { icon: "languages", colour: "hue:130" },
    );
    const c = await make(
      C,
      {
        Intervals: ["Seconds and thirds", "Fifths", "Octaves"],
        Triads: ["I, IV and V", "The vi chord", "The ii chord"],
        Cadences: ["Authentic cadence"],
        Dominants: ["Secondary dominants"],
      },
      t + DAY,
      { icon: "guitar", colour: "hue:340" },
    );
    const a = await make(
      A,
      {
        Replication: ["Leader and followers", "Replication lag", "Quorum reads and writes"],
        Partitioning: ["Partitioning by key range", "Partitioning by hash", "Consistent hashing"],
        Consensus: ["Leader election", "Split brain", "The Raft log"],
        Performance: ["Caching"],
        Messaging: [],
      },
      t + 2 * DAY,
      { colour: "hue:20" },
    );
    const b = await make(B, { Power: ["Peeking", "Sample size"], Tests: ["Sampling error"] }, t + 3 * DAY, {
      colour: "hue:210",
    });
    await s.space(E, {}, t + 4 * DAY);
    await s.space(E2, {}, t + 5 * DAY);
    for (const [id, days] of [
      [a, 18],
      [b, 9],
      [c, 6],
      [d, 4],
    ] as const)
      for (let i = 0; i < days; i++) await s.answer(id, t + (6 + i * 3) * DAY);
    // A day of answers History shows as rows: typed words, graded, one partly right and one disputed.
    {
      const handle = s.record.space(a);
      const idea = (await handle.state()).areas[0]!.ideas[0]!;
      const kp = idea.keyPoints[0]!.id;
      const model = { kind: "model", provider: "claude-code", model: "m" } as const;
      const typed = async (
        hour: number,
        text: string,
        mine: "gotIt" | "partly",
        theirs: "gotIt" | "partly" | "notYet",
        counts: "cold" | "practice",
        quote?: string,
      ) => {
        s.clock.now = t + 49 * DAY + hour * 3_600_000;
        const e = await handle.evidence.recordAttempt({
          idea: idea.id,
          keyPoints: [kp],
          question: "q_000000000001",
          prompt: "What does the leader do?",
          form: "typed",
          answer: { text },
          counts,
          via: "sitting",
          grades: [{ by: { kind: "learner" }, points: { [kp]: { mark: mine } } }],
        } as never);
        await handle.evidence.addGrade(e, {
          by: model,
          points: { [kp]: { mark: theirs, ...(quote ? { quote } : {}) } },
        });
        return e;
      };
      await typed(
        9,
        "The leader takes every write and " +
          "sends it to the " +
          "followers in order.\n" +
          "Followers apply the log in the same " +
          "order, so they all end up the same.",
        "gotIt",
        "gotIt",
        "cold",
        "The leader takes every write and sends it to the followers",
      );
      await typed(10, "Followers can take writes too when the leader is slow.", "partly", "partly", "practice");
      const disputed = await typed(11, "It keeps one order of writes for everyone.", "gotIt", "notYet", "practice");
      await handle.evidence.dispute(disputed);
    }
    // Two bridges between ideas of different Spaces.
    const ideaOf = async (id: SpaceId, title: string) =>
      (await s.record.space(id).state()).areas.flatMap((x) => x.ideas).find((i) => i.title === title)!.id as IdeaId;
    await s.record.addBridge(
      [await ideaOf(a, "Split brain"), await ideaOf(b, "Sampling error")],
      "Both are about deciding on partial information.",
      "model",
    );
    await s.record.addBridge(
      [await ideaOf(a, "The Raft log"), await ideaOf(c, "The ii chord")],
      "Both fix an order that everyone must agree on.",
      "model",
    );
  });
}

const NOTEBOOK = `# ${A}

Questions to come back to:

- Why does a **quorum** need more than half?
- When is \`leader election\` safe to skip?
- [ ] Read the Raft paper
- [x] Draw the replication diagram

> Consensus is agreement that survives failure.

The chance that two quorums of size $q$ in $n$ nodes miss each other is $0$ when $q > n/2$:

$$
q_1 + q_2 > n \\implies Q_1 \\cap Q_2 \\neq \\emptyset
$$

\`\`\`ts
const quorum = Math.floor(n / 2) + 1;
\`\`\`
`;
const LEADER =
  "# Leader election\n\nA node wins " +
  "when a **majority** votes for it in " +
  "a term. Write it in your own words: the term number is the clock.\n";

/**
 * Notes in the seeded record: the Space notebook of A, and the note of its first idea; the ids come back for a test
 * that changes a file.
 */
async function withNotes(home: string): Promise<{ space: string; idea: string }> {
  await seeded(home);
  const ids = { space: "", idea: "" };
  await seed(home, async (s) => {
    const entry = (await s.record.read()).spaces.find((e) => e.title === A)!;
    const handle = s.record.space(entry.id);
    ids.space = entry.id;
    const idea = (await handle.state()).areas.flatMap((a) => a.ideas).find((i) => i.title === "Leader election")!;
    ids.idea = idea.id;
    await handle.notes.write("space", NOTEBOOK, await handle.notes.start("space"));
    await handle.notes.write({ idea: idea.id }, LEADER, await handle.notes.start({ idea: idea.id }));
  });
  return ids;
}

for (const [scheme, theme] of THEMES) {
  test(`the notes panel in ${theme}`, async () => {
    let ids = { space: "", idea: "" };
    const { app, home, close } = await launch({ before: async (h) => void (ids = await withNotes(h)) });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await openSpace(win, A);
      const panel = win.getByTestId("notes-panel");
      await expect(win.getByTestId("notes-rail")).toBeVisible();
      await rest(win);
      await snap(win, "70-notes-rail-closed", theme);
      await win.getByTestId("notes-rail").getByRole("button").click();
      await expect(panel.locator("[data-note='space'] .katex").first()).toBeVisible();
      await rest(win);
      await snap(win, "71-notes-panel-space-notebook-open", theme);
      await panel.getByTestId("note-picker").click();
      await expect(win.getByRole("listbox", { name: "Notes" })).toBeVisible();
      await win.mouse.move(1400, 880);
      await snap(win, "71-notes-picker-open", theme);
      await win.keyboard.type("lead");
      await expect(win.getByRole("listbox", { name: "Notes" }).getByRole("option")).toHaveCount(2);
      await snap(win, "71-notes-picker-search", theme);
      await win
        .getByRole("listbox", { name: "Notes" })
        .getByRole("option", { name: /^Leader election/ })
        .click();
      await expect(panel.getByTestId("note-picker")).toContainText("Leader election");
      await rest(win);
      await snap(win, "72-notes-panel-idea-note-open", theme);
      // Resizing: the pointer held on the edge, halfway through a drag.
      const edge = (await panel.getByRole("separator", { name: "Resize the notes" }).boundingBox())!;
      await win.mouse.move(edge.x + edge.width / 2, edge.y + 300);
      await win.mouse.down();
      await win.mouse.move(edge.x - 120, edge.y + 300, { steps: 6 });
      await expect(panel).toHaveAttribute("data-resizing", "true");
      await snap(win, "72-notes-panel-resizing", theme);
      await win.mouse.up();
      await panel.getByRole("separator", { name: "Resize the notes" }).dblclick();
      await panel.getByTestId("note-picker").click();
      await win
        .getByRole("listbox", { name: "Notes" })
        .getByRole("option", { name: /^Leader and followers/ })
        .click();
      await expect(panel.getByTestId("no-note")).toBeVisible();
      await rest(win);
      await snap(win, "72-notes-panel-no-note-yet", theme);
      await panel.getByTestId("note-picker").click();
      await win
        .getByRole("listbox", { name: "Notes" })
        .getByRole("option", { name: /^Leader election/ })
        .click();
      // The file changes underneath, as another device would: the learner's text is kept and the choice shown.
      await panel.locator("[data-note] .cm-content").click();
      await win.keyboard.press("Control+End");
      await win.keyboard.type(" Terms only grow.");
      await expect(panel.getByTestId("note-status")).toHaveText("Saved");
      await writeFile(
        join(home, "record", "spaces", ids.space, "notes", "ideas", `${ids.idea}.md`),
        `${LEADER}\nAdded on the phone.\n`,
      );
      await win.keyboard.type(" Votes are one per term.");
      await expect(panel.getByTestId("changed-elsewhere")).toBeVisible();
      await rest(win);
      await snap(win, "73-notes-panel-changed-elsewhere", theme);
      expect(
        await readFile(join(home, "record", "spaces", ids.space, "notes", "ideas", `${ids.idea}.md`), "utf8"),
      ).toContain("Added on the phone.");
    } finally {
      await close();
    }
  });

  test(`the search finds a note in ${theme}`, async () => {
    const { app, close } = await launch({ before: async (h) => void (await withNotes(h)) });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await expect(space(win, A)).toBeVisible();
      await palette(win, "majority");
      await expect(win.getByRole("group", { name: "Notes" }).getByRole("option")).toHaveCount(1);
      await rest(win);
      await snap(win, "74-search-note-in-notes-group", theme);
    } finally {
      await close();
    }
  });

  test(`an empty record, with no model, in ${theme}`, async () => {
    const { app, close } = await launch({ noModel: true });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await expect(win.getByTestId("home-empty")).toBeVisible();
      await rest(win);
      await snap(win, "01-home-empty-first-run", theme);
      await palette(win, "", true);
      await snap(win, "03-search-empty-home", theme);
      await win.keyboard.press("Escape");
      await win.getByTestId("home-empty").getByRole("button", { name: "New space" }).click();
      await expect(win.getByTestId("no-model")).toBeVisible();
      await rest(win);
      await snap(win, "02-new-space-first-run-no-model", theme);
    } finally {
      await close();
    }
  });

  test(`a seeded record with no model in ${theme}`, async () => {
    const { app, close } = await launch({ noModel: true, before: seeded });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await openSpace(win, A);
      await expect(win.getByTestId("space-no-model")).toBeVisible();
      await rest(win);
      await snap(win, "05-space-connect-a-model-notice", theme);
      await win.getByRole("button", { name: "New space or folder" }).click();
      await win.getByRole("menuitem", { name: "New space" }).click();
      await expect(win.getByTestId("no-model")).toBeVisible();
      await rest(win);
      await snap(win, "06-new-space-no-model", theme);
      await win.getByRole("button", { name: "Settings", exact: true }).click();
      await settings(win, "Model");
      await expect(win.getByTestId("nothing-answers")).toBeVisible();
      await checked(win);
      await rest(win);
      await snap(win, "07-settings-model-no-tiers", theme);
    } finally {
      await close();
    }
  });

  test(`a seeded record in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-");
    const { app, close } = await launch({
      env: await fakeEnvironment(scratch, "settings"),
      before: async (h) => (await tiersChosen(h), await seeded(h)),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await expect(space(win, A)).toBeVisible();
      await newFolder(win, "Work");
      await moveTo(win, B, "Work");
      await moveTo(win, A, "Work");
      await expect(space(win, A)).toHaveAttribute("data-depth", "1");
      await rest(win);

      // Home
      await win.getByRole("button", { name: "Home", exact: true }).click();
      await expect(win.locator('[data-recent="' + A + '"]')).toBeVisible();
      await rest(win);
      await snap(win, "10-home-spaces-top", theme);
      await scroll(win, "end");
      await snap(win, "11-home-spaces-activity", theme);
      await scroll(win, 0);
      await win.getByRole("button", { name: "Expand the graph" }).click();
      await expect(win.getByRole("button", { name: "Legend ▸" })).toBeVisible();
      await rest(win);
      await snap(win, "12-home-graph-expanded", theme);
      await win.getByRole("button", { name: "Leader election" }).click();
      await expect(win.getByTestId("inspector-title")).toHaveText("Leader election");
      await rest(win);
      await snap(win, "13-home-graph-inspector-idea", theme);
      await win.locator('[data-idea][aria-label="Split brain"]').click();
      await expect(win.getByRole("region", { name: "Bridges" })).toBeVisible();
      await rest(win);
      await snap(win, "14-home-graph-inspector-suggested-bridge", theme);
      await win.locator("header h1 button").click();
      await win.getByRole("button", { name: "Show all history" }).click();
      await expect(win.getByTestId("history")).toBeVisible();
      await rest(win);
      await snap(win, "15-home-history-all-spaces", theme);
      // A picked day: the newest one on the grid, shown alone.
      await win.getByTestId("activity").locator("button[data-day]").last().click();
      await expect(win.getByTestId("history-day")).toBeVisible();
      await rest(win);
      await snap(win, "16-home-history-day", theme);
      await win.getByTestId("history-title").getByRole("button").click();

      // Sidebar (Home at the top again)
      await scroll(win, 0);
      await rest(win);
      await snap(win, "20-sidebar-folder-open-home", theme);
      await win.getByRole("button", { name: "Close Work" }).click();
      await rest(win);
      await snap(win, "21-sidebar-folder-closed", theme);
      await win.getByRole("button", { name: "Open Work" }).click();
      await win.getByRole("button", { name: "Sort" }).click();
      await snap(win, "22-sidebar-sort-menu", theme);
      await win.keyboard.press("Escape");
      await win.getByRole("button", { name: "New space or folder" }).click();
      await snap(win, "23-sidebar-add-menu", theme);
      await win.keyboard.press("Escape");
      await space(win, B).hover();
      await win.getByRole("button", { name: `More for ${B}` }).click();
      await snap(win, "24-sidebar-space-row-menu", theme);
      await win.keyboard.press("Escape");
      await win.locator('aside [data-folder="Work"]').hover();
      await win.getByRole("button", { name: "More for Work" }).click();
      await snap(win, "25-sidebar-folder-row-menu", theme);
      await win.getByRole("menuitem", { name: "Rename" }).click();
      await win.keyboard.type(" projects");
      await snap(win, "28-sidebar-rename-folder-in-place", theme);
      await win.keyboard.press("Escape");
      await space(win, C).click({ button: "right" });
      await snap(win, "26-sidebar-space-row-right-click-menu", theme);
      await win.getByRole("menuitem", { name: "Rename" }).click();
      await snap(win, "27-sidebar-rename-space-in-place", theme);
      await win.keyboard.press("Escape");
      await space(win, C).click({ button: "right" });
      await win.getByRole("menuitem", { name: "Archive" }).click();
      await expect(win.getByTestId("undo-toast")).toBeVisible();
      await rest(win);
      await snap(win, "29-sidebar-archive-undo-toast", theme);
      await win.getByTestId("undo-toast").getByRole("button", { name: /Undo/ }).click();
      await expect(space(win, C)).toBeVisible();
      await space(win, C).click({ button: "right" });
      await win.getByRole("menuitem", { name: "Move to…" }).click();
      await snap(win, "30-sidebar-move-to-dialog", theme);
      await win.keyboard.press("Escape");

      // Search
      await palette(win, "");
      await snap(win, "35-search-empty", theme);
      await win.keyboard.type("lead");
      await snap(win, "36-search-results-all", theme);
      await win.keyboard.press("Escape");
      await palette(win, "part");
      for (let i = 0; i < 3; i++) await win.keyboard.press("Tab");
      await expect(win.getByRole("tab", { name: "Ideas" })).toHaveAttribute("aria-selected", "true");
      await win.keyboard.press("ArrowDown");
      await win.keyboard.press("ArrowDown");
      await snap(win, "37-search-results-paths-ideas-tab", theme);
      await win.keyboard.press("Escape");
      await palette(win, "s");
      await win.keyboard.press("Tab");
      await expect(win.getByRole("tab", { name: "Spaces" })).toHaveAttribute("aria-selected", "true");
      await snap(win, "38-search-spaces-tab", theme);
      await win.keyboard.press("Escape");
      await palette(win, "quantum");
      await expect(win.getByText("No results")).toBeVisible();
      await snap(win, "39-search-no-results", theme);
      await win.keyboard.press("Escape");

      // A Space
      await openSpace(win, A);
      await rest(win);
      await snap(win, "50-space-page-top", theme);
      // Every opened area unfolded (those that start unfolded are left as they are).
      for (const name of ["Replication", "Partitioning", "Consensus"]) {
        const fold = win.getByRole("button", { name: `Show the ideas of ${name}` });
        if (await fold.count()) await fold.click();
        await expect(win.getByRole("button", { name: `Hide the ideas of ${name}` })).toBeVisible();
      }
      await scroll(win, 300);
      await snap(win, "51-space-areas-expanded", theme);
      await scroll(win, "end");
      await snap(win, "52-space-areas-outlined-and-activity", theme);
      await scroll(win, 0);
      await win.getByRole("button", { name: "Icon and colour" }).first().click();
      await expect(win.getByRole("radiogroup", { name: "Hue" })).toBeVisible();
      await snap(win, "61-space-icon-colour-dialog", theme);
      await win.getByRole("textbox", { name: "Search icons" }).fill("route");
      await win.getByRole("radio", { name: "Route", exact: true }).click();
      await expect(win.locator("header [data-tile]")).toHaveAttribute("data-icon", "route");
      await snap(win, "62-space-icon-colour-dialog-with-icon", theme);
      await win.keyboard.press("Escape");
      await win.getByRole("button", { name: "Open the graph" }).click();
      await expect(win.locator("[data-idea]").first()).toBeVisible();
      await rest(win);
      await snap(win, "56-space-graph-full", theme);
      await win.getByRole("button", { name: "Split brain" }).click();
      await expect(win.getByTestId("inspector-title")).toHaveText("Split brain");
      await rest(win);
      await snap(win, "58-space-graph-inspector-idea", theme);
      await win.getByRole("button", { name: "Keep" }).click();
      await expect(win.locator("[data-bridge]")).toHaveAttribute("data-state", "kept");
      await snap(win, "57-space-graph-inspector-kept-bridge", theme);
      await win.getByRole("textbox", { name: "Search the graph" }).fill("lead");
      await expect(win.getByTestId("search-count")).toBeVisible();
      await snap(win, "59-space-graph-search", theme);
      await win.getByRole("textbox", { name: "Search the graph" }).fill("");
      await win.getByRole("button", { name: "Open in its area" }).click();
      await expect(win.getByTestId("selected-idea")).toBeVisible();
      await scroll(win, 0);
      await rest(win);
      await snap(win, "55-space-selected-idea-from-graph", theme);
      await win.getByRole("button", { name: "Show all history" }).click();
      await expect(win.getByTestId("history")).toBeVisible();
      await rest(win);
      await snap(win, "60-space-history", theme);
      await win.getByRole("radio", { name: "Answers" }).click();
      await expect(win.locator("[data-answer]").first()).toBeVisible();
      await rest(win);
      await snap(win, "60-space-history-answers", theme);
      await win
        .locator("[data-answer]")
        .filter({ hasText: "Correct" })
        .first()
        .getByRole("button", { name: "more" })
        .click();
      await rest(win);
      await snap(win, "60-space-history-answer-more", theme);
      await win.getByTestId("activity").locator("button[data-day]").last().hover();
      await expect(win.getByRole("tooltip")).toBeVisible();
      await snap(win, "60-space-history-day-hover", theme);
      await win.getByTestId("activity").locator("button[data-day]").last().click();
      await expect(win.getByTestId("history-day")).toBeVisible();
      await rest(win);
      await snap(win, "60-space-history-picked-day", theme);
      await openSpace(win, E);
      await expect(win.getByRole("button", { name: "Draft its areas" })).toBeVisible();
      await rest(win);
      await snap(win, "64-space-no-areas", theme);
      await openSpace(win, C);
      await rest(win);
      await snap(win, "67-space-other-music", theme);
      await openSpace(win, D);
      await rest(win);
      await snap(win, "63-space-mostly-outlined", theme);

      // Settings
      await win.getByRole("button", { name: "Settings", exact: true }).click();
      await rest(win);
      await snap(win, "90-settings-appearance", theme);
      await settings(win, "Model");
      await snap(win, "96-settings-model-checking", theme);
      await checked(win);
      await snap(win, "91-settings-model-providers", theme);
      await win.getByRole("button", { name: "Claude details" }).click();
      await snap(win, "08-settings-model-claude-signed-out", theme);
      await snap(win, "92-settings-model-claude-expanded", theme);
      await win.getByRole("button", { name: "Claude details" }).click();
      await win.getByRole("button", { name: "Antigravity details" }).click();
      await snap(win, "93a-settings-model-antigravity-not-installed-steps", theme);
      await win.getByRole("button", { name: "Antigravity details" }).click();
      await win.getByRole("button", { name: "OpenAI-compatible details" }).click();
      await snap(win, "95-settings-model-openai-compatible", theme);
      await win.getByRole("button", { name: "OpenAI-compatible details" }).click();
      await win.getByRole("button", { name: "Fast model" }).click();
      await expect(
        win
          .getByRole("menuitem", { name: "Same as Standard" })
          .or(win.getByRole("menuitemradio", { name: "Same as Standard" })),
      ).toBeVisible();
      await snap(win, "98-settings-model-tier-menu", theme);
      await win.getByRole("menuitem", { name: /Codex/ }).focus();
      await win.keyboard.press("ArrowRight"); // opens the submenu (it is drawn leftwards here; the key stays the same)
      await snap(win, "99-settings-model-tier-submenu", theme);
      await win.keyboard.press("Escape");
      await win.keyboard.press("Escape");
      // Customize by task: the list, a task moved and its instructions open, the check moved onto the writer's
      // provider, and Reset all asking first.
      const customize = win.locator('[data-setting="customize-by-task"]');
      await customize.getByRole("button", { name: "Customize" }).click();
      await expect(win.getByTestId("task-list")).toBeVisible();
      await win.evaluate(() =>
        document.querySelector('[data-setting="customize-by-task"]')?.scrollIntoView({ block: "start" }),
      );
      await rest(win);
      await snap(win, "100-settings-model-customize-by-task", theme);
      await win.getByRole("button", { name: "Write a lesson: model" }).click();
      await win.getByRole("menuitemradio", { name: "Deep" }).click();
      await win.getByRole("button", { name: "Check a lesson: model" }).click();
      await win.getByRole("menuitemradio", { name: "Fast" }).click();
      await expect(win.locator('[data-task="idea.check"]').getByRole("note")).toBeVisible();
      await win.evaluate(() => document.querySelector('[aria-label="Teaching"]')?.scrollIntoView({ block: "center" }));
      await rest(win);
      await snap(win, "100c-settings-model-task-changed-check-warning", theme);
      await win.getByRole("button", { name: "Write a lesson: instructions" }).click();
      const editor = win.getByRole("dialog", { name: "Write a lesson" });
      await editor
        .getByRole("textbox", { name: "Instructions" })
        .fill(
          "You write one lesson for Jukpo: " +
            "one idea, taught in short " +
            "cards.\n\nWrite for a curious " +
            "teenager: plain words, short " +
            "sentences, one everyday example " +
            "per card. Be warm, never gushing.",
        );
      await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await snap(win, "100a-settings-model-task-editor", theme);
      await editor.getByRole("button", { name: "Show the default" }).click();
      await snap(win, "100d-settings-model-task-editor-default-shown", theme);
      await editor.getByRole("button", { name: "Cancel" }).click();
      await expect(editor.getByText("Discard them?")).toBeVisible();
      await snap(win, "100e-settings-model-task-editor-discard", theme);
      await editor.getByRole("button", { name: "Discard" }).click();
      await customize.getByRole("button", { name: "Reset all" }).click();
      await expect(win.getByRole("dialog", { name: "Reset every task?" })).toBeVisible();
      await snap(win, "100b-settings-model-reset-all-confirm", theme);
      await win.getByRole("dialog", { name: "Reset every task?" }).getByRole("button", { name: "Reset all" }).click();
      await customize.getByRole("button", { name: "Done" }).click();
      await win.getByRole("textbox", { name: "Search settings" }).fill("motion");
      await expect(win.getByRole("switch", { name: "Reduce motion" })).toBeVisible();
      await snap(win, "103-settings-search-results", theme);
      await win.getByRole("textbox", { name: "Search settings" }).fill("zzzz");
      await expect(win.getByText("No setting matches")).toBeVisible();
      await scroll(win, 0);
      await snap(win, "104-settings-search-no-match", theme);
      await win.getByRole("textbox", { name: "Search settings" }).fill("");
      await settings(win, "Storage");
      await snap(win, "101-settings-storage", theme);
      await settings(win, "About");
      await snap(win, "102-settings-about", theme);

      // The sidebar folded away, then the window narrow
      await win.getByRole("button", { name: "Home", exact: true }).click();
      await win.getByRole("button", { name: "Collapse the sidebar" }).click();
      await rest(win);
      await expect(win.getByRole("button", { name: "Show the sidebar" })).toBeVisible();
      await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); // no tooltip over the rail
      await snap(win, "31-sidebar-hidden-rail", theme);
      await win.getByRole("button", { name: "Show the sidebar" }).click();
      await scaled(app, win, 1000, 700);
      await rest(win);
      await snap(win, "110-narrow-1000x700-home", theme);
      await openSpace(win, A);
      await rest(win);
      await snap(win, "111-narrow-1000x700-space-page", theme);
    } finally {
      await close();
    }
  });

  test(`providers that are not working in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-providers-");
    const { app, close } = await launch({ env: await fakeEnvironment(scratch, "provider-states") });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await win.getByRole("button", { name: "Settings", exact: true }).click();
      await settings(win, "Model");
      await checked(win);
      // Model work: calls at once, and Prepare ahead with what it does.
      await win.getByRole("switch", { name: "Prepare ahead" }).evaluate((el) => el.scrollIntoView({ block: "center" }));
      await rest(win);
      await snap(win, "96a-settings-model-work", theme);
      await win.getByRole("button", { name: "Codex details" }).click();
      await rest(win);
      await snap(win, "93-settings-model-codex-not-installed-steps", theme);
      await win.getByRole("button", { name: "Codex details" }).click();
      await win.getByRole("button", { name: "Antigravity details" }).click();
      await rest(win);
      await snap(win, "94-settings-model-antigravity-signed-out", theme);
      // The same agent, now unable to reach its service.
      await writeFile(join(scratch, "fakebin", "agy-error"), "");
      await win.getByRole("button", { name: "Check again" }).click();
      await expect(win.getByText("Antigravity did not answer")).toBeVisible();
      await rest(win);
      await snap(win, "97-settings-model-provider-error", theme);
    } finally {
      await close();
    }
  });

  test(`making a Space and its areas with a model in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-model-");
    const model = await fakeSpacesModel(scratch, 500);
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (await model.choose(h), await seeded(h)),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await expect(space(win, A)).toBeVisible();
      await win.getByRole("button", { name: "New space or folder" }).click();
      await win.getByRole("menuitem", { name: "New space" }).click();
      await rest(win);
      await snap(win, "40-new-space-empty", theme);
      // First a failure (before any Space has been made from here), then the same words again, answered.
      const config = await model.claude.config();
      await model.claude.configure({
        ...config,
        replies: [{ when: "You start a learner's Space", reply: [], error: "the service is busy" }],
      });
      await win
        .getByRole("textbox", { name: "What do you want to learn?" })
        .fill("how do vaccines actually train the immune system");
      await win.getByRole("button", { name: "Create space" }).click();
      await expect(win.getByTestId("draft-error")).toBeVisible({ timeout: 10_000 });
      await rest(win);
      await snap(win, "46-new-space-error", theme);
      await win.getByRole("button", { name: "Change what you wrote" }).click();
      await model.claude.configure({ ...config });
      // A whole discipline: the question first (45), then Back to the words as they were.
      await win.getByRole("textbox", { name: "What do you want to learn?" }).fill("Chemistry");
      await win.getByRole("button", { name: "Create space" }).click();
      await expect(win.getByTestId("space-question")).toBeVisible({ timeout: 10_000 });
      await rest(win);
      await snap(win, "45-new-space-clarify", theme);
      await win.getByRole("group", { name: "Choices" }).getByRole("button").first().focus();
      await win.keyboard.press("Escape");
      await win
        .getByRole("textbox", { name: "What do you want to learn?" })
        .fill("how do vaccines actually train the immune system");
      await snap(win, "41-new-space-typed", theme);
      await win.getByRole("button", { name: "Create space" }).click();
      await expect(win.getByRole("heading", { name: "Sketching your space" })).toBeVisible();
      await snap(win, "42-new-space-drafting-reading", theme);
      await expect(win.getByTestId("sketched-areas").locator("li")).toHaveCount(2, { timeout: 10_000 });
      await snap(win, "43-new-space-drafting-mapping", theme);
      await expect(win.getByTestId("space-title")).toHaveText("Photosynthesis", { timeout: 15_000 });
      await rest(win);
      await snap(win, "47-new-space-drafted-space-page", theme);
      // The big picture, written as part of making the Space: the quiet link beside the subtitle, then the dialog it
      // opens.
      await expect(win.getByTestId("big-picture-link")).toBeVisible({ timeout: 15_000 });
      await rest(win);
      await snap(win, "68-space-big-picture-link", theme);
      await win.getByTestId("big-picture-link").click();
      await expect(win.getByTestId("big-picture")).toContainText("Plants turn light into food");
      await win.mouse.move(1400, 300);
      await snap(win, "69-space-big-picture-open", theme);
      await win.keyboard.press("Escape");
      // Opening an area: the steps, the ideas arriving, then a reply that is not what was asked for.
      await win.getByRole("button", { name: "Open area Light reactions" }).click();
      await expect(win.locator("[data-arriving-idea]").first()).toBeVisible({ timeout: 10_000 });
      await snap(win, "53-space-area-opening-streaming", theme);
      await expect(win.locator('[data-area]:has(h3:text-is("Light reactions"))').getByTestId("area-status")).toHaveText(
        "4 ideas",
        { timeout: 15_000 },
      );
      await model.claude.configure({
        ...config,
        replies: [{ when: 'Area to open: "Calvin cycle"', reply: ["I cannot do that, sorry."] }],
      });
      await win.getByRole("button", { name: "Open area Calvin cycle" }).click();
      await expect(win.getByTestId("area-error")).toBeVisible({ timeout: 10_000 });
      await snap(win, "54-space-area-opening-error", theme);
      // Drafting the areas of a Space that has none, slowly enough to see the steps, then failing.
      await model.claude.configure({ ...config });
      await openSpace(win, E);
      await win.getByRole("button", { name: "Draft its areas" }).click();
      await expect(win.getByRole("list", { name: "Areas so far" })).toBeVisible({ timeout: 10_000 });
      await rest(win);
      await snap(win, "65-space-drafting-areas", theme);
      await expect(win.getByRole("list", { name: "Areas" })).toBeVisible({ timeout: 15_000 });
      // The same on another empty Space, with a reply that is not areas.
      await model.claude.configure({
        ...config,
        replies: [{ when: "You start a learner's Space", reply: ["no JSON"] }],
      });
      await openSpace(win, E2);
      await win.getByRole("button", { name: "Draft its areas" }).click();
      await expect(win.getByTestId("areas-error")).toBeVisible({ timeout: 10_000 });
      await rest(win);
      await snap(win, "66-space-drafting-areas-error", theme);
    } finally {
      await close();
    }
  });
}

// The tap components in their stand-in host (reference screens 75, 80 and 81 show the original's choices and cues).
for (const [scheme, theme] of THEMES) {
  test(`the tap components in ${theme}`, async () => {
    const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await win.getByRole("button", { name: "Taps harness" }).click();
      const harness = win.getByTestId("taps-harness");
      await expect(harness).toBeVisible();
      await rest(win);
      await snap(win, "75-taps-choose-spot-order-match", theme);
      const choose = win.getByTestId("tap-choose");
      // A single choice is answered by picking the option: it has no Submit.
      await expect(choose.getByRole("button", { name: "Submit answer" })).toHaveCount(0);
      await choose.getByText("Going from mod 8 to mod 9").click();
      await expect(choose.getByText("Not quite")).toBeVisible();
      await rest(win);
      await snap(win, "80-taps-wrong-answer-feedback", theme);
    } finally {
      await close();
    }
  });
}

// The typed-answer components in their stand-in host (reference screens 78, 84 and 85 show the original's question, a
// right answer and a missed one with its short re-teach).
for (const [scheme, theme] of THEMES) {
  test(`the typed-answer components in ${theme}`, async () => {
    const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await win.getByRole("button", { name: "Typed harness" }).click();
      const harness = win.getByTestId("typed-harness");
      await expect(harness).toBeVisible();
      await win
        .getByRole("textbox", { name: "Your answer" })
        .fill("Only the keys between the new node and the one before it move, and they go to the new node.");
      await rest(win);
      await snap(win, "78-typed-question", theme);
      await win.getByRole("button", { name: "Submit answer" }).click();
      const marking = harness.getByTestId("self-mark");
      // The no-model fallback: nothing is ticked at first; the screen shows the learner partway through, one tick made.
      await marking.getByRole("checkbox", { name: "the keys between the new node and its predecessor" }).check();
      await rest(win);
      await snap(win, "90-typed-self-mark", theme);
      for (const name of ["no other key moves", "to the new node"])
        await marking.getByRole("checkbox", { name }).check();
      await marking.getByRole("button", { name: "Save my marks" }).click();
      await win.getByRole("button", { name: "Model agrees" }).click();
      // Model-first feedback: the whole answer's word, then each point with its mark, the point and the learner's own
      // quoted words.
      const feedback = harness.getByTestId("typed-feedback");
      await expect(feedback.getByTestId("overall-word")).toHaveText("Right");
      await expect(feedback.getByTestId("typed-point")).toHaveCount(2);
      await expect(feedback.getByTestId("typed-point").first().locator("q")).toBeVisible();
      await expect(feedback.getByTestId("reteach")).toHaveCount(0);
      await rest(win);
      await snap(win, "84-typed-result-right", theme);
      // A missed one: one must-have of the first point, none of the second, and the model says so.
      await win.getByRole("button", { name: "Start again" }).click();
      await win.getByRole("textbox", { name: "Your answer" }).fill("The keys near the new node move.");
      await win.getByRole("button", { name: "Submit answer" }).click();
      await marking.getByRole("checkbox", { name: "the keys between the new node and its predecessor" }).check();
      await marking.getByRole("button", { name: "Save my marks" }).click();
      await win.getByRole("button", { name: "Model disagrees" }).click();
      const missed = harness.getByTestId("typed-feedback");
      await expect(missed.getByTestId("overall-word")).toHaveText("Incorrect");
      await expect(missed.getByTestId("point-missing").first()).toContainText("Missing:");
      // One folded re-teach for the points that need it.
      await expect(missed.getByTestId("reteach")).toHaveCount(1);
      await rest(win);
      await snap(win, "85-typed-result-missed-reteach", theme);
    } finally {
      await close();
    }
  });
}

// Splits: the offer card on a Space's page and the plan shown before the learner says yes (the original has no screen
// for these, so no reference number: they are 100 and 101).
for (const [scheme, theme] of THEMES) {
  test(`the split offer and its proposal in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-splits-");
    const model = await fakeSpacesModel(scratch, 10);
    const { app, close } = await launch({
      env: model.env,
      before: async (home) => {
        await model.choose(home);
        await seed(home, async (s) => {
          const id = (await s.space("Chemistry", {
            "Chemical bonds": ["Bonding"],
            Reactions: ["Rates", "Equilibrium"],
          })) as SpaceId;
          const handle = s.record.space(id);
          const idea = (await handle.state()).areas[0]!.ideas[0]!;
          for (const text of [
            "Ions form when atoms gain or lose electrons",
            "Ionic bonds hold ions by opposite charges",
            "Covalent bonds share electron pairs",
            "Shared pairs can be unequal",
          ])
            await handle.outline.addKeyPoint(idea.id as IdeaId, text);
          await handle.outline.set(idea.id as IdeaId, { opened: true });
        });
      },
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await openSpace(win, "Chemistry");
      await expect(win.getByTestId("offer")).toHaveCount(1);
      await rest(win);
      await snap(win, "100-space-split-offer", theme);
      await win.getByTestId("offer").getByRole("button", { name: "Look at it" }).click();
      await expect(win.getByTestId("proposal-part")).toHaveCount(2);
      await rest(win);
      await snap(win, "101-space-split-proposal", theme);
    } finally {
      await close();
    }
  });
}

// The idea page (reference screens 70 to 77, 88 and 89; named idea-<nn>-… so they do not meet the notes' own 70 to 73).
// The lesson and bank are in the record already except where a shot says the lesson is being written.
const learnedBack = async (s: Parameters<typeof ring>[0], at: number[], typed: boolean) => {
  await ring(s, { readCardsAt: Date.now() - (at[0]! + 1) * DAY, ageDays: at[0]! + 5 });
  const handle = s.record.space((await s.record.read()).spaces[0]!.id as never);
  const idea = (await handle.state()).areas[0]!.ideas[0]!;
  const kp = idea.keyPoints[0]!.id;
  const bank = idea.keyPoints[0]!.bank.filter((q) => q.form === "tap" && q.card === undefined);
  const MODEL = { provider: "openai", model: "m" } as const;
  for (const [n, daysAgo] of at.entries()) {
    s.clock.now = Date.now() - daysAgo * DAY;
    const form = typed && n === 0 ? "typed" : "tap";
    await handle.evidence.recordAttempt({
      idea: idea.id,
      keyPoints: [kp],
      question: bank[n]!.id,
      prompt: "p",
      form,
      answer: form === "tap" ? { options: [] } : { text: "here are my own words" },
      counts: "cold",
      via: "free",
      grades:
        form === "tap"
          ? [{ by: { kind: "code" }, points: { [kp]: { mark: "gotIt" } } }]
          : [
              { by: { kind: "learner" }, points: { [kp]: { mark: "gotIt" } } },
              { by: { kind: "model", ...MODEL }, points: { [kp]: { mark: "gotIt", quote: "my own words" } } },
            ],
    });
  }
};

for (const [scheme, theme] of THEMES) {
  test(`the idea page in ${theme}`, async () => {
    const { app, close } = await launch({
      before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 3 * DAY })),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win);
      await rest(win);
      await snap(win, "idea-73-learning", theme);
      await win.getByRole("button", { name: "Practice" }).first().click();
      await win.getByText(/^Right \d$/).click();
      await expect(win.getByTestId("thats-today")).toBeVisible();
      await rest(win);
      await snap(win, "idea-77-answered", theme);
      // Misses in a row offer the lesson again. A typed answer is a miss once it is marked (a model's reading, or here
      // the learner's own marks), a tap at once: answer each question as it comes until it is offered.
      const stopped = win.getByTestId("lesson-offer");
      for (let i = 0; i < 8; i++) {
        await win.getByRole("button", { name: "Next question" }).click();
        // The next question is on screen once the ask group is; a typed one has its answer box, a choose is answered by
        // picking.
        await expect(win.getByTestId("ask").or(stopped)).toBeVisible();
        if (await stopped.isVisible()) break;
        const box = win.getByRole("textbox", { name: "Your answer" });
        if (await box.isVisible()) {
          await box.fill("I do not know.");
          await win.getByRole("button", { name: "Submit answer" }).click();
          // The answer is read first ("Reading your answer"). With a model's reading there are no marks to save; when
          // none can read it (this home has no model) the marks box follows.
          const save = win.getByRole("button", { name: "Save my marks" });
          await expect(save.or(win.getByTestId("overall-word"))).toBeVisible({ timeout: 20_000 });
          if (await save.isVisible()) await save.click();
        } else {
          await win.getByText(/^Wrong \d$/).click();
        }
        await expect(win.getByRole("button", { name: "Next question" })).toBeVisible();
      }
      await expect(stopped).toBeVisible();
      await rest(win);
      await snap(win, "idea-88-lesson-offer", theme);
      await win.getByRole("button", { name: "Back to this idea" }).click();
      await win.getByRole("button", { name: "Read the lesson" }).click();
      await expect(win.getByTestId("lesson-reading")).toBeVisible();
      await rest(win);
      await snap(win, "idea-76-read-lesson", theme);
    } finally {
      await close();
    }
  });

  test(`the idea page of an idea worth revisiting, and of one resting, in ${theme}`, async () => {
    const { app, close } = await launch({ before: (home) => seed(home, (s) => learnedBack(s, [300, 298, 296], true)) });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win);
      await expect(win.getByTestId("idea-head")).toContainText("Worth revisiting");
      await rest(win);
      await snap(win, "idea-70-worth-revisiting", theme);
    } finally {
      await close();
    }
    const resting = await launch({ before: (home) => seed(home, (s) => learnedBack(s, [6, 4, 2], true)) });
    try {
      const win = await resting.app.firstWindow();
      await scaled(resting.app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win);
      await expect(win.getByTestId("idea-head")).toContainText("Learned");
      await rest(win);
      await snap(win, "idea-72-resting", theme);
    } finally {
      await resting.close();
    }
  });

  test(`a New idea, its lesson being written, and its problem first, in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-idea-");
    const model = await fakeSpacesModel(scratch, 1500);
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (await model.choose(h), await seed(h, bare)),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win, "Vnodes");
      await rest(win);
      await snap(win, "idea-71-not-started", theme);
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await expect(win.getByTestId("lesson-writing")).toBeVisible();
      await rest(win);
      await snap(win, "idea-74-writing-the-lesson", theme);
      // Read as it is written: the opening problem comes in its own look as soon as it streams.
      await expect(win.getByTestId("opener")).toBeVisible({ timeout: 30_000 });
      await rest(win);
      await snap(win, "idea-75-problem-first", theme);
      await win.getByTestId("opener").getByRole("button", { name: "Why this?" }).click();
      await expect(win.getByTestId("activity-why")).toBeVisible();
      await win.mouse.move(1400, 880);
      await snap(win, "idea-93-activity-why", theme);
    } finally {
      await close();
    }
  });

  test(`the first guess: sent straight to the cards, pinned above them and Explain it, in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-guess-");
    const model = await fakeSpacesModel(scratch, 10);
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (await model.choose(h), await seed(h, (s) => ring(s))),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win);
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await win.getByRole("textbox", { name: "What do you think?" }).fill("Only one part misbehaved.");
      await win.getByRole("button", { name: "Read the lesson" }).click();
      await expect(win.getByTestId("guess-pin")).toBeVisible();
      await rest(win);
      await snap(win, "idea-91-guess-pinned", theme);
      for (const right of ["Right 1", "Right 2"]) {
        await win.getByText(right, { exact: true }).click();
        await win.getByRole("button", { name: "Next card" }).click();
      }
      await win.getByRole("button", { name: "Explain it", exact: true }).click();
      await expect(win.getByTestId("explain")).toBeVisible();
      await rest(win);
      await snap(win, "idea-92-guess-explain", theme);
    } finally {
      await close();
    }
  });

  test(`the idea page when its lesson cannot be written, in ${theme}`, async () => {
    const { app, close } = await launch({
      noModel: true,
      before: (home) =>
        seed(home, async (s) => {
          await s.space("Hashing", { Partitioning: ["Ring"] }, Date.now() - 10 * DAY);
        }),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win);
      await win.getByRole("button", { name: "Start the lesson" }).click();
      await expect(win.getByTestId("lesson-error")).toBeVisible();
      await rest(win);
      await snap(win, "idea-89-error", theme);
    } finally {
      await close();
    }
  });
}

// ---- the sitting: Start, a question, a miss taught again, a lesson picked up again, and the close
// -------------------------------- The original design has no sitting screens, so these carry numbers of their own and
// nothing to compare with.

for (const [scheme, theme] of THEMES) {
  test(`the sitting in ${theme}`, async () => {
    const { app, close } = await launch({
      before: (home) =>
        seed(home, (s) =>
          sittingSpace(s, [
            { title: "Consistent hashing", readDaysAgo: 9 },
            { title: "Virtual nodes", readDaysAgo: 8 },
          ]).then(() => undefined),
        ),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await expect(win.getByTestId("start")).toHaveCount(0);
      await win.locator('aside [data-space="Hashing"]').click();
      await expect(win.getByTestId("start")).toBeVisible();
      await rest(win);
      await snap(win, "120-sitting-start-on-space", theme);
      await win.getByTestId("start-review").click();
      // The first question is missed: where its point is taught comes next.
      await win
        .getByText(/^Wrong \d$/)
        .first()
        .click();
      await win.getByRole("button", { name: "Next" }).click();
      await expect(win.getByTestId("sitting-reteach")).toBeVisible();
      await rest(win);
      await snap(win, "121-sitting-reteach", theme);
      await win.getByRole("button", { name: "Next" }).click();
      await win.getByText(/^Right \d$/).click();
      await rest(win);
      await snap(win, "122-sitting-question-answered", theme);
      await win.getByRole("button", { name: "Next" }).click();
      // The miss asked again, in a new form.
      await expect(win.getByTestId("practice-tag")).toBeVisible();
      await win.getByText(/^Right \d$/).click();
      await win.getByRole("button", { name: "Next" }).click();
      await expect(win.getByTestId("sitting-everything")).toBeVisible();
      await rest(win);
      await snap(win, "125-sitting-full-visit", theme);
      await win.getByTestId("sitting-finish").click();
      await expect(win.getByTestId("sitting-close")).toBeVisible();
      await rest(win);
      await snap(win, "124-sitting-close", theme);
    } finally {
      await close();
    }
  });

  test(`the sitting goes on with a lesson in ${theme}`, async () => {
    const { app, close } = await launch({
      before: (home) =>
        seed(home, (s) =>
          sittingSpace(s, [
            { title: "Virtual nodes", readDaysAgo: 8 },
            { title: "Replication", readDaysAgo: 0.1, half: true },
          ]).then(() => undefined),
        ),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await win.locator('aside [data-space="Hashing"]').click();
      // A half-read lesson and review: the whole offer with each part alone, then in a narrow window.
      await expect(win.getByTestId("start")).toContainText("Review what\u2019s ready, then continue Replication.");
      await rest(win);
      await snap(win, "120b-sitting-start-continue", theme);
      await scaled(app, win, 700, 700);
      await rest(win);
      await snap(win, "120c-sitting-start-narrow", theme);
      await scaled(app, win);
      await win.getByTestId("start-sitting").click();
      await win.getByText(/^Right \d$/).click();
      await win.getByRole("button", { name: "Next" }).click();
      await expect(win.getByTestId("sitting-recap")).toBeVisible();
      await rest(win);
      await snap(win, "123-sitting-continue-with-recap", theme);
    } finally {
      await close();
    }
  });
}

// An idea's note, highlights and the tutor (beside reference screen 76, "Ask anything about this", and the idea page
// with the notes panel open): the lesson read through with a highlight and a margin note, the tutor's reply, and a
// question that is practice because the note is open.
for (const [scheme, theme] of THEMES) {
  test(`the idea page with its note, highlights and the tutor in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-l9-");
    const model = await fakeSpacesModel(scratch, 10);
    const { app, close } = await launch({
      env: model.env,
      before: async (home) => {
        await model.choose(home);
        await seed(home, async (s) => {
          await ring(s, { readCardsAt: Date.now() - 3 * DAY });
          const handle = s.record.space((await s.record.read()).spaces[0]!.id as never);
          const idea = (await handle.state()).areas[0]!.ideas[0]!;
          await handle.notes.write(
            { idea: idea.id },
            "# Ring\n\nMy words: a new node only takes keys from its neighbour.\n",
            await handle.notes.start({ idea: idea.id }),
          );
        });
      },
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await win.locator('[data-recent="Hashing"]').click();
      await win.locator("[data-area]").first().waitFor();
      const fold = win.getByRole("button", { name: "Show the ideas of Partitioning" });
      if (await fold.isVisible()) await fold.click();
      await win.locator("[data-idea-chip]").first().click();
      await expect(win.getByTestId("idea-head")).toBeVisible();
      await win.getByTestId("notes-rail").getByRole("button").click();
      await expect(win.getByTestId("notes-panel").locator(".cm-content").first()).toBeVisible();
      await win.getByRole("button", { name: "Read the lesson" }).click();
      // The note's editor settling can clear a selection: select again until the toolbar stays.
      await expect(async () => {
        await win.evaluate(() => {
          const p = document.querySelector('[data-testid="card-text"] p')!;
          const node = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()!;
          const range = document.createRange();
          range.setStart(node, 0);
          range.setEnd(node, 8);
          window.getSelection()!.removeAllRanges();
          window.getSelection()!.addRange(range);
        });
        await expect(win.getByTestId("selection-toolbar")).toBeVisible({ timeout: 700 });
      }).toPass();
      await win.getByTestId("selection-toolbar").getByRole("button", { name: "Note", exact: true }).click();
      await win.getByRole("textbox", { name: "Your note on the highlight" }).fill("Why only the neighbour?");
      await win.keyboard.press("Escape");
      await win.getByRole("button", { name: "Ask about this idea" }).click();
      await win.getByRole("button", { name: "Explain it simpler" }).click();
      await expect(win.getByTestId("tutor-reply")).toContainText("lockers");
      await rest(win);
      await snap(win, "76-idea-read-lesson-note-tutor", theme);
      await win.getByRole("button", { name: "Back to this idea" }).click();
      await win.getByRole("button", { name: "Practice" }).first().click();
      await expect(win.getByTestId("practice-tag")).toContainText("You read this");
      await rest(win);
      await snap(win, "77-idea-practice-notes-open", theme);
      await win.getByText(/^Right \d$/).click();
      await expect(win.getByTestId("practice-note")).toBeVisible();
      await rest(win);
      await snap(win, "77-idea-practice-notes-answered", theme);
      // The notes put away: the rail beside the next question.
      await win.getByRole("button", { name: "Close the notes" }).click();
      await expect(win.getByTestId("notes-rail")).toBeVisible();
      await win.getByRole("button", { name: "Next question" }).click();
      await expect(win.getByTestId("practice-tag")).toBeVisible();
      await rest(win);
      await snap(win, "77-idea-question-notes-collapsed", theme);
    } finally {
      await close();
    }
  });
}

for (const [scheme, theme] of THEMES) {
  test(`a note with a drawn diagram, and with the cursor in it, in ${theme}`, async () => {
    const { app, close } = await launch({
      before: async (h) => {
        await withNotes(h);
        await seed(h, async (s) => {
          const entry = (await s.record.read()).spaces.find((e) => e.title === A)!;
          const handle = s.record.space(entry.id);
          const text =
            `${NOTEBOOK}\nHow a vote travels:\n\n\`\`\`mermaid\n` +
            `flowchart LR\n  Candidate[Candidate] ` +
            `--> Vote[Asks for votes]\n  Vote --> ` +
            `Majority{Majority?}\n  Majority -->|yes| Leader[Beco` +
            `mes leader]\n  Majority -->|no| Candidate\n` +
            `\`\`\`\n\nThen the leader sends heartbeats.\n`;
          await handle.notes.write("space", text, await handle.notes.start("space"));
        });
      },
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await openSpace(win, A);
      await win.getByTestId("notes-rail").getByRole("button").click();
      const diagram = win.getByTestId("notes-panel").getByTestId("note-diagram");
      await diagram.scrollIntoViewIfNeeded();
      await expect(diagram.locator("svg")).toBeVisible({ timeout: 15_000 });
      await rest(win);
      await snap(win, "74-notes-diagram-drawn", theme);
      await diagram.click();
      await expect(win.getByTestId("notes-panel").getByTestId("note-diagram")).toHaveCount(0);
      await expect(
        win.getByTestId("notes-panel").locator("[data-note='space'] .cm-content").getByText("flowchart LR"),
      ).toBeVisible();
      // The editor keeps the focus here (an editor without it draws everything); only the pointer moves away.
      await win.mouse.move(1400, 880);
      await snap(win, "74-notes-diagram-source", theme);
    } finally {
      await close();
    }
  });
}

for (const [scheme, theme] of THEMES) {
  test(`the top bar of a window with Jukpo's own buttons, in ${theme}`, async () => {
    test.skip(process.platform !== "linux", "Linux's choice");
    const { app, close } = await launch({
      before: async (h) => (
        await mkdir(h, { recursive: true }),
        await writeFile(join(h, "appearance.json"), `${JSON.stringify({ format: 1, windowButtons: "own" })}\n`),
        await seeded(h)
      ),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await expect(win.getByTestId("window-bar")).toBeVisible();
      await expect(space(win, A)).toBeVisible();
      await rest(win);
      await snap(win, "97-window-bar", theme);
      await win.getByRole("button", { name: "Close" }).hover();
      await snap(win, "97-window-bar-close-hover", theme);
      await win.getByRole("button", { name: "Maximise" }).click();
      await expect(win.getByRole("button", { name: "Restore" })).toBeVisible();
      await win.getByRole("button", { name: "Settings", exact: true }).click();
      await settings(win, "Appearance");
      await rest(win);
      await snap(win, "98-settings-window-buttons", theme);
    } finally {
      await close();
    }
  });
}

// The tutor's reply as it arrives: its first block in, the second still being written with the caret after it, the work
// mark and Stop below.
for (const [scheme, theme] of THEMES) {
  test(`the tutor's reply as it arrives in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-tutor-");
    const model = await fakeSpacesModel(scratch, 10);
    const config = await model.claude.config();
    const reply = [
      "Think of a ring of lockers, each with a number. ",
      "A new key goes in the nearest free one going round.\n\n",
      "When a locker is added, only the keys just before it",
      " move in.",
    ];
    await model.claude.configure({
      ...config,
      replies: [{ when: EXPLAIN_MARKER, reply, pieceDelayMs: 3000 }, ...(config.replies ?? [])],
    });
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (
        await model.choose(h),
        await seed(h, (s) => ring(s, { readCardsAt: Date.now() - 3 * DAY }))
      ),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win);
      await win.getByRole("button", { name: "Ask about this idea" }).click();
      await win.getByRole("button", { name: "Explain it simpler" }).click();
      await expect(win.getByTestId("tutor-reply-text")).toContainText("only the keys just before it", {
        timeout: 20_000,
      });
      await expect(win.getByTestId("tutor-reply-text")).toHaveAttribute("data-streaming");
      await win.getByTestId("tutor").scrollIntoViewIfNeeded();
      await rest(win);
      await snap(win, "76a-idea-tutor-reply-arriving", theme);
    } finally {
      await close();
    }
  });
}

// Words from card 2 asked about: the quote above the ask box, and under it the chip that names their card.
for (const [scheme, theme] of THEMES) {
  test(`the tutor's quote and where it came from in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-tutor-");
    const model = await fakeSpacesModel(scratch, 10);
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (
        await model.choose(h),
        await seed(h, (s) => ring(s, { readCardsAt: Date.now() - 3 * DAY }))
      ),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win);
      await win.getByRole("button", { name: "Read the lesson" }).click();
      const words = win.getByRole("region", { name: "Card 2 of 3" }).getByTestId("card-text").locator("p").first();
      await expect(words).toHaveText("Card two says few move.");
      await words.evaluate((n) => {
        getSelection()?.removeAllRanges();
        getSelection()?.selectAllChildren(n);
      });
      await win.getByTestId("selection-toolbar").getByRole("button", { name: "Ask about this" }).click();
      await expect(win.getByTestId("quoted-from")).toHaveText("Card 2 · The lesson");
      await win.getByRole("textbox", { name: "Ask anything" }).fill("Why do so few keys move?");
      await rest(win);
      await snap(win, "76b-idea-tutor-quote-from-card", theme);
    } finally {
      await close();
    }
  });
}

for (const [scheme, theme] of THEMES) {
  test(`the model's thinking beside a lesson's wait, in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-thinking-");
    const model = await fakeSpacesModel(
      scratch,
      10,
      12_000,
      "The opener should make them guess before the cards explain the rule, so I will lead with a small case. ",
    );
    const { app, close } = await launch({
      env: model.env,
      before: async (h) => (await model.choose(h), await seed(h, bare)),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await open(win, "Vnodes");
      await win.getByRole("button", { name: "Start the lesson" }).click();
      const toggle = win.getByTestId("lesson-writing").getByTestId("thinking-toggle");
      await expect(toggle).toHaveText("Show thinking");
      await rest(win);
      await snap(win, "99-thinking-button", theme);
      await toggle.click();
      await expect(win.getByTestId("thinking-panel")).toContainText("The opener should make them guess");
      await rest(win);
      await snap(win, "99-thinking-panel-open", theme);
      await toggle.click(); // leave it as it was found
    } finally {
      await close();
    }
  });
}

// The Archive: two archived Spaces (one yesterday, one 25 days ago) and the sidebar's Archived entry, Delete forever's
// warning, and the empty page.
for (const [scheme, theme] of THEMES) {
  test(`the archive in ${theme}`, async () => {
    const { app, close } = await launch({
      before: (home) =>
        seed(home, async (s) => {
          s.clock.now = Date.now() - 40 * DAY;
          await s.space(B, { Basics: ["p-values"] });
          const gone = await s.space(E, { Basics: ["Kneading"] });
          s.clock.now = Date.now() - 25 * DAY;
          await s.record.archiveSpace(gone as never);
          const recent = await s.space(C, { Basics: ["Cadences"] });
          await s.record.space(recent as never).outline.set(recent as never, { icon: "guitar", colour: "hue:340" });
          s.clock.now = Date.now() - DAY;
          await s.record.archiveSpace(recent as never);
        }),
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await win.locator("aside").getByRole("button", { name: "Archived (2)" }).click();
      await expect(win.locator("[data-archived]")).toHaveCount(2);
      await rest(win);
      await snap(win, "130-archive", theme);
      // Folded to its rail, the foot's buttons stack at its bottom.
      await win.getByRole("button", { name: "Collapse the sidebar" }).click();
      await expect(
        win.getByRole("navigation", { name: "Quick actions" }).getByRole("button", { name: "Archived (2)" }),
      ).toBeVisible();
      await rest(win);
      await snap(win, "133-archive-rail", theme);
      await win.getByRole("button", { name: "Show the sidebar" }).click();
      await win.locator(`[data-archived="${E}"]`).getByRole("button", { name: "Delete forever" }).click();
      await expect(win.getByRole("dialog", { name: "Delete this Space forever?" })).toBeVisible();
      await rest(win);
      await snap(win, "131-archive-delete-forever-confirm", theme);
      await win.getByRole("dialog").getByRole("button", { name: "Delete forever" }).click();
      await win.locator(`[data-archived="${C}"]`).getByRole("button", { name: "Unarchive" }).click();
      await expect(win.getByText("Nothing is archived")).toBeVisible();
      await rest(win);
      await snap(win, "132-archive-empty", theme);
    } finally {
      await close();
    }
  });
}
