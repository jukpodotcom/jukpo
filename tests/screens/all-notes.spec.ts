/**
 * All notes in each state, both themes, into test-results/screens/notes-<nn>-<state>-<graphite|paper>.png: an idea's
 * note by Space, the highlights' margin column (a wider window), the Space notebook with the Space's highlights, a due
 * note covered, search, Recent, the export menu, a 1024 px window and a phone-sized one (list, then note), at the scale
 * the window is drawn at there (1:1), and the empty page.
 */
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { notesScene, openAllNotes, pane, row } from "../support/notes-page";
import { seed } from "../support/seed";
import { THEMES, scaled } from "../support/screens";

async function snap(win: Page, name: string, theme: string) {
  await win.mouse.move(5, 895);
  await win.evaluate(async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await win.screenshot({ path: `test-results/screens/notes-${name}-${theme}.png` });
}

/** The window at `width`×`height` CSS px, not zoomed: what a window of that size shows. */
async function plain(app: ElectronApplication, win: Page, width: number, height: number) {
  await win.setViewportSize({ width, height });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(1));
}

test("All notes, every state, both themes", async () => {
  const { app, close } = await launch({ before: async (home) => void (await notesScene(home)) });
  try {
    const win = await app.firstWindow();
    await scaled(app, win);
    await openAllNotes(win);
    await win.getByTestId("notes-page-hint").getByRole("button", { name: "Dismiss" }).click();
    // Ring is due until its material is read; the Space notebook counts for every idea of its Space, so this comes
    // first.
    for (const [scheme, theme] of THEMES) {
      await win.emulateMedia({ colorScheme: scheme });
      await row(win, "Ring").click();
      await expect(pane(win).getByTestId("due-cover")).toBeVisible();
      await snap(win, "03-due-covered", theme);
    }
    for (const [scheme, theme] of THEMES) {
      await win.emulateMedia({ colorScheme: scheme });
      await scaled(app, win);
      await win.getByRole("radio", { name: "By Space" }).click();
      await win.getByTestId("notes-search").fill("");
      await row(win, "Vnodes").click();
      await expect(pane(win).getByTestId("note-highlights")).toBeVisible();
      await snap(win, "01-by-space-idea-note", theme);

      await scaled(app, win, 1600, 1000);
      await expect(pane(win).getByTestId("highlights-margin")).toBeVisible();
      await snap(win, "01b-highlights-margin", theme);
      await scaled(app, win);

      await row(win, "Space notebook").first().click();
      await expect(pane(win).getByTestId("kept-idea").first()).toBeVisible();
      await snap(win, "02-space-notebook-highlights", theme);

      await win.getByTestId("notes-search").fill("quorum");
      await expect(win.getByTestId("notes-found")).toBeVisible();
      await row(win, "Vnodes").click();
      await snap(win, "04-search", theme);
      await win.getByTestId("notes-search").fill("");

      await win.getByRole("radio", { name: "Recent" }).click();
      await expect(win.getByRole("group", { name: "Today" })).toBeVisible();
      await snap(win, "05-recent", theme);
      await win.getByRole("radio", { name: "By Space" }).click();

      await pane(win).getByRole("button", { name: "Export" }).click();
      await expect(win.getByRole("menuitem", { name: /^Everything/ })).toBeVisible();
      await win.mouse.move(5, 895);
      await win.screenshot({ path: `test-results/screens/notes-07-export-menu-${theme}.png` });
      await win.keyboard.press("Escape");

      await plain(app, win, 1024, 768);
      await row(win, "Vnodes").click();
      await expect(win.getByTestId("notes-page")).toHaveAttribute("data-layout", "two");
      await snap(win, "08-narrow-1024", theme);

      // A phone-sized window: the sidebar folded, the list, then the note.
      await win.getByRole("button", { name: "Collapse the sidebar" }).click();
      await plain(app, win, 390, 844);
      // The rail's button has the focus, and its tooltip would cover the page.
      await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await win.mouse.move(200, 600);
      await pane(win).getByRole("button", { name: "All notes" }).click();
      await expect(win.getByTestId("note-list")).toBeVisible();
      await snap(win, "09a-phone-list", theme);
      await row(win, "Vnodes").click();
      await expect(pane(win)).toBeVisible();
      await snap(win, "09b-phone-note", theme);
      await win.getByRole("button", { name: "Show the sidebar" }).click();
    }
  } finally {
    await close();
  }
});

test("All notes with nothing yet, both themes", async () => {
  const { app, close } = await launch({
    before: (home) =>
      seed(home, async (s) => {
        await s.space("Designing data-intensive applications", {
          Replication: ["Quorums", "Lag"],
          Partitioning: ["Hashing"],
        });
        await s.space("Statistics for A/B testing", { Tests: ["p-values", "Power"] });
        await s.space("Conversational Spanish", { Verbs: ["Preterite"] });
      }),
  });
  try {
    const win = await app.firstWindow();
    await scaled(app, win);
    for (const [scheme, theme] of THEMES) {
      await win.emulateMedia({ colorScheme: scheme });
      if (theme === "graphite")
        await win.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name: "All notes" }).click();
      await expect(win.getByTestId("notes-empty")).toBeVisible();
      await snap(win, "06-empty", theme);
    }
  } finally {
    await close();
  }
});
