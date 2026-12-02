/** An idea's note, highlights and the tutor, on the idea page with the notes panel beside it. */
import { chmod, readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { TUTOR_ASK, TUTOR_EXPLAIN } from "../support/canned/tutor";
import { MAX_MARGIN_NOTE } from "../../src/core/study/highlighting";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { DAY, ring } from "../support/ring";
import { windowUp } from "../support/ui";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";

/** The idea page. The notes panel is beside it, so the idea is named by its chip, not by its name. */
async function open(win: Page) {
  win.setDefaultTimeout(5000);
  await windowUp(win);
  await win.locator('[data-recent="Hashing"]').click();
  await win.locator("[data-area]").first().waitFor();
  const toggle = win.getByRole("button", { name: "Show the ideas of Partitioning" });
  if (await toggle.isVisible()) await toggle.click();
  await win.locator("[data-idea-chip]").first().click();
  await expect(win.getByTestId("idea-head")).toBeVisible();
}

/** The ring idea read two days ago, with a note of the learner's own; `card` is the text of its first card. */
async function seeded(home: string, options: { card?: string } = {}) {
  await seed(home, async (s) => {
    await ring(s, {
      readCardsAt: Date.now() - 2 * DAY,
      ...(options.card ? { text: { opener: "Suppose a node joins. What moves?", card: options.card } } : {}),
    });
    const spaces = (await s.record.read()).spaces;
    const handle = s.record.space(spaces[0]!.id as never);
    const idea = (await handle.state()).areas[0]!.ideas[0]!;
    const note = await handle.notes.start({ idea: idea.id });
    await handle.notes.write({ idea: idea.id }, "# Ring\n\nMy words about the ring.", note);
  });
}

/** Opens the notes panel from its rail (it starts closed). */
async function openNotes(win: Page) {
  await win.getByTestId("notes-rail").getByRole("button").click();
  await expect(win.getByTestId("notes-panel")).toBeVisible();
}

/**
 * Selects characters `from`–`to` of the `nth` paragraph of the lesson's cards, as a reader's selection, until the
 * toolbar is by them (the note's editor settling beside the page can clear a selection made as it loads).
 */
const select = (win: Page, from: number, to: number, nth = 0) =>
  expect(async () => {
    await selectOnce(win, from, to, nth);
    await expect(win.getByTestId("selection-toolbar")).toBeVisible({ timeout: 700 });
  }).toPass();
const selectOnce = (win: Page, from: number, to: number, nth: number) =>
  win.evaluate(
    ([a, b, n]) => {
      const p = document.querySelectorAll('[data-testid="card-text"] p')[n!]!;
      const node = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()!;
      const range = document.createRange();
      range.setStart(node, a!);
      range.setEnd(node, b!);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
    },
    [from, to, nth],
  );

/** The one toolbar: never more than one on the page. */
const toolbar = async (win: Page) => {
  await expect(win.getByRole("toolbar")).toHaveCount(1);
  return win.getByTestId("selection-toolbar");
};

/**
 * The idea read through, with the notes panel open beside it and its editor loaded (mounting it would clear a selection
 * made before).
 */
async function reading(win: Page) {
  await open(win);
  await openNotes(win);
  await win.getByRole("button", { name: "Read the lesson" }).click();
  await expect(win.getByTestId("notes-panel").getByTestId("note-text").first()).toBeVisible();
  return win.getByTestId("lesson-reading");
}

test(
  "one toolbar by the " +
    "words: Highlight " +
    "applies at once, is seen again when " +
    "re-reading and under the note, and " +
    "is removed from the highlight itself",
  async () => {
    const { app, close } = await launch({ before: (h) => seeded(h) });
    try {
      const win = await app.firstWindow();
      const lesson = await reading(win);
      await select(win, 0, 8);
      // The words' four ways, in one toolbar; Escape puts it away and the selection brings it back.
      const bar = await toolbar(win);
      for (const name of ["Highlight", "Note", "Ask about this", "Explain this simpler"])
        await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
      await win.keyboard.press("Escape");
      await expect(win.getByRole("toolbar")).toHaveCount(0);
      await select(win, 0, 8);
      await (await toolbar(win)).getByRole("button", { name: "Highlight", exact: true }).click();
      // At once: the words are marked, it is said, and the toolbar is now the highlight's (its note, or Remove), still
      // one.
      await expect(win.getByTestId("highlight").first()).toHaveText("Card one");
      await expect(win.getByTestId("selection-status")).toHaveText("Highlighted.");
      await expect((await toolbar(win)).getByRole("button", { name: "Remove" })).toBeVisible();
      await expect((await toolbar(win)).getByRole("button", { name: "Add note" })).toBeVisible();
      // Nothing is listed under the card: the highlight is in the words.
      await expect(lesson.getByTestId("highlights")).toHaveCount(0);
      // Gathered under the idea's note in the panel.
      await expect(win.getByTestId("notes-panel").getByTestId("highlights")).toContainText("Card one");
      // Seen again when re-reading.
      await win.getByRole("button", { name: "Back to this idea" }).click();
      await win.getByRole("button", { name: "Read the lesson" }).click();
      await expect(win.getByTestId("highlight").first()).toHaveText("Card one");
      // A selection's toolbar and a highlight's are never both up.
      await select(win, 0, 4, 1);
      await toolbar(win);
      await win.getByTestId("highlight").first().click();
      await expect((await toolbar(win)).getByRole("button", { name: "Remove" })).toBeVisible();
      await (await toolbar(win)).getByRole("button", { name: "Remove" }).click();
      await expect(win.getByTestId("highlight")).toHaveCount(0);
      await expect(win.getByRole("toolbar")).toHaveCount(0);
      await expect(win.getByTestId("notes-panel").getByTestId("highlights")).toHaveCount(0);
      // After reading a finished lesson, the way on is practice, not only back.
      await lesson.getByRole("button", { name: "Practice", exact: true }).click();
      await expect(win.getByRole("region", { name: "Practice" })).toBeVisible();
    } finally {
      await close();
    }
  },
);

test(
  "Note opens a note " +
    "under the highlighted " +
    "words that saves as it is typed, " +
    "shows a sign, is gathered under " +
    "the idea's note, and can be edited",
  async () => {
    const { app, close } = await launch({ before: (h) => seeded(h) });
    try {
      const win = await app.firstWindow();
      const lesson = await reading(win);
      await select(win, 0, 8, 1);
      await (await toolbar(win)).getByRole("button", { name: "Note", exact: true }).click();
      // Highlighted at once, and the note opened right under the words, its box focused; no toolbar beside it.
      await expect(lesson.getByTestId("highlight")).toHaveText("Card two");
      const note = win.getByTestId("note-beside");
      const box = note.getByRole("textbox", { name: "Your note on the highlight" });
      await expect(box).toBeFocused();
      await expect(win.getByRole("toolbar")).toHaveCount(0);
      // Right by the words: under them (over them when the window has no room under), never on them.
      const mark = (await lesson.getByTestId("highlight").boundingBox())!;
      const by = (await note.boundingBox())!;
      const gap = by.y >= mark.y + mark.height ? by.y - (mark.y + mark.height) : mark.y - (by.y + by.height);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(24);
      // Saved while it is still open: the sign is drawn and the panel has it.
      await win.keyboard.type("Why few?");
      await expect(note.getByTestId("note-beside-status")).toContainText("Saved");
      await expect(lesson.getByTestId("note-sign")).toBeVisible();
      await expect(win.getByTestId("notes-panel").getByTestId("margin-note")).toHaveText("Why few?");
      // Escape closes it and gives the focus back to the highlight.
      await win.keyboard.press("Escape");
      await expect(note).toHaveCount(0);
      await expect(lesson.getByTestId("highlight")).toBeFocused();
      // Edited from the highlight; a press elsewhere closes it and keeps what was typed.
      await lesson.getByTestId("highlight").click();
      await (await toolbar(win)).getByRole("button", { name: "Edit note" }).click();
      await expect(box).toHaveValue("Why few?");
      await box.press("End");
      await win.keyboard.type(" Only neighbours");
      await lesson.getByRole("heading").or(lesson.getByTestId("lesson-opener")).first().click();
      await expect(note).toHaveCount(0);
      await expect(win.getByTestId("notes-panel").getByTestId("margin-note")).toHaveText("Why few? Only neighbours");
      // Kept: there when the lesson is read again.
      await win.getByRole("button", { name: "Back to this idea" }).click();
      await win.getByRole("button", { name: "Read the lesson" }).click();
      await expect(win.getByTestId("lesson-reading").getByTestId("note-sign")).toBeVisible();
      // The box holds no more than a note keeps, so "Saved" is never said of words that were dropped.
      await win.getByTestId("lesson-reading").getByTestId("highlight").click();
      await (await toolbar(win)).getByRole("button", { name: "Edit note" }).click();
      await box.fill("x".repeat(MAX_MARGIN_NOTE + 1));
      await expect(box).toHaveValue("x".repeat(MAX_MARGIN_NOTE));
    } finally {
      await close();
    }
  },
);

/** Makes the record under `home` read-only, as a disk that refuses writes would leave it, or writable again. */
async function recordWritable(home: string, writable: boolean) {
  const walk = async (dir: string) => {
    await chmod(dir, writable ? 0o755 : 0o555);
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.isDirectory()) await walk(join(dir, e.name));
      else await chmod(join(dir, e.name), writable ? 0o644 : 0o444);
    }
  };
  await walk(join(home, "record"));
}

