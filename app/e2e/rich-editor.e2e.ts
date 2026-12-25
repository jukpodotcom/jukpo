import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./launch";
import { brokenMp3, countMediaErrors, recordedClip, solidPng, toneWav } from "./media-files";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const password = "rich-editor-pass-1";

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Studio");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("button", { name: "Personal", exact: true })).toBeVisible();
}

const sidebarOf = (page: Page): Locator => page.getByRole("navigation", { name: "Space sidebar" });
const bodyOf = (page: Page): Locator => page.getByRole("textbox", { name: "Page body" });

/** Creates a Note, names it, and leaves the cursor at the start of its body. */
async function newNote(page: Page, title: string): Promise<void> {
  await sidebarOf(page).getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await page.getByLabel("Page title").fill(title);
  await expect(page.getByRole("tab", { name: title })).toBeVisible();
  await page.getByLabel("Page title").press("Enter");
}

/** Types "/" and `query`, then picks `option` from the menu that opens. */
async function slash(page: Page, query: string, option: string): Promise<void> {
  await page.keyboard.type(`/${query}`);
  const menu = page.getByRole("listbox", { name: "Insert block" });
  await expect(menu.getByRole("option", { name: option, exact: true })).toBeVisible();
  await menu.getByRole("option", { name: option, exact: true }).click();
  await expect(menu).toBeHidden();
}

/** Types "[[" and `query`, then picks `option` with Enter, as a writer would without leaving the keyboard. */
async function linkNote(page: Page, query: string, option: string): Promise<void> {
  await page.keyboard.type(`[[${query}`);
  const menu = page.getByRole("listbox", { name: "Link page" });
  await expect(menu.getByRole("option", { name: option, exact: true })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
}

// Puts the cursor in the empty line every body keeps after its last Block.
async function lastLine(page: Page): Promise<void> {
  await bodyOf(page).locator(":scope > p").last().click();
}

// Selects `word` in the Note body the way a double-click would, since ProseMirror follows the page's selection.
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

// Pastes `data`, by type such as "text/plain" or "text/html", at the cursor in the Page body, as the system
// clipboard would.
async function paste(page: Page, data: Record<string, string>): Promise<void> {
  await bodyOf(page).evaluate((body, data) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(data)) clipboardData.setData(type, value);
    body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, data);
}

// Copies the selection in the Note body as the system clipboard would receive it, by type.
async function copy(page: Page): Promise<Record<string, string>> {
  return bodyOf(page).evaluate((body) => {
    const clipboardData = new DataTransfer();
    body.dispatchEvent(new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }));
    return { "text/html": clipboardData.getData("text/html"), "text/plain": clipboardData.getData("text/plain") };
  });
}

/** A 2 × 2 red PNG. */
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR4nGP4z8DwnwGM/zMwAAAf7gP9NRsAMwAAAABJRU5ErkJggg==",
  "base64",
);

