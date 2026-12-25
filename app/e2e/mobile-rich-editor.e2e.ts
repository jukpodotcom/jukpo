import { chromium, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { brokenMp3, countMediaErrors, recordedClip, solidPng, toneWav } from "./media-files";
import { startMobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const password = "mobile-rich-123";

type MobileDevice = { page: Page; errors: string[] };

/** How the phone is driven: a touch screen, or a mouse, as the Mobile bundle in a desktop browser is. */
type Pointer = "touch" | "mouse";

async function openDevice(browser: Browser, origin: string, pointer: Pointer): Promise<MobileDevice> {
  const touch = pointer === "touch";
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: touch, isMobile: touch });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  await page.goto(origin);
  return { page, errors };
}

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Pocket Notes");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
  await page.getByRole("button", { name: /^Personal/ }).click();
}

/** Runs `test` on a fresh phone signed in to a fresh Server, inside the Personal Space, and expects no page errors. */
async function onPhone(
  startServer: () => Promise<RunningServer>,
  run: (page: Page) => Promise<void>,
  pointer: Pointer = "touch",
): Promise<void> {
  const server = await startServer();
  const bundle = await startMobileBundleServer();
  const browser = await chromium.launch();
  try {
    const { page, errors } = await openDevice(browser, bundle.origin, pointer);
    await setUpAdmin(page, server);
    await run(page);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await bundle.stop();
  }
}

const bodyOf = (page: Page): Locator => page.getByRole("textbox", { name: "Page body" });
const toolbarOf = (page: Page): Locator => page.getByRole("toolbar", { name: "Formatting" });

/** Creates a Note in the Space or Folder on screen, names it, and leaves the cursor at the start of its body. */
async function newNote(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await page.getByLabel("Page title").fill(title);
  await expect(page.getByRole("navigation", { name: "Page path" })).toContainText(title);
  await page.getByLabel("Page title").press("Enter");
}

async function backToPersonal(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Back to Personal" }).click();
  await expect(page.getByRole("button", { name: "New", exact: true })).toBeVisible();
}

async function openNote(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: title, exact: true }).click();
  await expect(page.getByLabel("Page title")).toHaveValue(title);
}

async function tool(page: Page, label: string): Promise<void> {
  await toolbarOf(page).getByRole("button", { name: label, exact: true }).tap();
}

/** Opens the toolbar's insert sheet and taps `block` in it. */
async function insert(page: Page, block: string): Promise<void> {
  await tool(page, "Insert");
  const sheet = page.getByRole("dialog", { name: "Insert block" });
  await sheet.getByRole("menuitem", { name: block, exact: true }).tap();
  await expect(sheet).toBeHidden();
}

// Puts the cursor in the empty line every body keeps after its last Block.
async function lastLine(page: Page): Promise<void> {
  await bodyOf(page).locator(":scope > p").last().tap();
}

// Selects `word` in the Note body the way a long press would, since ProseMirror follows the page's selection.
async function selectWord(page: Page, word: string): Promise<void> {
  await bodyOf(page).evaluate((body, word) => {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      const at = text.textContent?.indexOf(word) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + word.length);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(range);
      return;
    }
    throw new Error(`No "${word}" in the Note body`);
  }, word);
}

async function expectTouchSized(controls: Locator): Promise<void> {
  const boxes = await Promise.all((await controls.all()).map((control) => control.boundingBox()));
  expect(boxes.length).toBeGreaterThan(0);
  for (const box of boxes) {
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  }
}

/** Expects `control` to be shown whole and on top, so a tap anywhere on it lands on it. */
async function expectTappable(control: Locator): Promise<void> {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeVisible();
  const missed = await control.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const points = [
      [box.left + 8, box.top + 8],
      [box.left + box.width / 2, box.top + box.height / 2],
      [box.right - 8, box.bottom - 8],
    ];
    return points.filter(([x = 0, y = 0]) => !element.contains(document.elementFromPoint(x, y)));
  });
  expect(missed).toEqual([]);
}

async function boxOf(element: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await element.boundingBox();
  if (box === null) throw new Error(`${element.toString()} is not shown`);
  return box;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflowing = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll(".editor-scroll")]
      .filter((element) => element.scrollWidth > element.clientWidth)
      .map((element) => element.className),
  );
  expect(overflowing).toEqual([]);
}

/**
 * Waits until the browser's SQLite fallback stops saving. jeep-sqlite replaces its stored copy by deleting it and then
 * writing it, so a reload between the two, such as one a save started while the page hid, loses every local change.
 */
async function waitForLocalSaves(page: Page): Promise<void> {
  let previous: number | null = null;
  await expect
    .poll(
      async () => {
        const stored = await page.evaluate(storedDatabaseDigest);
        const settled = stored !== null && stored === previous;
        previous = stored;
        return settled;
      },
      { intervals: [300] },
    )
    .toBe(true);
}