test(
  "a note that could " +
    "not be saved is " +
    "kept: put away and opened again " +
    "it holds the words, and they " +
    "are written as the window closes",
  async () => {
    const launched = await launch({ before: (h) => seeded(h) });
    try {
      let win = await launched.app.firstWindow();
      const lesson = await reading(win);
      await select(win, 0, 8, 1);
      await (await toolbar(win)).getByRole("button", { name: "Note", exact: true }).click();
      const note = win.getByTestId("note-beside");
      const box = note.getByRole("textbox", { name: "Your note on the highlight" });
      const status = note.getByTestId("note-beside-status");
      await expect(box).toBeFocused();
      await win.keyboard.type("Why few?");
      await expect(status).toContainText("Saved");
      await recordWritable(launched.home, false);
      try {
        await win.keyboard.type(" Only neighbours");
        await expect(status).toContainText("Not saved yet");
        // Escape puts the box away (its save fails again); opened again, it holds what was typed, still not saved.
        await win.keyboard.press("Escape");
        await expect(note).toHaveCount(0);
        await lesson.getByTestId("highlight").click();
        await (await toolbar(win)).getByRole("button", { name: "Edit note" }).click();
        await expect(box).toHaveValue("Why few? Only neighbours");
        await expect(status).toContainText("Not saved yet");
        // A press elsewhere puts it away too.
        await lesson.getByRole("heading").or(lesson.getByTestId("lesson-opener")).first().click();
        await expect(note).toHaveCount(0);
        await expect(win.getByTestId("notes-panel").getByTestId("margin-note")).toHaveText("Why few?");
      } finally {
        await recordWritable(launched.home, true);
      }
      // Nothing is open when the window closes: the words kept are written on its way out.
      win = await (await launched.reopen()).firstWindow();
      // The notes panel was left open, so it opens with the idea.
      await open(win);
      await expect(win.getByTestId("notes-panel").getByTestId("margin-note")).toHaveText("Why few? Only neighbours");
    } finally {
      await launched.close();
    }
  },
);