/** A one-page, 200 × 100 point PDF filled with a red rectangle. */
function redRectanglePdf(): Buffer {
  const content = "1 0 0 rg 0 0 200 100 re f";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

// Picks `file` in the file chooser that choosing the "/" menu's `option` opens.
async function upload(page: Page, option: string, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent("filechooser");
  await slash(page, option.toLowerCase(), option);
  await (await chooser).setFiles(file);
}

async function withApp(server: () => Promise<RunningServer>, run: (app: LaunchedApp) => Promise<void>) {
  const running = await server();
  const app = await launchApp();
  try {
    await setUpAdmin(app.page, running);
    await run(app);
    expect(app.errors).toEqual([]);
  } finally {
    await app.close();
  }
}

test.describe("Desktop rich Page editor", () => {
  test("adds Callouts, resizable Tables, Dividers, and Pages from the slash menu", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Trip plan");
      const body = bodyOf(page);

      await slash(page, "call", "Callout");
      await page.keyboard.type("Remember the passports");
      const callout = body.locator('[data-type="callout"]');
      await expect(callout).toContainText("Remember the passports");
      await expect(callout).toHaveAttribute("data-callout-type", "note");
      await callout.getByRole("button", { name: "Callout type: Note" }).click();
      await page.getByRole("menu", { name: "Callout type" }).getByRole("menuitemradio", { name: "Warning" }).click();
      await expect(callout).toHaveAttribute("data-callout-type", "warning");
      await expect(callout.getByLabel("Callout title")).toHaveAttribute("placeholder", "Warning");

      await lastLine(page);
      await slash(page, "table", "Table");
      const table = body.locator("table");
      await expect(table.locator("tr")).toHaveCount(3);
      await expect(table.locator("tr").first().locator("th")).toHaveCount(3);
      const tableMenu = page.getByRole("toolbar", { name: "Table" });
      await expect(tableMenu).toBeVisible();
      await page.keyboard.type("Day");
      await tableMenu.getByRole("button", { name: "Add row" }).click();
      await expect(table.locator("tr")).toHaveCount(4);
      await tableMenu.getByRole("button", { name: "Add column" }).click();
      await expect(table.locator("tr").first().locator("th")).toHaveCount(4);
      await expect(table.locator("th").first()).toHaveText("Day");
      await expect(table.locator(".column-resize-handle, colgroup col").first()).toBeAttached();

      await lastLine(page);
      await expect(tableMenu).toBeHidden();
      await slash(page, "divider", "Divider");
      await expect(body.locator("hr")).toHaveCount(1);

      await lastLine(page);
      await slash(page, "page", "Page");
      // The new Page opens in this tab, ready to be named.
      await expect(page.getByLabel("Page title")).toHaveValue("");
      await page.getByLabel("Page title").fill("Packing list");
      await expect(page.getByRole("tab", { name: "Packing list" })).toBeVisible();

      await sidebarOf(page).getByRole("button", { name: "Trip plan", exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Trip plan");
      const pageLink = bodyOf(page).locator('[data-type="note-mention"]').getByRole("button", { name: "Packing list" });
      await expect(pageLink).toBeVisible();
      await expect(bodyOf(page).locator('[data-type="callout"]')).toContainText("Remember the passports");
      await expect(bodyOf(page).locator("table tr")).toHaveCount(4);
      await pageLink.click();
      await expect(page.getByLabel("Page title")).toHaveValue("Packing list");
    });
  });

  test("offers Headings 4 to 6, keeps Callouts out of Tables, and steps out of Callouts", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Outline");
      const body = bodyOf(page);
      for (const level of [4, 5, 6]) {
        await slash(page, `heading ${level}`, `Heading ${level}`);
        await page.keyboard.type(`Level ${level}`);
        await page.keyboard.press("Enter");
      }
      await expect(body.locator("h4")).toHaveText("Level 4");
      await expect(body.locator("h5")).toHaveText("Level 5");
      await expect(body.locator("h6")).toHaveText("Level 6");

      // Enter on a Callout's empty last line leaves it for a plain line below.
      await slash(page, "call", "Callout");
      await page.keyboard.type("Inside");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Outside");
      const callouts = body.locator('[data-type="callout"]');
      await expect(callouts).toHaveCount(1);
      await expect(callouts.locator(".callout-content > p")).toHaveText(["Inside"]);
      await expect(body.locator(":scope > p", { hasText: "Outside" })).toHaveCount(1);

      // Backspace at the start of a Callout, empty or not, turns its line back into plain text.
      await page.keyboard.press("Enter");
      await slash(page, "call", "Callout");
      await expect(callouts).toHaveCount(2);
      await page.keyboard.press("Backspace");
      await expect(callouts).toHaveCount(1);
      await slash(page, "call", "Callout");
      await page.keyboard.type("Unwrapped");
      await page.keyboard.press("Home");
      await page.keyboard.press("Backspace");
      await expect(callouts).toHaveCount(1);
      await expect(body.locator(":scope > p", { hasText: "Unwrapped" })).toHaveCount(1);

      await lastLine(page);
      await slash(page, "table", "Table");
      const menu = page.getByRole("listbox", { name: "Insert block" });
      await page.keyboard.type("/");
      await expect(menu.getByRole("option", { name: "Heading 4", exact: true })).toBeVisible();
      await expect(menu.getByRole("option", { name: "Callout", exact: true })).toHaveCount(0);
      await expect(menu.getByRole("option", { name: "Table", exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(body.locator("table [data-type='callout'], table table")).toHaveCount(0);
    });
  });

  test("strips frames from pasted HTML and pastes Markdown as Blocks", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Pasted");
      const body = bodyOf(page);

      // Inline handlers and styles are left to sanitize.test.ts: Chromium logs a blocked CSP report for any it parses.
      await paste(page, {
        "text/html":
          '<p>Before</p><iframe src="https://example.com/embed" title="Sneaky">Fallback</iframe>' +
          "<p>After</p><script>window.pasted = true</script>",
        "text/plain": "Before\nAfter",
      });
      await expect(body.locator(":scope > p").first()).toHaveText("Before");
      await expect(body.locator(":scope > p", { hasText: "After" })).toHaveCount(1);
      await expect(page.locator("iframe")).toHaveCount(0);
      await expect(body).not.toContainText("Fallback");
      expect(await page.evaluate(() => "pasted" in window)).toBe(false);

      await lastLine(page);
      await paste(page, { "text/plain": "Just plain words" });
      await expect(body.locator(":scope > p", { hasText: "Just plain words" })).toHaveCount(1);

      await lastLine(page);
      const markdown = [
        "## Packing",
        "",
        "- [x] Passport",
        "- [ ] Charger",
        "",
        "> [!TIP]",
        "> Roll **clothes**.",
        "",
        "| Day | Place |",
        "| --- | --- |",
        "| 1 | Lisbon |",
        "",
        "```bash",
        "echo hi",
        "```",
      ].join("\n");
      await paste(page, { "text/plain": markdown });
      await expect(body.locator("h2")).toHaveText("Packing");
      await expect(body.locator('ul[data-type="taskList"] > li')).toHaveCount(2);
      await expect(body.locator('ul[data-type="taskList"] > li[data-checked="true"] > div')).toHaveText("Passport");
      const callout = body.locator('[data-type="callout"]');
      await expect(callout).toHaveAttribute("data-callout-type", "tip");
      await expect(callout.locator("strong")).toHaveText("clothes");
      await expect(body.locator("table th")).toHaveText(["Day", "Place"]);
      await expect(body.locator("table td")).toHaveText(["1", "Lisbon"]);
      await expect(body.locator("pre code")).toHaveText("echo hi");
      await expect(body.getByLabel("Code language")).toHaveValue("bash");
    });
  });

  test("writes typed, folding, nested Callouts, toggles, to-do statuses, keys, hidden comments, and footnotes", async ({
    startServer,
  }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "README");
      const body = bodyOf(page);

      // A Callout takes its type and fold from its menu, a title in its header, and another Callout inside it.
      await slash(page, "call", "Callout");
      await page.keyboard.type("Outer words");
      const outer = body.locator('[data-type="callout"]').first();
      const types = page.getByRole("menu", { name: "Callout type" });
      await outer.getByRole("button", { name: "Callout type: Note" }).click();
      await types.getByRole("menuitemradio", { name: "Danger" }).click();
      await expect(outer).toHaveAttribute("data-callout-type", "danger");
      await outer.getByRole("button", { name: "Callout type: Danger" }).click();
      await types.getByRole("menuitemradio", { name: "Foldable, open" }).click();
      await outer.getByLabel("Callout title").fill("Heads up");
      await body.getByText("Outer words").click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await slash(page, "call", "Callout");
      await page.keyboard.type("Inner words");
      await expect(outer.locator('[data-type="callout"]')).toContainText("Inner words");
      await outer.getByRole("button", { name: "Collapse callout" }).click();
      await expect(outer).toHaveAttribute("data-collapsed", "true");
      await expect(body.getByText("Outer words")).toBeHidden();

      // A toggle opens from ">>> " and folds its Blocks under its summary.
      await lastLine(page);
      await page.keyboard.type(">>> Folded words");
      const toggle = body.locator('[data-type="details"]');
      await toggle.getByLabel("Toggle summary").fill("More");
      await toggle.getByRole("button", { name: "Close toggle" }).click();
      await expect(toggle).toHaveAttribute("data-open", "false");
      await expect(body.getByText("Folded words")).toBeHidden();

      // To-dos take Obsidian's statuses as typed, from a right-click on the box, and done from a tick.
      await lastLine(page);
      await page.keyboard.type("- [-] Call the ferry");
      await page.keyboard.press("Enter");
      await page.keyboard.type("[?] Rent a car");
      const toDos = body.locator('li[data-type="taskItem"]');
      await expect(toDos.nth(0)).toHaveAttribute("data-task-status", "cancelled");
      await expect(toDos.nth(1)).toHaveAttribute("data-task-status", "question");
      await toDos.nth(1).getByRole("checkbox").click({ button: "right" });
      await page.getByRole("menu", { name: "To-do status" }).getByRole("menuitemradio", { name: "Done" }).click();
      await expect(toDos.nth(1)).toHaveAttribute("data-checked", "true");
      await toDos.nth(0).getByRole("checkbox").click();
      await expect(toDos.nth(0)).toHaveAttribute("data-task-status", "done");

      // Keys and superscript come from the selection bar's More formatting.
      await lastLine(page);
      await page.keyboard.type("Press Ctrl for x2 now");
      const bubble = page.getByRole("toolbar", { name: "Selection formatting" });
      await selectWord(page, "Ctrl");
      await bubble.getByRole("button", { name: "More formatting" }).click();
      await bubble.getByRole("button", { name: "Keyboard key" }).click();
      await expect(body.locator("kbd")).toHaveText("Ctrl");
      await bubble.getByRole("button", { name: "More formatting" }).click();
      await expect(bubble.getByRole("button", { name: "Superscript" })).toBeHidden();
      await selectWord(page, "x2");
      await bubble.getByRole("button", { name: "More formatting" }).click();
      await bubble.getByRole("button", { name: "Superscript" }).click();
      await expect(body.locator("sup")).toHaveText("x2");

      // A hidden comment shows, muted, while the Page is edited.
      await body.getByText("now").click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Shown %%only mine%% words");
      await expect(body.locator(".hidden-comment")).toHaveText("only mine");
      await expect(body.locator(".hidden-comment")).toBeVisible();

      // A footnote numbers itself and adds its definition; an inline one keeps its words in a popover.
      await body.getByText("Shown").click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("A claim ");
      await slash(page, "foot", "Footnote");
      await page.keyboard.type("The source");
      const definition = body.locator('[data-type="footnoteDef"]');
      await expect(definition).toContainText("[^1]");
      await expect(definition).toContainText("The source");
      await lastLine(page);
      await page.keyboard.type("Aside^[a quiet note]");
      await body.getByRole("button", { name: "Inline footnote" }).click();
      await expect(page.getByRole("dialog", { name: "Footnote" }).getByLabel("Footnote text")).toHaveValue(
        "a quiet note",
      );
      await page.keyboard.press("Escape");
      await body.getByRole("button", { name: "Footnote 1" }).click();
      await page.keyboard.type("See ");
      await expect(definition).toContainText("See The source");

      // The overview's README is read-only: hidden comments are gone, and folding is the viewer's own.
      await sidebarOf(page).getByRole("button", { name: "Open Personal overview" }).click();
      const readme = page.getByRole("region", { name: "README" });
      await expect(readme).toContainText("Shown");
      await expect(readme.getByText("only mine")).toBeHidden();
      const shownCallout = readme.locator('[data-type="callout"]').first();
      await expect(shownCallout).toHaveAttribute("data-collapsed", "true");
      await expect(shownCallout.getByLabel("Callout title").first()).toBeDisabled();
      await shownCallout.getByRole("button", { name: "Expand callout" }).click();
      await expect(readme.getByText("Outer words")).toBeVisible();
      await expect(readme.locator('li[data-task-status="done"]')).toHaveCount(2);

      await sidebarOf(page).getByRole("button", { name: "README", exact: true }).click();
      await expect(bodyOf(page).locator('[data-type="callout"]').first()).toHaveAttribute("data-collapsed", "true");
      await expect(bodyOf(page).locator(".hidden-comment")).toBeVisible();
    });
  });

  test("draws LaTeX math and Mermaid diagrams on the Device, under the strict policy, for Editors and Readers", async ({
    startServer,
  }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "README");
      const body = bodyOf(page);

      // "$...$" becomes math as it is typed, but a price stays words; its LaTeX edits in a popover.
      await page.keyboard.type("Energy $E = mc^2$ costs $5 or $10 today");
      const inline = body.locator('[data-type="mathInline"]');
      await expect(inline).toHaveCount(1);
      await expect(inline.locator(".math-shown math")).toBeVisible();
      await expect(body).toContainText("costs $5 or $10 today");
      await inline.locator(".math-shown").click();
      const popover = page.getByRole("dialog", { name: "Math" });
      await expect(popover.getByLabel("LaTeX")).toHaveValue("E = mc^2");
      await popover.getByLabel("LaTeX").fill("E = mc^3");
      await expect(popover.locator(".math-preview annotation")).toHaveText("E = mc^3");
      await page.keyboard.press("Escape");
      await expect(popover).toBeHidden();
      await expect(inline.locator(".math-shown annotation")).toHaveText("E = mc^3");

      // "$$ " opens a math Block, edited beside its live preview.
      await body.getByText("today").click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("$$ ");
      const block = body.locator('[data-type="mathBlock"]');
      await block.getByText("Add equation…").click();
      await expect(block.locator(".math-shown")).toBeHidden();
      await block.getByLabel("LaTeX").fill("\\int_0^1 x\\,dx");
      await expect(block.locator(".math-preview math")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(block.getByLabel("LaTeX")).toBeHidden();
      await expect(block.locator(".math-shown math")).toHaveAttribute("display", "block");

      // A ```mermaid block draws its diagram below its source, and names a syntax error in place of it.
      await lastLine(page);
      await page.keyboard.type("```mermaid ");
      await page.keyboard.type("flowchart LR\n");
      await page.keyboard.type("A[Draft] --> B[Done]");
      const diagram = body.locator(".mermaid-diagram");
      await expect(diagram).toBeVisible();
      await expect(diagram).toHaveAttribute("src", /^data:image\/svg\+xml/);
      await expect.poll(() => diagram.evaluate((picture: HTMLImageElement) => picture.naturalWidth)).toBeGreaterThan(0);
      await page.keyboard.type(" -->");
      await expect(body.locator(".mermaid-error")).toContainText("Diagram error:");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Backspace");
      await expect(diagram).toBeVisible();

      // The diagram draws again in the other scheme.
      const lightDiagram = await diagram.getAttribute("src");
      const dark = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
      await page.evaluate((scheme) => (document.documentElement.dataset.scheme = scheme), dark ? "light" : "dark");
      await expect(diagram).not.toHaveAttribute("src", lightDiagram ?? "");
      await page.evaluate(() => delete document.documentElement.dataset.scheme);

      // The overview's README is read-only: math and the diagram show, with no source or popover to open.
      await sidebarOf(page).getByRole("button", { name: "Open Personal overview" }).click();
      const readme = page.getByRole("region", { name: "README" });
      await expect(readme.locator(".math-inline math")).toBeVisible();
      await expect(readme.locator(".math-block math")).toBeVisible();
      await expect(readme.locator(".mermaid-diagram")).toBeVisible();
      await expect(readme.locator(".code-block-wrap pre")).toBeHidden();
      await expect(readme.getByRole("combobox", { name: "Code language" })).toBeHidden();
      await readme.locator(".math-inline .math-shown").click();
      await expect(readme.getByRole("dialog", { name: "Math" })).toBeHidden();
      await readme.locator(".math-block .math-shown").click();
      await expect(readme.getByLabel("LaTeX")).toHaveCount(2);
      await expect(readme.getByLabel("LaTeX").first()).toBeHidden();
      await expect(readme.getByLabel("LaTeX").last()).toBeHidden();
    });
  });

  test("goes Back and Forward between the Pages viewed", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "First");
      await newNote(page, "Second");
      const title = page.getByLabel("Page title");
      const back = page.getByRole("button", { name: "Back", exact: true });
      const forward = page.getByRole("button", { name: "Forward", exact: true });
      await expect(forward).toBeDisabled();

      await back.click();
      await expect(title).toHaveValue("First");
      await expect(back).toBeDisabled();
      await forward.click();
      await expect(title).toHaveValue("Second");
      await expect(forward).toBeDisabled();

      await bodyOf(page).click();
      await page.keyboard.press("ControlOrMeta+[");
      await expect(title).toHaveValue("First");
      await bodyOf(page).click();
      await page.keyboard.press("ControlOrMeta+]");
      await expect(title).toHaveValue("Second");

      // Outside text, Alt+Left and Right step too.
      await page.locator(".crumb.current").click();
      await page.keyboard.press("Alt+ArrowLeft");
      await expect(title).toHaveValue("First");
      await page.keyboard.press("Alt+ArrowRight");
      await expect(title).toHaveValue("Second");

      // Viewing another Note from the middle of the history drops what Forward held.
      await back.click();
      await expect(title).toHaveValue("First");
      await newNote(page, "Third");
      await expect(forward).toBeDisabled();
      await back.click();
      await expect(title).toHaveValue("First");

      // Each tab keeps its own history: a new blank tab starts empty, and navigating in it leaves tab 1 untouched.
      await page.getByRole("button", { name: "New tab", exact: true }).click();
      await expect(title).toBeHidden();
      await expect(back).toBeDisabled();
      await expect(forward).toBeDisabled();
      await page.keyboard.press("ControlOrMeta+[");
      await page.keyboard.press("ControlOrMeta+]");
      await expect(title).toBeHidden();

      await sidebarOf(page).getByRole("button", { name: "Second", exact: true }).click();
      await expect(title).toHaveValue("Second");
      await expect(back).toBeDisabled();
      await sidebarOf(page).getByRole("button", { name: "Third", exact: true }).click();
      await expect(title).toHaveValue("Third");
      await back.click();
      await expect(title).toHaveValue("Second");

      // Switching back to the first tab restores its own Forward entry without losing tab 2's history.
      await page.getByRole("tab", { name: "First" }).click();
      await expect(title).toHaveValue("First");
      await expect(back).toBeDisabled();
      await expect(forward).toBeEnabled();
      await forward.click();
      await expect(title).toHaveValue("Third");
    });
  });

  test("links Pages with [[ and lists the linking Page under Linked from", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Packing list");
      await page.keyboard.type("Sunscreen");
      await newNote(page, "Trip plan");

      await page.keyboard.type("Check ");
      await linkNote(page, "pack", "Packing list");
      await page.keyboard.type("before leaving");

      const body = bodyOf(page);
      await expect(body.locator('[data-type="note-mention"]')).toHaveText("Packing list");

      await sidebarOf(page).getByRole("button", { name: "Packing list", exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Packing list");
      const linkedFrom = page.getByRole("region", { name: "Linked from" });
      await expect(linkedFrom.getByRole("button", { name: /Trip plan/ })).toBeVisible();
      await linkedFrom.getByRole("button", { name: /Trip plan/ }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Trip plan");
      await expect(page.getByRole("region", { name: "Linked from" })).toBeHidden();
    });
  });

  test("pastes a Page link as a link only in its own Space, and as its title elsewhere", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Packing list");
      await newNote(page, "Trip plan");
      await page.keyboard.type("Check ");
      await linkNote(page, "pack", "Packing list");
      await page.keyboard.type("soon");
      const links = bodyOf(page).locator('[data-type="note-mention"]');
      await expect(links).toHaveCount(1);

      await bodyOf(page).press("ControlOrMeta+a");
      const copied = await copy(page);
      expect(copied["text/html"]).toContain("data-space=");
      expect(copied["text/html"]).toContain("Packing list");
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.press("Enter");
      await paste(page, copied);
      await expect(links).toHaveCount(2);

      // Another Space holds no such Note, so the link arrives as the words it showed and links nothing.
      await page.getByRole("button", { name: "New space" }).click();
      await page.getByLabel("Space name").fill("Research");
      await page.getByRole("button", { name: "Create space" }).click();
      await expect(page.getByRole("button", { name: "Research", exact: true })).toBeVisible();
      await newNote(page, "Elsewhere");
      await paste(page, copied);
      await expect(bodyOf(page)).toContainText("Check Packing list soon");
      await expect(links).toHaveCount(0);
    });
  });

  test("keeps the Turn into menus inside the window at the bottom of a Page", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Long note");
      await page.keyboard.type("Top line");
      for (let line = 0; line < 40; line++) await page.keyboard.press("Enter");
      await page.keyboard.type("Bottom line");
      const bottomLine = bodyOf(page).getByText("Bottom line");
      // Just above the window's bottom edge, where a menu opening downward has no room.
      await bottomLine.evaluate((line) => {
        const surface = line.closest(".note-surface");
        if (surface === null) throw new Error("The Note is not in a scrolling surface");
        surface.scrollTop += line.getBoundingClientRect().bottom - (window.innerHeight - 40);
      });
      const windowHeight = await page.evaluate(() => window.innerHeight);
      const expectInsideWindow = async (shown: Locator) => {
        await expect
          .poll(async () => {
            const box = await shown.boundingBox();
            return box !== null && box.y >= 0 && box.y + box.height <= windowHeight;
          })
          .toBe(true);
      };

      await bottomLine.hover();
      const grip = page.getByRole("button", { name: "Drag to move, click for block options" });
      await expect(grip).toBeVisible();
      await grip.click();
      const blockMenu = page.getByRole("menu", { name: "Block options" });
      await blockMenu.getByRole("menuitem", { name: "Turn into" }).click();
      await expect(blockMenu.getByRole("menuitemradio", { name: "Heading 2" })).toBeVisible();
      await expectInsideWindow(blockMenu);
      await expect(blockMenu.getByRole("menuitem", { name: "Duplicate" })).toBeInViewport({ ratio: 1 });
      await expect(blockMenu.getByRole("menuitem", { name: "Delete" })).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(blockMenu).toBeHidden();

      await selectWord(page, "Bottom");
      const bubble = page.getByRole("toolbar", { name: "Selection formatting" });
      await expect(bubble).toBeVisible();
      await bubble.getByRole("button", { name: "Turn into" }).click();
      await expect(bubble.getByRole("menuitemradio", { name: "Heading 2" })).toBeVisible();
      await expectInsideWindow(bubble);
      await bubble.getByRole("menuitemradio", { name: "Heading 2" }).click();
      await expect(bodyOf(page).locator("h2")).toHaveText("Bottom line");
    });
  });

  test("formats, highlights, and links a selection from the bubble menu", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Reading list");
      await page.keyboard.type("Read this essay soon");
      const body = bodyOf(page);
      const bubble = page.getByRole("toolbar", { name: "Selection formatting" });

      await selectWord(page, "Read");
      await expect(bubble).toBeVisible();
      await bubble.getByRole("button", { name: "Bold" }).click();
      await expect(body.locator("strong")).toHaveText("Read");
      await expect(bubble.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");

      await selectWord(page, "soon");
      await expect(bubble.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "false");
      await bubble.getByRole("button", { name: "Highlight", exact: true }).click();
      await expect(body.locator("mark")).toHaveText("soon");
      await expect(body.locator("mark")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(bubble.getByRole("button", { name: "Highlight", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      await selectWord(page, "essay");
      await bubble.getByRole("button", { name: "Link", exact: true }).click();
      await bubble.getByLabel("Link address").fill("https://example.com/essay");
      await bubble.getByRole("button", { name: "Apply link" }).click();
      await expect(body.locator('a[href="https://example.com/essay"]')).toHaveText("essay");

      await bubble.getByRole("button", { name: "Turn into" }).click();
      await bubble.getByRole("menuitemradio", { name: "Heading 2" }).click();
      await expect(body.locator("h2")).toHaveText("Read this essay soon");
    });
  });

  test("fetches a web image only once the viewer asks for it", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      const address = "https://pictures.example.com/ridge.png";
      const fetched: string[] = [];
      await page.route("https://pictures.example.com/**", async (route) => {
        fetched.push(route.request().url());
        await route.fulfill({ contentType: "image/png", body: png });
      });
      await newNote(page, "Web pictures");
      const body = bodyOf(page);
      await slash(page, "link", "Image link");
      await page.getByLabel("Image address").fill(address);
      await page.getByRole("button", { name: "Add", exact: true }).click();

      const placeholder = body.locator(".web-image");
      await expect(placeholder).toContainText("pictures.example.com");
      await expect(body.locator("img")).toHaveCount(0);

      // Reopening the Note asks for nothing either.
      await page.getByRole("button", { name: "Close Web pictures" }).click();
      await sidebarOf(page).getByRole("button", { name: "Web pictures", exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Web pictures");
      await expect(placeholder).toBeVisible();
      await expect(body.locator("img")).toHaveCount(0);
      expect(fetched).toEqual([]);

      await placeholder.getByRole("button", { name: "Load image" }).click();
      const image = body.locator(".web-image img");
      await expect(image).toHaveAttribute("src", address);
      await expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
      await expect.poll(() => image.evaluate((shown: HTMLImageElement) => shown.naturalWidth)).toBe(2);
      expect(fetched).toEqual([address]);
    });
  });

  test("uploads images and files and keeps them across a reopen", async ({ startServer }) => {
    const saved = await mkdtemp(path.join(os.tmpdir(), "jukpo-saved-"));
    try {
      await withApp(startServer, async ({ page, electron }) => {
        const copy = path.join(saved, "report.pdf");
        await electron.evaluate(({ dialog }, filePath) => {
          dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath });
        }, copy);

        await newNote(page, "Field photos");
        const body = bodyOf(page);
        await upload(page, "Image", { name: "ridge.png", mimeType: "image/png", buffer: png });
        const image = body.getByRole("img", { name: "ridge" });
        await expect(image).toHaveAttribute("src", /^jukpo-file:\/\/attachment\//);
        await expect.poll(() => image.evaluate((shown: HTMLImageElement) => shown.naturalWidth)).toBe(2);

        await lastLine(page);
        await upload(page, "File", { name: "report.pdf", mimeType: "application/pdf", buffer: redRectanglePdf() });
        const card = body.locator('[data-type="file"]');
        await expect(card.getByRole("button", { name: "Open report.pdf" })).toBeVisible();
        await expect(card.getByRole("img", { name: "First page of report.pdf" })).toBeVisible();
        await card.getByRole("button", { name: "Save a copy of report.pdf" }).click();
        await expect
          .poll(() =>
            readFile(copy).then(
              (bytes) => bytes.subarray(0, 5).toString(),
              () => "",
            ),
          )
          .toBe("%PDF-");

        // Reopening reads the Note back from the Device, so its media must have been kept by reference.
        await page.getByRole("button", { name: "Close Field photos" }).click();
        await sidebarOf(page).getByRole("button", { name: "Field photos", exact: true }).click();
        await expect(page.getByLabel("Page title")).toHaveValue("Field photos");
        await expect(image).toHaveAttribute("src", /^jukpo-file:\/\/attachment\//);
        await expect(card.getByRole("img", { name: "First page of report.pdf" })).toBeVisible();
      });
    } finally {
      await rm(saved, { recursive: true, force: true });
    }
  });

  test("resizes a picture, plays sound and video in place, and points at a PDF page", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      const reopen = async () => {
        await page.getByRole("button", { name: "Close Field media" }).click();
        await sidebarOf(page).getByRole("button", { name: "Field media", exact: true }).click();
        await expect(page.getByLabel("Page title")).toHaveValue("Field media");
      };
      await newNote(page, "Field media");
      const body = bodyOf(page);
      const mediaErrors = await countMediaErrors(page);

      await upload(page, "Image", { name: "ridge.png", mimeType: "image/png", buffer: solidPng(400, 200) });
      const image = body.getByRole("img", { name: "ridge" });
      await expect.poll(() => image.evaluate((shown: HTMLImageElement) => shown.naturalWidth)).toBe(400);
      await expect(image).not.toHaveAttribute("width");
      const frame = body.locator(".image-frame");
      await frame.hover();
      const handle = frame.getByRole("slider", { name: "Image width" });
      await expect(frame.getByRole("button", { name: "Reset size" })).toBeHidden();
      // The picture starts as wide as the line allows, which a small window makes narrower than the picture.
      const fitted = Math.round((await image.boundingBox())?.width ?? 0);
      const grip = await handle.boundingBox();
      if (grip === null) throw new Error("The resize handle is not shown");
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(grip.x + grip.width / 2 - 100, grip.y + grip.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect(image).toHaveAttribute("width", String(fitted - 100));
      await expect.poll(async () => (await image.boundingBox())?.width).toBe(fitted - 100);
      await expect(image).not.toHaveAttribute("style");

      await reopen();
      await expect(image).toHaveAttribute("width", String(fitted - 100));
      await frame.hover();
      await frame.getByRole("button", { name: "Reset size" }).click();
      await expect(image).not.toHaveAttribute("width");
      await expect.poll(async () => (await image.boundingBox())?.width).toBe(fitted);

      await lastLine(page);
      await upload(page, "File", { name: "tone.wav", mimeType: "audio/wav", buffer: toneWav(1) });
      const tone = body.locator('[data-type="file"]', { hasText: "tone.wav" });
      const sound = tone.locator("audio");
      await expect(sound).toHaveAttribute("src", /^jukpo-file:\/\/attachment\//);
      await expect(sound).toHaveAttribute("controls", "");
      await expect.poll(() => sound.evaluate((player: HTMLAudioElement) => player.duration)).toBeCloseTo(1, 1);
      const seeked = await sound.evaluate(async (player: HTMLAudioElement) => {
        const done = new Promise((resolve) => player.addEventListener("seeked", resolve, { once: true }));
        player.currentTime = 0.5;
        await done;
        return player.currentTime;
      });
      expect(seeked).toBeCloseTo(0.5, 1);
      await expect(tone.getByRole("button", { name: "Open tone.wav" })).toBeVisible();

      await lastLine(page);
      await upload(page, "File", { name: "broken.mp3", mimeType: "audio/mpeg", buffer: brokenMp3 });
      const broken = body.locator('[data-type="file"]', { hasText: "broken.mp3" });
      await expect.poll(mediaErrors).toBe(1);
      await expect(broken.locator("audio")).toHaveCount(0);
      await expect(broken.getByRole("button", { name: "Open broken.mp3" })).toBeVisible();
      await expect(broken.getByRole("button", { name: "Save a copy of broken.mp3" })).toBeVisible();

      const clip = await recordedClip(page);
      await lastLine(page);
      await upload(page, "File", { name: "clip.webm", mimeType: "video/webm", buffer: clip });
      const video = body.locator('[data-type="file"]', { hasText: "clip.webm" }).locator("video");
      await expect(video).toHaveAttribute("playsinline", "");
      await expect.poll(() => video.evaluate((player: HTMLVideoElement) => player.videoWidth)).toBe(160);

      await lastLine(page);
      await upload(page, "File", { name: "report.pdf", mimeType: "application/pdf", buffer: redRectanglePdf() });
      const report = body.locator('[data-type="file"]', { hasText: "report.pdf" });
      const pageField = report.getByLabel("Page of report.pdf");
      await pageField.fill("3");
      await pageField.press("Enter");
      await expect(pageField).toHaveValue("3");
      await expect(pageField).not.toBeFocused();

      await reopen();
      await expect(pageField).toHaveValue("3");
      await expect.poll(() => sound.evaluate((player: HTMLAudioElement) => player.duration)).toBeCloseTo(1, 1);
      await expect.poll(() => video.evaluate((player: HTMLVideoElement) => player.videoWidth)).toBe(160);
      // Reopening tries the broken file again, which falls back once more, and only it.
      await expect.poll(mediaErrors).toBe(2);
      await expect(broken.locator("audio")).toHaveCount(0);
    });
  });

  test("finds words in a Page with Ctrl/Cmd+F and steps between matches", async ({ startServer }) => {
    await withApp(startServer, async ({ page, electron }) => {
      await newNote(page, "Orchard");
      await page.keyboard.type("Apple trees, pear trees, and one old apple tree.");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Pick every apple.");
      for (let line = 0; line < 40; line++) await page.keyboard.press("Enter");
      const body = bodyOf(page);

      await page.getByLabel("Page title").click();
      await page.keyboard.press("ControlOrMeta+f");
      const find = page.getByRole("search", { name: "Find in page" });
      await expect(find).toBeVisible();

      // The bar stands clear below the formatting toolbar, at the top of the Note and once it scrolls.
      const toolbar = page.getByRole("toolbar", { name: "Formatting" });
      const expectClearOfToolbar = async () => {
        const findBox = await find.boundingBox();
        const toolbarBox = await toolbar.boundingBox();
        const sheetBox = await page.locator(".note-sheet").boundingBox();
        if (findBox === null || toolbarBox === null || sheetBox === null) {
          throw new Error("The find bar, toolbar, or Note sheet is not shown");
        }
        expect(findBox.height).toBeGreaterThanOrEqual(30);
        // Desktop keeps its compact floating pill instead of stretching across the Note sheet.
        await expect(find).toHaveCSS("flex-grow", "0");
        if (sheetBox.width > 450) expect(findBox.width).toBeLessThan(sheetBox.width);
        expect(findBox.y).toBeGreaterThanOrEqual(toolbarBox.y + toolbarBox.height - 2);
      };
      await expectClearOfToolbar();
      await page.locator(".note-surface").evaluate((surface) => surface.scrollTo({ top: surface.scrollHeight }));
      await expect
        .poll(() => page.locator(".note-surface").evaluate((surface) => surface.scrollTop))
        .toBeGreaterThan(0);
      await expectClearOfToolbar();
      await find.getByRole("textbox", { name: "Find in page" }).fill("apple");
      await expect(find.getByRole("status")).toHaveText("1 of 3");
      await expect(body.locator(".found")).toHaveCount(3);
      await expect(body.locator(".found.current")).toHaveText("Apple");

      await find.getByRole("button", { name: "Next match" }).click();
      await expect(find.getByRole("status")).toHaveText("2 of 3");
      await expect(body.locator(".found").nth(1)).toHaveClass(/current/);
      await find.getByRole("button", { name: "Next match" }).click();
      await find.getByRole("button", { name: "Next match" }).click();
      await expect(find.getByRole("status")).toHaveText("1 of 3");
      await find.getByRole("button", { name: "Previous match" }).click();
      await expect(find.getByRole("status")).toHaveText("3 of 3");

      await find.getByRole("textbox", { name: "Find in page" }).fill("plum");
      await expect(find.getByRole("status")).toHaveText("No matches");
      await expect(body.locator(".found")).toHaveCount(0);

      await find.getByRole("textbox", { name: "Find in page" }).press("Escape");
      await expect(find).toBeHidden();
      await expect(body.locator(".found")).toHaveCount(0);

      await body.getByText("Pick every apple.").click();
      await page.keyboard.press("ControlOrMeta+f");
      await expect(find).toBeVisible();
      await find.getByRole("textbox", { name: "Find in page" }).fill("trees");
      await expect(find.getByRole("status")).toHaveText("1 of 2");

      // In a narrow window the bar shrinks its field to fit the Note rather than running off its left edge.
      await electron.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) window.setSize(640, 720);
      });
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(640);
      const field = find.getByRole("textbox", { name: "Find in page" });
      const sheet = await page.locator(".note-sheet").boundingBox();
      const findBox = await find.boundingBox();
      const fieldBox = await field.boundingBox();
      if (sheet === null || findBox === null || fieldBox === null) throw new Error("The find bar is not shown");
      expect(findBox.x).toBeGreaterThanOrEqual(sheet.x - 1);
      expect(findBox.x + findBox.width).toBeLessThanOrEqual(sheet.x + sheet.width + 1);
      expect(fieldBox.x).toBeGreaterThanOrEqual(findBox.x);
      expect(fieldBox.width).toBeGreaterThan(40);
      await expect(field).toHaveValue("trees");

      await page.keyboard.press("Escape");
      await expect(find).toBeHidden();
      await expect(body.locator(".found")).toHaveCount(0);
    });
  });

  test("duplicates and deletes a Block from its drag handle", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Errands");
      await page.keyboard.type("Buy bread\nPost the letter\nWater the plants");
      const body = bodyOf(page);
      const lines = body.locator(":scope > p");
      await expect(lines).toHaveText(["Buy bread", "Post the letter", "Water the plants"]);

      const grip = page.getByRole("button", { name: "Drag to move, click for block options" });
      await body.getByText("Post the letter").hover();
      await expect(grip).toBeVisible();
      await grip.click();
      const menu = page.getByRole("menu", { name: "Block options" });
      await menu.getByRole("menuitem", { name: "Duplicate" }).click();
      await expect(menu).toBeHidden();
      await expect(lines).toHaveText(["Buy bread", "Post the letter", "Post the letter", "Water the plants"]);

      await body.getByText("Buy bread").hover();
      await expect(grip).toBeVisible();
      await grip.click();
      await menu.getByRole("menuitem", { name: "Delete" }).click();
      await expect(lines).toHaveText(["Post the letter", "Post the letter", "Water the plants"]);
    });
  });

  test("moves a Block and resizes a Table column by dragging, and keeps both across a reopen", async ({
    startServer,
  }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Packing");
      const body = bodyOf(page);
      const lines = body.locator(":scope > p").filter({ hasText: /\S/ });
      await page.keyboard.type("Buy bread\nPost the letter\nWater the plants");
      await expect(lines).toHaveText(["Buy bread", "Post the letter", "Water the plants"]);

      const grip = page.getByRole("button", { name: "Drag to move, click for block options" });
      await body.getByText("Buy bread").hover();
      await expect(grip).toBeVisible();
      const from = await grip.boundingBox();
      // Past the middle of the line's words, which ProseMirror takes as a drop below that line rather than above it.
      const target = await body.getByText("Water the plants").boundingBox();
      if (from === null || target === null) throw new Error("The grip or its target is not on screen");
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width - 10, target.y + target.height / 2, { steps: 12 });
      await page.mouse.up();
      await expect(lines).toHaveText(["Post the letter", "Water the plants", "Buy bread"]);

      await body.getByText("Buy bread").click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await slash(page, "table", "Table");
      await page.keyboard.type("Item");
      const firstHeader = body.locator("th").first();
      const widthOf = async (cell: Locator) => (await cell.boundingBox())?.width ?? 0;
      const before = await widthOf(firstHeader);
      const header = await firstHeader.boundingBox();
      if (header === null) throw new Error("The Table has no header cell on screen");
      // prosemirror-tables shows the handle only once the pointer rests on a column's right edge.
      const edge = { x: header.x + header.width - 2, y: header.y + header.height / 2 };
      await page.mouse.move(edge.x - 20, edge.y);
      await page.mouse.move(edge.x, edge.y, { steps: 4 });
      await expect(firstHeader.locator(".column-resize-handle")).toBeAttached();
      await page.mouse.down();
      await page.mouse.move(edge.x + 100, edge.y, { steps: 10 });
      await page.mouse.up();
      await expect.poll(() => widthOf(firstHeader)).toBeGreaterThan(before + 80);
      const resized = await widthOf(firstHeader);

      // Reopening reads the Note back from the Device, so both changes must have been saved, not only drawn.
      await page.getByRole("button", { name: "Close Packing" }).click();
      await sidebarOf(page).getByRole("button", { name: "Packing", exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Packing");
      await expect(lines).toHaveText(["Post the letter", "Water the plants", "Buy bread"]);
      await expect.poll(() => widthOf(firstHeader)).toBeCloseTo(resized, 0);
    });
  });

  test("keeps the menus out of code, boxes out of Tables, and the Table bar clear of the selection bar", async ({
    startServer,
  }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Snippets");
      const body = bodyOf(page);

      await slash(page, "code", "Code block");
      await page.keyboard.type("a / b [[c");
      await expect(page.getByRole("listbox", { name: "Insert block" })).toHaveCount(0);
      await expect(page.getByRole("listbox", { name: "Link page" })).toHaveCount(0);
      await expect(body.locator("pre code")).toHaveText("a / b [[c");

      await lastLine(page);
      await slash(page, "table", "Table");
      await page.keyboard.type("Day");
      const tableMenu = page.getByRole("toolbar", { name: "Table" });
      await expect(tableMenu).toBeVisible();

      // Selecting text in the first row shows the selection bar alone, which offers no Callout inside a Table.
      await selectWord(page, "Day");
      const bubble = page.getByRole("toolbar", { name: "Selection formatting" });
      await expect(bubble).toBeVisible();
      await expect(tableMenu).toBeHidden();
      await bubble.getByRole("button", { name: "Turn into" }).click();
      await expect(bubble.getByRole("menuitemradio", { name: "Quote" })).toBeVisible();
      await expect(bubble.getByRole("menuitemradio", { name: "Callout" })).toHaveCount(0);
      await page.keyboard.press("ArrowRight");
      await expect(bubble).toBeHidden();
      await expect(tableMenu).toBeVisible();

      const boxed = body.locator("table [data-type='callout'], table table");
      await paste(page, { "text/plain": "> [!TIP]\n> Bring water" });
      await paste(page, {
        "text/html": '<p>a</p><div data-type="callout"><p>Pack light</p></div><p>b</p>',
        "text/plain": "a\nPack light\nb",
      });
      await expect(body.locator("table")).toContainText("Bring water");
      await expect(body.locator("table")).toContainText("Pack light");
      await expect(boxed).toHaveCount(0);
      await paste(page, { "text/html": "<table><tr><td><p>Inner</p></td></tr></table>", "text/plain": "Inner" });
      await expect(body.locator("table")).toContainText("Inner");
      await expect(body.locator("table")).toHaveCount(1);
      await expect(boxed).toHaveCount(0);
    });
  });

  test("pastes Markdown into the line it lands in, keeps every to-do, and only this Space's Attachments", async ({
    startServer,
  }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Pasting");
      const body = bodyOf(page);
      await page.keyboard.type("Hello there friend");
      await selectWord(page, "there");
      await expect(page.getByRole("toolbar", { name: "Selection formatting" })).toBeVisible();
      await paste(page, { "text/plain": "**world**" });
      const firstLine = body.locator(":scope > p").first();
      await expect(firstLine).toHaveText("Hello world friend");
      await expect(firstLine.locator("strong")).toHaveText("world");

      const bubble = page.getByRole("toolbar", { name: "Selection formatting" });
      await expect(bubble).toBeHidden();
      await selectWord(page, "friend");
      await expect(bubble).toBeVisible();
      await paste(page, { "text/plain": "- [x] Passport\n- Charger\n- [ ] Adapter" });
      await expect(body.locator('ul[data-type="taskList"] > li')).toHaveCount(2);
      await expect(body.locator('ul[data-type="taskList"] > li[data-checked="true"] > div')).toHaveText("Passport");
      await expect(body.locator('ul[data-type="taskList"] > li[data-checked="false"] > div')).toHaveText("Adapter");
      await expect(body.locator("ul:not([data-type]) > li")).toHaveText("Charger");

      await lastLine(page);
      await upload(page, "Image", { name: "ridge.png", mimeType: "image/png", buffer: png });
      const images = body.getByRole("img", { name: "ridge" });
      await expect(images).toHaveAttribute("src", /^jukpo-file:\/\/attachment\//);
      await images.click();
      const copied = await copy(page);
      expect(copied["text/html"]).toMatch(/data-attachment="[\da-f-]{36}"/);
      expect(copied["text/html"]).toContain("data-space=");

      // Within the Space, a copied picture pastes whole; one naming no real Attachment never arrives.
      await lastLine(page);
      await paste(page, copied);
      await expect(images).toHaveCount(2);
      await expect(images.nth(1)).toHaveAttribute("src", /^jukpo-file:\/\/attachment\//);
      await lastLine(page);
      const forged = copied["text/html"]?.replace(/data-attachment="[^"]*"/, 'data-attachment="../../secret"') ?? "";
      await paste(page, { "text/html": forged, "text/plain": "" });
      await expect(images).toHaveCount(2);

      // Another Space holds none of this one's Attachments, so the picture stays behind.
      await page.getByRole("button", { name: "New space" }).click();
      await page.getByLabel("Space name").fill("Research");
      await page.getByRole("button", { name: "Create space" }).click();
      await expect(page.getByRole("button", { name: "Research", exact: true })).toBeVisible();
      await newNote(page, "Elsewhere");
      await page.keyboard.type("Copied here");
      await paste(page, copied);
      await expect(bodyOf(page)).toContainText("Copied here");
      await expect(bodyOf(page).getByRole("img")).toHaveCount(0);
    });
  });

  test("finds Page link titles and scrolls to the first match of new words", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Packing list");
      await newNote(page, "Trip plan");
      await page.keyboard.type("Check ");
      await linkNote(page, "pack", "Packing list");
      for (let line = 0; line < 60; line++) await page.keyboard.press("Enter");
      await page.keyboard.type("The packing needle");
      const body = bodyOf(page);
      const surface = page.locator(".note-surface");

      await surface.evaluate((scrolled) => scrolled.scrollTo({ top: 0 }));
      await expect.poll(() => surface.evaluate((scrolled) => scrolled.scrollTop)).toBe(0);
      await page.getByLabel("Page title").click();
      await page.keyboard.press("ControlOrMeta+f");
      const find = page.getByRole("search", { name: "Find in page" });
      await find.getByRole("textbox", { name: "Find in page" }).fill("needle");
      await expect(find.getByRole("status")).toHaveText("1 of 1");
      await expect(body.locator(".found.current")).toHaveText("needle");
      await expect.poll(() => surface.evaluate((scrolled) => scrolled.scrollTop)).toBeGreaterThan(0);

      await find.getByRole("textbox", { name: "Find in page" }).fill("packing");
      await expect(find.getByRole("status")).toHaveText("1 of 2");
      await expect(body.locator('[data-type="note-mention"].found.current')).toHaveText("Packing list");
      await expect(body.locator(".found").nth(1)).toHaveText("packing");
    });
  });

  test("keeps the line being typed in view while the find bar is open", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Ridge log");
      await page.keyboard.type("North ridge at dawn.");
      for (let line = 0; line < 60; line++) await page.keyboard.press("Enter");
      await page.keyboard.type("Back down the ridge");
      const body = bodyOf(page);

      await page.keyboard.press("ControlOrMeta+f");
      const find = page.getByRole("search", { name: "Find in page" });
      await find.getByRole("textbox", { name: "Find in page" }).fill("ridge");
      await expect(find.getByRole("status")).toHaveText("1 of 2");
      await find.getByRole("button", { name: "Next match" }).click();
      await expect(find.getByRole("status")).toHaveText("2 of 2");
      const typing = body.locator(":scope > p", { hasText: "Back down the" });
      await expect(typing).toBeInViewport();

      // Editing away the current match makes the first one current, without moving the Note away from the edit.
      await typing.click();
      await page.keyboard.press("End");
      await page.keyboard.press("Shift+Home");
      await expect(page.getByRole("toolbar", { name: "Selection formatting" })).toBeVisible();
      await paste(page, { "text/plain": "Back down the hill" });
      await expect(find.getByRole("status")).toHaveText("1 of 1");
      await expect(typing).toHaveText("Back down the hill");
      await expect(typing).toBeInViewport();
      await page.keyboard.type(" and ridge");
      await expect(find.getByRole("status")).toHaveText("2 of 2");
      await expect(typing).toBeInViewport();

      // The Image link dialog keeps Ctrl/Cmd+F to itself, rather than opening the bar behind it.
      await find.getByRole("textbox", { name: "Find in page" }).press("Escape");
      await expect(find).toBeHidden();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.press("Enter");
      await slash(page, "link", "Image link");
      const dialog = page.getByRole("dialog", { name: "Image link" });
      await expect(dialog).toBeVisible();
      await page.keyboard.press("ControlOrMeta+f");
      await expect(find).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });
  });

  test("links Pages by alias, heading, and block ID, updates on rename, and scrolls to anchors", async ({
    startServer,
  }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Architecture");
      const body = bodyOf(page);
      await page.keyboard.type("## Storage");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Use SQLite ^storage-id");
      await expect(body.locator(".block-id-tag")).toHaveText("^storage-id");

      await newNote(page, "Overview");
      await page.keyboard.type("## Local summary");
      await page.keyboard.press("Enter");
      await page.keyboard.type(
        "[[Architecture|Arch]] [[Architecture#Storage]] [[Architecture#^storage-id]] [[#Local summary]]",
      );
      const links = body.locator("button.note-link");
      await expect(links).toHaveText([
        "Arch",
        "Architecture › Storage",
        "Architecture › ^storage-id",
        "#Local summary",
      ]);

      // Clicking a same-page heading link flashes the heading in place.
      await links.nth(3).click();
      await expect(body.locator("h2.anchor-flash")).toHaveText("Local summary");

      // Clicking a cross-page block-ID link opens the target Page and highlights the anchored Block.
      await links.nth(2).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Architecture");
      await expect(body.locator("p.anchor-flash")).toContainText("Use SQLite");

      // Renaming the target Page updates non-aliased wikilinks while preserving custom aliases.
      await page.getByLabel("Page title").fill("System Design");
      await page
        .getByRole("navigation", { name: "Space sidebar" })
        .getByRole("button", { name: "Overview", exact: true })
        .click();
      await expect(body.locator("button.note-link")).toHaveText([
        "Arch",
        "System Design › Storage",
        "System Design › ^storage-id",
        "#Local summary",
      ]);
    });
  });

  test("renders live transclusion embeds with cycle protection and live query blocks", async ({ startServer }) => {
    await withApp(startServer, async ({ page }) => {
      await newNote(page, "Architecture");
      const body = bodyOf(page);
      await page.keyboard.type("## Storage");
      await page.keyboard.press("Enter");
      await page.keyboard.type("SQLite handles local indexing ^sqlite-fact");
      await page.keyboard.press("Enter");
      await page.keyboard.type("## Sync");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Encrypted Yjs updates");

      await newNote(page, "Dashboard");
      await page.keyboard.type("![[Architecture#Storage]]");
      const embed = body.locator("section.note-embed").first();
      await expect(embed.locator(".note-embed-title")).toHaveText("Architecture › Storage");
      await expect(embed.locator(".note-embed-content")).toContainText("SQLite handles local indexing");
      await expect(embed.locator(".note-embed-content")).not.toContainText("Encrypted Yjs updates");

      // Self-embedding detects a cycle instead of recursing.
      await body.locator("p").last().click();
      await page.keyboard.type("![[Dashboard]]");
      const circular = body.locator("section.note-embed").nth(1);
      await expect(circular.locator(".note-embed-status")).toHaveText("Circular embed.");

      // Live query block searches the Space's FTS5 index and opens clicked results.
      await body.locator("p").last().click();
      await page.keyboard.type("```query ");
      await page.keyboard.type("SQLite");
      const queryPanel = body.locator("section.query-preview");
      const archResult = queryPanel.locator(".query-result", {
        has: page.locator(".query-result-title", { hasText: /^Architecture$/ }),
      });
      await expect(archResult).toBeVisible();
      await archResult.click();
      await expect(page.getByLabel("Page title")).toHaveValue("Architecture");
    });
  });
});