// Runs in the page: a digest of the database jeep-sqlite keeps in IndexedDB, or null while none is stored.
function storedDatabaseDigest(): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open("jeepSqliteStore");
    opening.onerror = () => reject(opening.error ?? new Error("jeepSqliteStore did not open"));
    opening.onsuccess = () => {
      const reading = opening.result.transaction("databases").objectStore("databases").get("jukpoSQLite.db");
      reading.onerror = () => reject(reading.error ?? new Error("The database could not be read"));
      reading.onsuccess = () => {
        opening.result.close();
        const stored: unknown = reading.result;
        if (!(stored instanceof Uint8Array)) return resolve(null);
        let digest = stored.length;
        for (const byte of stored) digest = (digest * 31 + byte) % 2_147_483_647;
        resolve(digest);
      };
    };
  });
}

/** A 2 × 2 red PNG. */
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR4nGP4z8DwnwGM/zMwAAAf7gP9NRsAMwAAAABJRU5ErkJggg==",
  "base64",
);

test.describe("Mobile rich Page editor", () => {
  test("adds Callouts, Tables, Dividers, and Pages from the touch insert sheet", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Trip plan");
      const body = bodyOf(page);

      await insert(page, "Callout");
      await page.keyboard.type("Remember the passports");
      const callout = body.locator('[data-type="callout"]');
      await expect(callout).toContainText("Remember the passports");
      await callout.getByRole("button", { name: "Callout type: Note" }).tap();
      const types = page.getByRole("menu", { name: "Callout type" });
      await expectTouchSized(types.getByRole("menuitemradio"));
      await types.getByRole("menuitemradio", { name: "Warning" }).tap();
      await expect(callout).toHaveAttribute("data-callout-type", "warning");

      await lastLine(page);
      await insert(page, "Table");
      const table = body.locator("table");
      const rows = table.locator("tr");
      await expect(rows).toHaveCount(3);
      await page.keyboard.type("Day");
      const tableBar = page.getByRole("toolbar", { name: "Table" });
      await expect(tableBar).toBeVisible();
      await expectTouchSized(tableBar.getByRole("button"));

      // Inside a Table, the insert sheet offers no Callout or Table to nest in a cell.
      await tool(page, "Insert");
      const sheet = page.getByRole("dialog", { name: "Insert block" });
      await expect(sheet.getByRole("menuitem", { name: "Divider" })).toBeVisible();
      await expect(sheet.getByRole("menuitem", { name: "Callout" })).toHaveCount(0);
      await expect(sheet.getByRole("menuitem", { name: "Table" })).toHaveCount(0);
      await sheet.getByRole("button", { name: "Cancel" }).tap();
      await expect(sheet).toBeHidden();

      // Each action works on the row or column holding the cursor, which stays in the cell it was in.
      const tableAction = (label: string) => tableBar.getByRole("button", { name: label, exact: true }).tap();
      await table.locator("th").nth(1).tap();
      await tableAction("Add column left");
      await tableAction("Add column right");
      await expect(rows.first().locator("th")).toHaveCount(5);
      await tableAction("Delete column");
      await expect(rows.first().locator("th")).toHaveCount(4);
      await table.locator("td").first().tap();
      await tableAction("Add row above");
      await tableAction("Add row below");
      await expect(rows).toHaveCount(5);
      await tableAction("Delete row");
      await expect(rows).toHaveCount(4);
      await expect(table.locator("th").first()).toHaveText("Day");
      await tableAction("Toggle header row");
      await expect(table.locator("th")).toHaveCount(0);
      await tableAction("Toggle header row");
      await expect(rows.first().locator("th")).toHaveCount(4);
      await expectNoHorizontalOverflow(page);

      await lastLine(page);
      await expect(tableBar).toBeHidden();
      await insert(page, "Divider");
      await expect(body.locator("hr")).toHaveCount(1);

      // A keyboard's "/" still opens the menu, and a tap picks from it.
      await lastLine(page);
      await page.keyboard.type("/quo");
      const slashMenu = page.getByRole("listbox", { name: "Insert block" });
      await slashMenu.getByRole("option", { name: "Quote", exact: true }).tap();
      await expect(slashMenu).toBeHidden();
      await page.keyboard.type("Pack light");
      await expect(body.locator("blockquote")).toHaveText("Pack light");

      await lastLine(page);
      await insert(page, "Page");
      // The new Page opens in place, ready to be named.
      await expect(page.getByLabel("Page title")).toHaveValue("");
      await page.getByLabel("Page title").fill("Packing list");
      await expect(page.getByRole("navigation", { name: "Page path" })).toContainText("Packing list");

      await backToPersonal(page);
      await openNote(page, "Trip plan");
      const pageLink = bodyOf(page).locator('[data-type="note-mention"]').getByRole("button", { name: "Packing list" });
      await expect(pageLink).toBeVisible();
      await expect(bodyOf(page).locator('[data-type="callout"]')).toContainText("Remember the passports");
      await expect(bodyOf(page).locator("table tr")).toHaveCount(4);
      await pageLink.tap();
      await expect(page.getByLabel("Page title")).toHaveValue("Packing list");
    });
  });

  test("adds folding Callouts, toggles, to-do statuses, marks, hidden comments, and footnotes by touch", async ({
    startServer,
  }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "README");
      const body = bodyOf(page);
      await page.keyboard.type("H2O and Ctrl");

      // Subscript and keys come from the touch toolbar.
      await selectWord(page, "2");
      await tool(page, "Subscript");
      await expect(body.locator("sub")).toHaveText("2");
      await selectWord(page, "Ctrl");
      await tool(page, "Keyboard key");
      await expect(body.locator("kbd")).toHaveText("Ctrl");

      // A Callout's type menu also sets its fold, and its chevron folds it.
      await lastLine(page);
      await insert(page, "Callout");
      await page.keyboard.type("Folded advice");
      const callout = body.locator('[data-type="callout"]');
      await callout.getByRole("button", { name: "Callout type: Note" }).tap();
      await page
        .getByRole("menu", { name: "Callout type" })
        .getByRole("menuitemradio", { name: "Foldable, open" })
        .tap();
      await expectTouchSized(callout.getByRole("button", { name: "Collapse callout" }));
      await callout.getByRole("button", { name: "Collapse callout" }).tap();
      await expect(callout).toHaveAttribute("data-collapsed", "true");

      await lastLine(page);
      await insert(page, "Toggle");
      await page.keyboard.type("Inside the toggle");
      const toggle = body.locator('[data-type="details"]');
      await toggle.getByLabel("Toggle summary").fill("Details");
      await toggle.getByRole("button", { name: "Close toggle" }).tap();
      await expect(body.getByText("Inside the toggle")).toBeHidden();

      // A long press on a to-do's box opens its statuses.
      await lastLine(page);
      await page.keyboard.type("- [ ] Ferry times");
      const box = body.locator('li[data-type="taskItem"] label');
      await box.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true });
      const statuses = page.getByRole("menu", { name: "To-do status" });
      await expect(statuses).toBeVisible();
      await box.dispatchEvent("pointerup", { pointerType: "touch", isPrimary: true });
      await expectTouchSized(statuses.getByRole("menuitemradio"));
      await statuses.getByRole("menuitemradio", { name: "Question" }).tap();
      await expect(body.locator('li[data-type="taskItem"]')).toHaveAttribute("data-task-status", "question");

      await lastLine(page);
      await insert(page, "Hidden comment");
      await page.keyboard.type("Private draft");
      await expect(body.locator(".hidden-comment-block")).toBeVisible();

      await lastLine(page);
      await page.keyboard.type("A claim");
      await insert(page, "Footnote");
      await page.keyboard.type("The source");
      await expect(body.locator('[data-type="footnoteDef"]')).toContainText("The source");

      // The Space's README card is read-only, so the hidden comment is gone from it.
      await backToPersonal(page);
      const readme = page.getByRole("region", { name: "README" });
      await expect(readme).toContainText("A claim");
      await expect(readme.getByText("Private draft")).toBeHidden();
      await expect(readme.locator('li[data-task-status="question"]')).toHaveCount(1);
      await expect(readme.locator('[data-type="callout"]')).toHaveAttribute("data-collapsed", "true");
      await expectNoHorizontalOverflow(page);
    });
  });

  test("draws LaTeX math and Mermaid diagrams on the phone, and only the drawings for a Reader", async ({
    startServer,
  }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "README");
      const body = bodyOf(page);

      // "$...$" becomes math as it is typed, but a price stays words; a tap opens its LaTeX.
      await page.keyboard.type("Area $\\pi r^2$ costs $5");
      const inline = body.locator('[data-type="mathInline"]');
      await expect(inline.locator(".math-shown math")).toBeVisible();
      await expect(body).toContainText("costs $5");
      await inline.locator(".math-shown").tap();
      const popover = page.getByRole("dialog", { name: "Math" });
      await expect(popover.getByLabel("LaTeX")).toHaveValue("\\pi r^2");
      await page.keyboard.press("Escape");
      await expect(popover).toBeHidden();

      // The insert sheet adds a math Block and a Mermaid diagram.
      await body.getByText("costs $5").tap();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await insert(page, "Math block");
      const block = body.locator('[data-type="mathBlock"]');
      await block.getByText("Add equation…").tap();
      await block.getByLabel("LaTeX").fill("a^2 + b^2 = c^2");
      await expect(block.locator(".math-preview math")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(block.locator(".math-shown math")).toBeVisible();

      await lastLine(page);
      await insert(page, "Mermaid diagram");
      await page.keyboard.type("sequenceDiagram\n");
      await page.keyboard.type("Ada->>Bo: Hello");
      const diagram = body.locator(".mermaid-diagram");
      await expect(diagram).toBeVisible();
      await expect.poll(() => diagram.evaluate((picture: HTMLImageElement) => picture.naturalWidth)).toBeGreaterThan(0);

      // The Space's README card is read-only: math and the diagram show, without their sources.
      await backToPersonal(page);
      const readme = page.getByRole("region", { name: "README" });
      await expect(readme.locator(".math-inline math")).toBeVisible();
      await expect(readme.locator(".math-block math")).toBeVisible();
      await expect(readme.locator(".mermaid-diagram")).toBeVisible();
      await expect(readme.locator(".code-block-wrap pre")).toBeHidden();
      await readme.locator(".math-inline .math-shown").tap();
      await expect(readme.getByRole("dialog", { name: "Math" })).toBeHidden();
      await expectNoHorizontalOverflow(page);
    });
  });

  test("links a Page from the Link page sheet and lists the linking Page under Linked from", async ({
    startServer,
  }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Packing list");
      await page.keyboard.type("Sunscreen");
      await backToPersonal(page);
      await newNote(page, "Trip plan");

      await page.keyboard.type("Check ");
      await tool(page, "Link page");
      const sheet = page.getByRole("dialog", { name: "Link page" });
      await expect(sheet.getByRole("button", { name: "Trip plan" })).toHaveCount(0);
      await sheet.getByRole("searchbox", { name: "Search pages" }).fill("pack");
      await expectTouchSized(sheet.getByRole("button", { name: "Packing list" }));
      await sheet.getByRole("button", { name: "Packing list" }).tap();
      await expect(sheet).toBeHidden();
      await page.keyboard.type("before leaving, and ");

      // A keyboard's "[[" still opens the Note menu.
      await page.keyboard.type("[[pack");
      const menu = page.getByRole("listbox", { name: "Link page" });
      await menu.getByRole("option", { name: "Packing list", exact: true }).tap();
      await expect(menu).toBeHidden();

      const mentions = bodyOf(page).locator('[data-type="note-mention"]');
      await expect(mentions).toHaveText(["Packing list", "Packing list"]);
      await expect(bodyOf(page)).toContainText("Check Packing list before leaving, and Packing list");

      await mentions.first().getByRole("button").tap();
      await expect(page.getByLabel("Page title")).toHaveValue("Packing list");
      const linkedFrom = page.getByRole("region", { name: "Linked from" });
      const linking = linkedFrom.getByRole("button", { name: /Trip plan/ });
      await expect(linking).toBeVisible();
      const box = await linking.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await linking.tap();
      await expect(page.getByLabel("Page title")).toHaveValue("Trip plan");
      await expect(page.getByRole("region", { name: "Linked from" })).toBeHidden();
    });
  });

  test("underlines, highlights, and links words from the touch toolbar", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Reading list");
      await page.keyboard.type("Read this essay soon");
      const body = bodyOf(page);

      await selectWord(page, "Read");
      await tool(page, "Underline");
      await expect(body.locator("u")).toHaveText("Read");

      await selectWord(page, "soon");
      await tool(page, "Highlight");
      await expect(body.locator("mark")).toHaveText("soon");
      await expect(body.locator("mark")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(toolbarOf(page).getByRole("button", { name: "Highlight" })).toHaveAttribute("aria-pressed", "true");

      await selectWord(page, "essay");
      await tool(page, "Link");
      const sheet = page.getByRole("dialog", { name: "Web link" });
      await expect(sheet.getByRole("button", { name: "Remove" })).toBeDisabled();
      await sheet.getByLabel("Link address").fill("essay");
      await expect(sheet.getByRole("button", { name: "Apply" })).toBeDisabled();
      await sheet.getByLabel("Link address").fill("https://example.com/essay");
      await sheet.getByRole("button", { name: "Apply" }).tap();
      await expect(sheet).toBeHidden();
      await expect(body.locator('a[href="https://example.com/essay"]')).toHaveText("essay");

      // With nothing selected, the address goes in as linked text.
      await body.locator("p").first().tap();
      await page.keyboard.press("End");
      await page.keyboard.type(" at ");
      await tool(page, "Link");
      await sheet.getByLabel("Link address").fill("https://example.com/more");
      await sheet.getByLabel("Link address").press("Enter");
      await expect(body.locator('a[href="https://example.com/more"]')).toHaveText("https://example.com/more");

      await selectWord(page, "essay");
      await expect(toolbarOf(page).getByRole("button", { name: "Link", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await tool(page, "Link");
      await expect(sheet.getByLabel("Link address")).toHaveValue("https://example.com/essay");
      await sheet.getByRole("button", { name: "Remove" }).tap();
      await expect(body.locator('a[href="https://example.com/essay"]')).toHaveCount(0);
      await expect(body.locator("a")).toHaveCount(1);
    });
  });

  test("uploads an image and a file and keeps them across a reload", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Field photos");
      const body = bodyOf(page);

      const imageChooser = page.waitForEvent("filechooser");
      await insert(page, "Image");
      await (await imageChooser).setFiles({ name: "ridge.png", mimeType: "image/png", buffer: png });
      const image = body.getByRole("img", { name: "ridge" });
      await expect(image).toHaveAttribute("src", /^blob:/);
      await expect.poll(() => image.evaluate((shown: HTMLImageElement) => shown.naturalWidth)).toBe(2);

      await lastLine(page);
      const fileChooser = page.waitForEvent("filechooser");
      await insert(page, "File");
      await (
        await fileChooser
      ).setFiles({
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Ridge notes"),
      });
      const card = body.locator('[data-type="file"]');
      await expect(card.getByRole("button", { name: "Open notes.txt" })).toBeVisible();
      await expectTouchSized(card.getByRole("button", { name: "Save a copy of notes.txt" }));
      await expectNoHorizontalOverflow(page);

      await waitForLocalSaves(page);
      await page.reload();
      await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await page.getByRole("button", { name: /^Personal/ }).click();
      await openNote(page, "Field photos");
      await expect(image).toHaveAttribute("src", /^blob:/);
      await expect.poll(() => image.evaluate((shown: HTMLImageElement) => shown.naturalWidth)).toBe(2);
      await expect(card.getByRole("button", { name: "Open notes.txt" })).toBeVisible();
    });
  });

  test("resizes a picture, plays sound and video in place, and points at a PDF page by touch", async ({
    startServer,
  }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Field media");
      const body = bodyOf(page);
      const mediaErrors = await countMediaErrors(page);
      const addFile = async (file: { name: string; mimeType: string; buffer: Buffer }) => {
        await lastLine(page);
        const chooser = page.waitForEvent("filechooser");
        await insert(page, "File");
        await (await chooser).setFiles(file);
      };

      const imageChooser = page.waitForEvent("filechooser");
      await insert(page, "Image");
      await (await imageChooser).setFiles({ name: "ridge.png", mimeType: "image/png", buffer: solidPng(400, 200) });
      const image = body.getByRole("img", { name: "ridge" });
      await expect.poll(() => image.evaluate((shown: HTMLImageElement) => shown.naturalWidth)).toBe(400);
      const frame = body.locator(".image-frame");
      const handle = frame.getByRole("slider", { name: "Image width" });
      // A touch screen shows the handle only on the selected picture.
      await expect(handle).toBeHidden();
      await image.tap();
      await expect(frame).toHaveClass(/ProseMirror-selectednode/);
      await expectTouchSized(handle);
      await expect(frame.getByRole("button", { name: "Reset size" })).toBeHidden();
      const fitted = Math.round((await boxOf(image)).width);
      const grip = await boxOf(handle);
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(grip.x + grip.width / 2 - 120, grip.y + grip.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect(image).toHaveAttribute("width", String(fitted - 120));
      await expect(image).not.toHaveAttribute("style");
      await expectTouchSized(frame.getByRole("button", { name: "Reset size" }));
      await expectNoHorizontalOverflow(page);

      await addFile({ name: "tone.wav", mimeType: "audio/wav", buffer: toneWav(1) });
      const sound = body.locator('[data-type="file"]', { hasText: "tone.wav" }).locator("audio");
      await expect(sound).toHaveAttribute("src", /^blob:/);
      await expect.poll(() => sound.evaluate((player: HTMLAudioElement) => player.duration)).toBeCloseTo(1, 1);

      await addFile({ name: "broken.mp3", mimeType: "audio/mpeg", buffer: brokenMp3 });
      const broken = body.locator('[data-type="file"]', { hasText: "broken.mp3" });
      await expect.poll(mediaErrors).toBe(1);
      await expect(broken.locator("audio")).toHaveCount(0);
      await expect(broken.getByRole("button", { name: "Open broken.mp3" })).toBeVisible();
      await expectTouchSized(broken.getByRole("button", { name: "Save a copy of broken.mp3" }));

      await addFile({ name: "clip.webm", mimeType: "video/webm", buffer: await recordedClip(page) });
      const video = body.locator('[data-type="file"]', { hasText: "clip.webm" }).locator("video");
      await expect(video).toHaveAttribute("playsinline", "");
      await expect.poll(() => video.evaluate((player: HTMLVideoElement) => player.videoWidth)).toBe(160);
      await expectNoHorizontalOverflow(page);

      await addFile({ name: "survey.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") });
      const pageField = body.getByLabel("Page of survey.pdf");
      await expect(pageField).toBeVisible();
      await expectTouchSized(pageField);
      await pageField.tap();
      await pageField.fill("4");
      await pageField.press("Enter");
      await expect(pageField).toHaveValue("4");

      await waitForLocalSaves(page);
      await page.reload();
      await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
      await page.getByRole("button", { name: /^Personal/ }).click();
      await openNote(page, "Field media");
      await expect(image).toHaveAttribute("width", String(fitted - 120));
      await expect(pageField).toHaveValue("4");
      await expect.poll(() => sound.evaluate((player: HTMLAudioElement) => player.duration)).toBeCloseTo(1, 1);
      await expect.poll(() => video.evaluate((player: HTMLVideoElement) => player.videoWidth)).toBe(160);
    });
  });

  test("finds words in a Page from the search button and steps between matches", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Orchard");
      await page.keyboard.type("Apple trees, pear trees, and one old apple tree.");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Pick every apple.");
      for (let line = 0; line < 30; line++) await page.keyboard.press("Enter");
      const body = bodyOf(page);

      await page.getByRole("button", { name: "Find in page" }).tap();
      const find = page.getByRole("search", { name: "Find in page" });
      await expect(find).toBeVisible();
      await expect(find.getByRole("textbox", { name: "Find in page" })).toBeFocused();
      await expectTouchSized(find.getByRole("button"));

      // The bar spans the screen between the back bar and the Note, covering neither.
      const findBox = await find.boundingBox();
      const backBox = await page.getByRole("button", { name: "Back to Personal" }).boundingBox();
      const noteBox = await page.locator(".editor-scroll").boundingBox();
      if (findBox === null || backBox === null || noteBox === null) throw new Error("A bar is not shown");
      expect(findBox.y).toBeGreaterThanOrEqual(backBox.y + backBox.height);
      expect(noteBox.y).toBeGreaterThanOrEqual(findBox.y + findBox.height);
      expect(findBox.width).toBeGreaterThan(340);
      expect(findBox.x + findBox.width).toBeLessThanOrEqual(390);

      // The count's words never squeeze the field or the buttons below a fingertip.
      const field = find.getByRole("textbox", { name: "Find in page" });
      await field.fill("zzz");
      await expect(find.getByRole("status")).toHaveText("No matches");
      expect((await boxOf(field)).height).toBeGreaterThanOrEqual(44);
      await expectTouchSized(find.getByRole("button"));

      await field.fill("apple");
      await expect(find.getByRole("status")).toHaveText("1 of 3");
      expect((await boxOf(field)).height).toBeGreaterThanOrEqual(44);
      await expectTouchSized(find.getByRole("button"));
      await expect(body.locator(".found")).toHaveCount(3);
      await expect(body.locator(".found.current")).toHaveText("Apple");
      await find.getByRole("button", { name: "Next match" }).tap();
      await expect(find.getByRole("status")).toHaveText("2 of 3");
      await expect(body.locator(".found").nth(1)).toHaveClass(/current/);
      await find.getByRole("button", { name: "Previous match" }).tap();
      await find.getByRole("button", { name: "Previous match" }).tap();
      await expect(find.getByRole("status")).toHaveText("3 of 3");

      await find.getByRole("button", { name: "Close find" }).tap();
      await expect(find).toBeHidden();
      await expect(body.locator(".found")).toHaveCount(0);

      // A hardware keyboard's Ctrl/Cmd+F opens it too.
      await page.keyboard.press("ControlOrMeta+f");
      await expect(find).toBeVisible();
      await find.getByRole("textbox", { name: "Find in page" }).fill("trees");
      await expect(find.getByRole("status")).toHaveText("1 of 2");
      await page.keyboard.press("Escape");
      await expect(find).toBeHidden();
    });
  });

  test("keeps a file card's save button whole for a long name and inside a Table cell", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Survey");
      const body = bodyOf(page);
      const longName = "quarterly-field-survey-of-the-northern-ridge-orchards-and-meadows-2026.txt";

      const fileChooser = page.waitForEvent("filechooser");
      await insert(page, "File");
      await (await fileChooser).setFiles({ name: longName, mimeType: "text/plain", buffer: Buffer.from("Ridge") });
      const save = body.getByRole("button", { name: `Save a copy of ${longName}` });
      await expect(save).toBeVisible();
      await expectTouchSized(save);
      await expectTappable(save);
      // The name gives up its room, cut short, rather than the button.
      const name = body.locator('[data-type="file"] .file-name');
      expect(await name.evaluate((shown) => shown.scrollWidth > shown.clientWidth)).toBe(true);
      await expectNoHorizontalOverflow(page);

      await lastLine(page);
      await insert(page, "Table");
      const firstCell = body.locator("table th").first();
      const cellChooser = page.waitForEvent("filechooser");
      await insert(page, "File");
      await (await cellChooser).setFiles({ name: "budget.txt", mimeType: "text/plain", buffer: Buffer.from("Costs") });
      const cellSave = firstCell.getByRole("button", { name: "Save a copy of budget.txt" });
      await expect(cellSave).toBeVisible();
      await expectTouchSized(cellSave);
      await expectTappable(cellSave);
      const cellBox = await boxOf(firstCell);
      const saveBox = await boxOf(cellSave);
      expect(saveBox.x).toBeGreaterThanOrEqual(cellBox.x);
      expect(saveBox.x + saveBox.width).toBeLessThanOrEqual(cellBox.x + cellBox.width);
      await expectNoHorizontalOverflow(page);

      // Six columns would leave each narrower than the button; the column keeps its room and the Table scrolls instead.
      const tableBar = page.getByRole("toolbar", { name: "Table" });
      for (let column = 0; column < 3; column++) {
        await tableBar.getByRole("button", { name: "Add column right", exact: true }).tap();
      }
      await expect(body.locator("table tr").first().locator("th")).toHaveCount(6);
      await expectTouchSized(cellSave);
      const edges = await cellSave.evaluate((button) => {
        const card = button.closest(".file-card");
        if (card === null) throw new Error("The save button is not in a file card");
        const save = button.getBoundingClientRect();
        const shown = card.getBoundingClientRect();
        const rightEdge = document.elementFromPoint(save.right - 1, save.top + save.height / 2);
        return { saveRight: save.right, cardRight: shown.right, tapsRightEdge: button.contains(rightEdge) };
      });
      expect(edges.saveRight).toBeLessThanOrEqual(edges.cardRight);
      expect(edges.tapsRightEdge).toBe(true);
      await expectTappable(cellSave);
      await expectNoHorizontalOverflow(page);
    });
  });

  test("keeps the / menu above the toolbar and out of the way of scrolling and finding", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Long note");
      const menu = page.getByRole("listbox", { name: "Insert block" });
      const popup = menu.locator("..");
      const toolbar = toolbarOf(page);

      // Opening find takes the menu away, so a tap meant for the find bar cannot pick from it.
      await page.keyboard.type("/");
      await expect(menu).toBeVisible();
      await page.getByRole("button", { name: "Find in page" }).tap();
      await expect(page.getByRole("search", { name: "Find in page" })).toBeVisible();
      await expect(menu).toBeHidden();
      await page.getByRole("button", { name: "Close find" }).tap();
      await page.keyboard.press("Backspace");
      await expect(menu).toBeHidden();

      for (let line = 1; line <= 30; line++) {
        await page.keyboard.type(`Line ${line}`);
        await page.keyboard.press("Enter");
      }

      // Typed at the foot of the screen, the menu opens above the line rather than under the toolbar.
      await page.keyboard.type("/");
      await expect(menu).toBeVisible();
      let popupBox = await boxOf(popup);
      expect(popupBox.y + popupBox.height).toBeLessThanOrEqual((await boxOf(toolbar)).y);

      // An on-screen keyboard lifts the toolbar, and the menu stays above it.
      await page.keyboard.press("Backspace");
      await expect(menu).toBeHidden();
      await page
        .locator(".mobile")
        .first()
        .evaluate((pane: HTMLElement) => {
          pane.style.setProperty("--keyboard-inset", "300px");
        });
      await expect.poll(async () => (await boxOf(toolbar)).y).toBeLessThanOrEqual(844 - 300);
      await page.keyboard.type("/");
      await expect(menu).toBeVisible();
      popupBox = await boxOf(popup);
      expect(popupBox.height).toBeGreaterThan(44);
      expect(popupBox.y + popupBox.height).toBeLessThanOrEqual((await boxOf(toolbar)).y);

      // Scrolling the "/" out of view hides the menu, and scrolling back shows it again.
      const scroller = page.locator(".editor-scroll");
      await scroller.evaluate((area) => area.scrollTo({ top: 0 }));
      await expect(menu).toBeHidden();
      await scroller.evaluate((area) => area.scrollTo({ top: area.scrollHeight }));
      await expect(menu).toBeVisible();
    });
  });

  test("hides the / menu while a wide Table scrolls its cell out of view", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Wide table");
      await insert(page, "Table");
      const tableBar = page.getByRole("toolbar", { name: "Table" });
      for (let column = 0; column < 5; column++) {
        await tableBar.getByRole("button", { name: "Add column right", exact: true }).tap();
      }
      const firstHeader = bodyOf(page).locator("table th").first();
      await expect(bodyOf(page).locator("table tr").first().locator("th")).toHaveCount(8);
      await page.keyboard.type("/");
      const menu = page.getByRole("listbox", { name: "Insert block" });
      await expect(menu).toBeVisible();

      // Scrolled just past the "/", the Table clips it while it is still on screen, so the menu goes and leaves the
      // keys alone; scrolled back, the menu returns.
      const wrapper = bodyOf(page).locator(".tableWrapper");
      const clipped = await wrapper.evaluate((area) => {
        const typed = document.getSelection()?.getRangeAt(0).getBoundingClientRect();
        if (typed === undefined) throw new Error("No cursor in the Table");
        area.scrollTo({ left: typed.right - area.getBoundingClientRect().left + 6 });
        return document.getSelection()?.getRangeAt(0).getBoundingClientRect().right ?? -1;
      });
      expect(clipped).toBeGreaterThan(0);
      await expect(menu).toBeHidden();
      await wrapper.evaluate((area) => area.scrollTo({ left: 0 }));
      await expect(menu).toBeVisible();
      await wrapper.evaluate((area) => area.scrollTo({ left: area.scrollWidth }));
      await expect(menu).toBeHidden();
      await page.keyboard.press("Enter");
      await expect(firstHeader.locator("p")).toHaveText(["/", ""]);
      await expectNoHorizontalOverflow(page);
    });
  });

  test("keeps typing at the cursor after a sheet is cancelled", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Draft");
      await page.keyboard.type("Continue ");

      await tool(page, "Insert");
      const insertSheet = page.getByRole("dialog", { name: "Insert block" });
      await insertSheet.getByRole("button", { name: "Cancel" }).tap();
      await expect(insertSheet).toBeHidden();
      await page.keyboard.type("writing");

      await tool(page, "Link page");
      const linkSheet = page.getByRole("dialog", { name: "Link page" });
      await expect(linkSheet).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(linkSheet).toBeHidden();
      await page.keyboard.type(" here");

      await tool(page, "Link");
      const webSheet = page.getByRole("dialog", { name: "Web link" });
      await expect(webSheet).toBeVisible();
      await page.touchscreen.tap(195, 40);
      await expect(webSheet).toBeHidden();
      await page.keyboard.type(" today");

      await expect(bodyOf(page)).toHaveText("Continue writing here today");
    });
  });

  test("keeps the find bar touch-sized in the Mobile layout under a mouse", async ({ startServer }) => {
    await onPhone(
      startServer,
      async (page) => {
        await newNote(page, "Orchard");
        await page.keyboard.type("Apple trees and apple pie.");
        await page.getByRole("button", { name: "Find in page" }).click();
        const find = page.getByRole("search", { name: "Find in page" });
        const field = find.getByRole("textbox", { name: "Find in page" });
        await field.fill("apple");
        await expect(find.getByRole("status")).toHaveText("1 of 2");
        await expectTouchSized(find.getByRole("button"));
        expect((await boxOf(field)).height).toBeGreaterThanOrEqual(44);
      },
      "mouse",
    );
  });

  test("disables linking, and adding a Page, inside a code block", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Snippets");
      await page.keyboard.type("Intro");
      const linkNote = toolbarOf(page).getByRole("button", { name: "Link page", exact: true });
      const webLink = toolbarOf(page).getByRole("button", { name: "Link", exact: true });
      await expect(linkNote).toBeEnabled();
      await expect(webLink).toBeEnabled();

      await page.keyboard.press("Enter");
      await tool(page, "Code block");
      await page.keyboard.type("const answer = 42;");
      await expect(bodyOf(page).locator("pre")).toContainText("const answer = 42;");
      await expect(linkNote).toBeDisabled();
      await expect(webLink).toBeDisabled();

      // A Page's link cannot go in the code's plain text either, so the insert sheet leaves it out.
      await tool(page, "Insert");
      const sheet = page.getByRole("dialog", { name: "Insert block" });
      await expect(sheet.getByRole("menuitem", { name: "Divider" })).toBeVisible();
      await expect(sheet.getByRole("menuitem", { name: "Page" })).toHaveCount(0);
      await sheet.getByRole("button", { name: "Cancel" }).tap();
      await expect(sheet).toBeHidden();
      await page.keyboard.type(" // done");
      await expect(bodyOf(page).locator("pre")).toContainText("const answer = 42; // done");

      await bodyOf(page).locator("p").first().tap();
      await expect(linkNote).toBeEnabled();
      await expect(webLink).toBeEnabled();
    });
  });

  test("types Obsidian wikilinks with aliases and block IDs and navigates to anchors", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Guide");
      const body = bodyOf(page);
      await page.keyboard.type("## Setup");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Install locally ^setup-id");
      await expect(body.locator(".block-id-tag")).toHaveText("^setup-id");

      await page.getByRole("button", { name: "Back" }).tap();
      await newNote(page, "Index");
      await page.keyboard.type("[[Guide|Quickstart]] [[Guide#^setup-id]]");
      const links = body.locator("button.note-link");
      await expect(links).toHaveText(["Quickstart", "Guide › ^setup-id"]);
      await expectNoHorizontalOverflow(page);

      await links.nth(1).tap();
      await expect(page.getByLabel("Page title")).toHaveValue("Guide");
      await expect(body.locator("p.anchor-flash")).toContainText("Install locally");
      await expectNoHorizontalOverflow(page);
    });
  });

  test("renders live transclusion embeds and query blocks on Mobile", async ({ startServer }) => {
    await onPhone(startServer, async (page) => {
      await newNote(page, "Guide");
      const body = bodyOf(page);
      await page.keyboard.type("## Setup");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Run npm install ^install-step");

      await page.getByRole("button", { name: "Back" }).tap();
      await newNote(page, "Hub");
      await page.keyboard.type("![[Guide#^install-step]]");
      const embed = body.locator("section.note-embed");
      await expect(embed.locator(".note-embed-title")).toHaveText("Guide › ^install-step");
      await expect(embed.locator(".note-embed-content")).toContainText("Run npm install");
      await expectNoHorizontalOverflow(page);

      await body.locator("p").last().tap();
      await page.keyboard.type("```query ");
      await page.keyboard.type("install");
      const queryPanel = body.locator("section.query-preview");
      const guideResult = queryPanel.locator(".query-result", {
        has: page.locator(".query-result-title", { hasText: /^Guide$/ }),
      });
      await expect(guideResult).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await guideResult.tap();
      await expect(page.getByLabel("Page title")).toHaveValue("Guide");
    });
  });
});