test(
  "the second of the same words " +
    "twice is highlighted where it was " +
    "selected, with its " +
    "toolbar and note " +
    "by it, and both can be highlighted",
  async () => {
    // "the ring" twice in the first card's paragraph, after a bold run.
    const { app, close } = await launch({
      before: (h) => seeded(h, { card: "**A node** joins the ring. Then the ring moves only nearby keys." }),
    });
    try {
      const win = await app.firstWindow();
      const lesson = await reading(win);
      // Characters of the paragraph's text ("A node" is the first six), wherever marks have cut it.
      const first = { from: 13, to: 21 },
        second = { from: 28, to: 36 };
      /** Selects the words at `w` (`select`), or says where they are drawn. */
      const words = (w: { from: number; to: number }, select: boolean) =>
        win.evaluate(
          ([a, b, sel]) => {
            const p = document.querySelector('[data-testid="card-text"] p')!;
            const range = document.createRange();
            const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
            let seen = 0;
            for (let n = walk.nextNode(); n; n = walk.nextNode()) {
              const len = (n as Text).length;
              if (a! >= seen && a! < seen + len) range.setStart(n, a! - seen);
              if (b! > seen && b! <= seen + len) range.setEnd(n, b! - seen);
              seen += len;
            }
            if (sel) {
              window.getSelection()!.removeAllRanges();
              window.getSelection()!.addRange(range);
            }
            const box = range.getBoundingClientRect();
            return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          },
          [w.from, w.to, select] as const,
        );
      const pick = (w: { from: number; to: number }) =>
        expect(async () => {
          await words(w, true);
          await expect(win.getByTestId("selection-toolbar")).toBeVisible({ timeout: 700 });
        }).toPass();
      const at = (w: { from: number; to: number }) => words(w, false);
      /** The paragraph's text before each highlight drawn in it. */
      const marked = () =>
        win.evaluate(() => {
          const p = document.querySelector('[data-testid="card-text"] p')!;
          return [...p.querySelectorAll("mark")].map((m) => {
            const r = document.createRange();
            r.setStart(p, 0);
            r.setEndBefore(m);
            return r.toString();
          });
        });
      const centre = async (l: ReturnType<Page["getByTestId"]>) => {
        const b = (await l.boundingBox())!;
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      };

      // The second selected: the second is marked, and the highlight's toolbar is over it, not the first.
      await pick(second);
      await (await toolbar(win)).getByRole("button", { name: "Highlight", exact: true }).click();
      await expect(lesson.getByTestId("highlight")).toHaveCount(1);
      await expect(lesson.getByTestId("highlight")).toHaveText("the ring");
      expect(await marked()).toEqual(["A node joins the ring. Then "]);
      await expect((await toolbar(win)).getByRole("button", { name: "Remove" })).toBeVisible();
      const bar = await centre(win.getByTestId("selection-toolbar"));
      const [one, two] = [await at(first), await at(second)];
      expect(Math.abs(bar.x - two.x)).toBeLessThan(Math.abs(bar.x - one.x));
      expect(Math.abs(bar.y - two.y)).toBeLessThan(60);
      await win.keyboard.press("Escape");

      // The first too: both are drawn, each its own, and both are gathered under the idea's note.
      await pick(first);
      await (await toolbar(win)).getByRole("button", { name: "Highlight", exact: true }).click();
      await expect(lesson.getByTestId("highlight")).toHaveCount(2);
      expect(await marked()).toEqual(["A node joins ", "A node joins the ring. Then "]);
      expect(
        new Set(
          await lesson.getByTestId("highlight").evaluateAll((ms) => ms.map((m) => m.getAttribute("data-highlight"))),
        ).size,
      ).toBe(2);
      await expect(lesson.getByTestId("highlights")).toHaveCount(0);
      await expect(win.getByTestId("notes-panel").getByTestId("highlights").getByRole("listitem")).toHaveCount(2);
      await win.keyboard.press("Escape");

      // Selecting the second again is the highlight there, not a third.
      await pick(second);
      await (await toolbar(win)).getByRole("button", { name: "Highlight", exact: true }).click();
      await expect(lesson.getByTestId("highlight")).toHaveCount(2);
      await win.keyboard.press("Escape");

      // A note on the second: the box opens under the second, and the sign follows the second.
      await lesson.getByTestId("highlight").nth(1).click();
      await (await toolbar(win)).getByRole("button", { name: "Add note" }).click();
      const note = win.getByTestId("note-beside");
      await expect(note.getByRole("textbox", { name: "Your note on the highlight" })).toBeFocused();
      const box = (await note.boundingBox())!;
      const mark = (await lesson.getByTestId("highlight").nth(1).boundingBox())!;
      expect(box.x).toBeLessThanOrEqual(mark.x + mark.width);
      expect(Math.abs(box.y - (mark.y + mark.height))).toBeLessThan(24);
      await win.keyboard.type("Only the second");
      await expect(note.getByTestId("note-beside-status")).toContainText("Saved");
      await win.keyboard.press("Escape");
      expect(
        await win.evaluate(() => {
          const sign = document.querySelector('[data-testid="card-text"] p [data-testid="note-sign"]')!;
          return (
            sign.previousElementSibling?.textContent === "the ring" &&
            sign.getAttribute("data-highlight") ===
              [...document.querySelectorAll('[data-testid="card-text"] p mark')][1]!.getAttribute("data-highlight")
          );
        }),
      ).toBe(true);
      await expect(win.getByTestId("notes-panel").getByTestId("margin-note")).toHaveText("Only the second");
    } finally {
      await close();
    }
  },
);

