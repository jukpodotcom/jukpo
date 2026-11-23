/** What the e2e tests do in the window, said once: the sidebar's rows, making and dragging things. */
import { expect, type Locator, type Page } from "@playwright/test";

/** The Spaces and folders in the sidebar, top to bottom: a folder as "[Name]", a Space in a folder indented. */
export async function sidebarRows(win: Page): Promise<string[]> {
  return win.locator("aside [data-folder], aside [data-space]").evaluateAll((els) =>
    els.map((el) => {
      const folder = el.getAttribute("data-folder");
      if (folder !== null) return `[${folder}]`;
      return (el.className.includes("pl-7") ? "  " : "") + el.getAttribute("data-space");
    }),
  );
}

/** Waits for the sidebar to show exactly these rows (the window draws a turn after a click). */
export const expectRows = (win: Page, rows: string[]) => expect.poll(() => sidebarRows(win)).toEqual(rows);

/** Just the Spaces' names, folders left out. */
export const spaceRows = async (win: Page) => (await sidebarRows(win)).filter((r) => !r.startsWith("[")).map((r) => r.trim());

export async function openPlus(win: Page, item: "New space" | "New folder") {
  await win.getByRole("button", { name: "New space or folder" }).click();
  await win.getByRole("menuitem", { name: item }).click();
}

/** Makes a Space by hand through the New space dialog (no model needed): a title, and Create. */
export async function newSpace(win: Page, name: string) {
  await openPlus(win, "New space");
  const dialog = win.getByRole("dialog", { name: "New space" });
  await dialog.getByRole("textbox", { name: "Space title" }).fill(name);
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(win.locator(`aside [data-space="${name}"]`).first()).toBeVisible();
}

/** Makes a folder and names it (or leaves "New folder" as it is when `name` is omitted). */
export async function newFolder(win: Page, name?: string) {
  await openPlus(win, "New folder");
  const field = win.getByRole("textbox", { name: "Folder name" });
  await expect(field).toBeFocused();
  if (name !== undefined) await field.fill(name);
  await field.press("Enter");
  if (name !== undefined) await expect(folder(win, name)).toBeVisible();
}

export const space = (win: Page, name: string) => win.locator(`aside [data-space="${name}"]`);
export const folder = (win: Page, name: string) => win.locator(`aside [data-folder="${name}"]`);

/** Drags with the mouse in steps, the way a person does, so the drag library sees a drag. */
export async function drag(win: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await win.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await win.mouse.down();
  await win.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 8, { steps: 3 });
  await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await win.mouse.up();
  // The drag library swallows the click that follows a drop for a moment; a person never clicks that fast.
  await win.waitForTimeout(120);
}

/** What the record folder holds, asked of the port the window was given: proof that the window, the core, the port and the adapter are joined, with nothing on screen for it. */
export const recordNames = (win: Page): Promise<string[]> =>
  win.evaluate(async () => {
    const port = (window as unknown as { jukpo: { record: { list(path: string): Promise<{ name: string }[]> } } }).jukpo;
    return (await port.record.list("")).map((e) => e.name).sort();
  });

/** The window is up: its first screen is drawn. */
export const windowUp = (win: Page) => expect(win.getByRole("heading", { name: "Home" })).toBeVisible();

/** A screenshot of the main screens, taken once every transition has finished and the window has drawn (a switch half-way across is no picture). */
export async function shot(win: Page, name: string) {
  await win.evaluate(async () => {
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await win.screenshot({ path: `test-results/${name}.png` });
}

/** The name of what has the focus: its aria-label, else its label, else its text. */
export const focusedName = (win: Page): Promise<string> =>
  win.evaluate(() => {
    const el = document.activeElement as (HTMLElement & { labels?: NodeListOf<HTMLLabelElement> }) | null;
    return el?.getAttribute("aria-label") ?? el?.labels?.[0]?.textContent?.trim() ?? el?.textContent?.trim().slice(0, 80) ?? "";
  });

/** Presses Tab until the focus is on something named (or whose text is) `name`; fails after `limit` presses. For tests that use the keyboard and nothing else. */
export async function tabTo(win: Page, name: string | RegExp, limit = 60): Promise<void> {
  for (let n = 0; n < limit; n++) {
    await win.keyboard.press("Tab");
    const at = await focusedName(win);
    if (typeof name === "string" ? at === name : name.test(at)) return;
  }
  throw new Error(`Tab did not reach "${name}" in ${limit} presses; the focus is on "${await focusedName(win)}"`);
}