test(
  "by the keyboard alone: from selected " +
    "words Tab reaches the " +
    "toolbar, a highlight " +
    "is reached with Tab and opened with " +
    "Enter, and its note written and closed",
  async () => {
    const { app, close } = await launch({ before: (h) => seeded(h) });
    try {
      const win = await app.firstWindow();
      const lesson = await reading(win);
      // Words selected as a screen reader or caret browsing would; from here on, only keys.
      // Escape from the toolbar gives the focus back where it was before Tab took it there.
      const practice = lesson.getByRole("button", { name: "Practice", exact: true });
      await practice.focus();
      await select(win, 0, 8);
      await win.keyboard.press("Tab");
      await expect((await toolbar(win)).getByRole("button", { name: "Highlight", exact: true })).toBeFocused();
      await win.keyboard.press("Escape");
      await expect(win.getByRole("toolbar")).toHaveCount(0);
      await expect(practice).toBeFocused();
      await select(win, 0, 8);
      await expect(win.getByTestId("selection-status")).toContainText("Tab goes to the toolbar");
      await win.keyboard.press("Tab");
      await expect((await toolbar(win)).getByRole("button", { name: "Highlight", exact: true })).toBeFocused();
      await win.keyboard.press("Enter");
      await expect(lesson.getByTestId("highlight")).toHaveText("Card one");
      // The highlight's toolbar keeps the focus; the arrows move along it.
      await expect((await toolbar(win)).getByRole("button", { name: "Add note" })).toBeFocused();
      await win.keyboard.press("ArrowRight");
      await expect((await toolbar(win)).getByRole("button", { name: "Remove" })).toBeFocused();
      await win.keyboard.press("ArrowLeft");
      await win.keyboard.press("Enter");
      await expect(win.getByRole("textbox", { name: "Your note on the highlight" })).toBeFocused();
      await win.keyboard.type("Mine");
      await win.keyboard.press("Escape");
      await expect(lesson.getByTestId("highlight")).toBeFocused();
      await expect(win.getByTestId("notes-panel").getByTestId("margin-note")).toHaveText("Mine");
      // Escape puts the highlight's toolbar away, the focus stays on the highlight; Enter brings it back, and Remove
      // takes it off.
      await win.keyboard.press("Enter");
      await expect((await toolbar(win)).getByRole("button", { name: "Edit note" })).toBeFocused();
      await win.keyboard.press("Escape");
      await expect(win.getByRole("toolbar")).toHaveCount(0);
      await expect(lesson.getByTestId("highlight")).toBeFocused();
      await win.keyboard.press("Enter");
      await win.keyboard.press("ArrowRight");
      await win.keyboard.press("Enter");
      await expect(lesson.getByTestId("highlight")).toHaveCount(0);
      await expect(win.getByTestId("selection-status")).toHaveText("Highlight removed.");
      await expect(lesson.getByTestId("card-text").first()).toBeFocused();
    } finally {
      await close();
    }
  },
);

test(
  "a highlight and its " +
    "note kept before " +
    "this are shown in the words and " +
    "can be removed, and one the text " +
    "cannot show is listed under its card",
  async () => {
    const { app, close } = await launch({
      before: (h) =>
        seed(h, async (s) => {
          await ring(s, { readCardsAt: Date.now() - 2 * DAY });
          const handle = s.record.space((await s.record.read()).spaces[0]!.id as never);
          const idea = (await handle.state()).areas[0]!.ideas[0]!;
          await handle.notes.write(
            { idea: idea.id },
            "# Ring\n\nMy words about the ring.",
            await handle.notes.start({ idea: idea.id }),
          );
          const lesson = (await handle.teaching.lesson(idea.id))!;
          const card = lesson.cards[0]!.card;
          await handle.evidence.highlight({
            idea: idea.id,
            lesson: lesson.id,
            card,
            quote: "Card one",
            note: "made with the old bar",
          });
          await handle.evidence.highlight({
            idea: idea.id,
            lesson: lesson.id,
            card,
            quote: "words no longer in the card",
          });
        }),
    });
    try {
      const win = await app.firstWindow();
      const lesson = await reading(win);
      await expect(lesson.getByTestId("highlight")).toHaveText("Card one");
      await expect(lesson.getByTestId("note-sign")).toBeVisible();
      await expect(lesson.getByTestId("highlights")).toHaveText(/words no longer in the card/);
      await lesson.getByTestId("highlight").click();
      await (await toolbar(win)).getByRole("button", { name: "Edit note" }).click();
      await expect(win.getByRole("textbox", { name: "Your note on the highlight" })).toHaveValue(
        "made with the old bar",
      );
      await win.keyboard.press("Escape");
      await lesson.getByRole("button", { name: /Remove highlight: words no longer/ }).click();
      await expect(lesson.getByTestId("highlights")).toHaveCount(0);
    } finally {
      await close();
    }
  },
);

test("Explain it simpler and Ask anything stream a reply from the model", async () => {
  const scratch = await scratchDir("jukpo-e2e-tutor-");
  const model = await fakeSpacesModel(scratch);
  const { app, close } = await launch({
    env: model.env,
    before: async (h) => (await model.choose(h), await seeded(h)),
  });
  try {
    const win = await app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Ask about this idea" }).click();
    await win.getByRole("button", { name: "Explain it simpler" }).click();
    await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_EXPLAIN);
    // The reply on screen is the idea's material read: a question asked beside it is practice.
    await win.getByRole("button", { name: "Practice" }).first().click();
    await expect(win.getByTestId("practice-tag")).toContainText("You read this");
    await win.getByRole("button", { name: "Back to this idea" }).click();
    await win.getByRole("textbox", { name: "Ask anything" }).fill("Why only neighbours?");
    await win.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(win.getByTestId("tutor-reply")).toContainText(TUTOR_ASK);
    await expect(win.getByTestId("tutor-reply")).toContainText("You asked: Why only neighbours?");
  } finally {
    await close();
  }
});
