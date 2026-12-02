/** What the e2e tests do in the window, said once: the sidebar's rows, making and dragging things. */
import { expect, type Locator, type Page } from "@playwright/test";

/** The Spaces and folders in the sidebar, top to bottom: a folder as "[Name]", a Space in a folder indented. */
export async function sidebarRows(win: Page): Promise<string[]> {
  return win.locator("aside [data-folder], aside [data-space]").evaluateAll((els) =>
    els.map((el) => {
      const folder = el.getAttribute("data-folder");
      if (folder !== null) return `[${folder}]`;
      return (el.getAttribute("data-depth") === "1" ? "  " : "") + el.getAttribute("data-space");
    }),
  );
}

/** Waits for the sidebar to show exactly these rows (the window draws a turn after a click). */
export const expectRows = (win: Page, rows: string[]) => expect.poll(() => sidebarRows(win)).toEqual(rows);

/** Just the Spaces' names, folders left out. */
export const spaceRows = async (win: Page) =>
  (await sidebarRows(win)).filter((r) => !r.startsWith("[")).map((r) => r.trim());

export async function openPlus(win: Page, item: "New space" | "New folder") {
  await win.getByRole("button", { name: "New space or folder" }).click();
  await win.getByRole("menuitem", { name: item }).click();
}

/**
 * How long to wait for something the app does in the background (the fake model's reply, a diagram drawn): a shared CI
 * machine, a Mac's above all, is several times slower than a desk.
 */
export const patiently = (ms: number): number => (process.env["CI"] ? ms * 3 : ms);

/**
 * Makes a Space on the New space page: the words are its title (the fake model names it for them), and it saves itself.
 */
export async function newSpace(win: Page, name: string) {
  await openPlus(win, "New space");
  const page = win.getByRole("region", { name: "New space" });
  await page.getByRole("textbox", { name: "What do you want to learn?" }).fill(name);
  await page.getByRole("button", { name: "Create space" }).click();
  await expect(page).toHaveCount(0, { timeout: patiently(15_000) });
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

/**
 * Waits until the window has drawn twice. The drag library starts a drag, measures the drop targets and
 * finds what is under the pointer on the frames after the pointer events, so a pointer that moves on
 * (or lets go) before they have run drops on what it saw a moment ago: with many windows open at once
 * the machine is slow enough for that to happen. A person's hand is slower than a frame; this is as slow.
 */
export const drawn = (win: Page) =>
  win.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

/**
 * Runs a drag (`attempt`) again, up to three times, while the window was resized during it.
 *
 * The drag library cancels a drag when the window is resized. A window manager that tiles or
 * re-fits windows resizes them as others open, which happens when tests run in parallel, so a drag
 * can be cancelled under the pointer through no fault of the app. A cancelled drag changes nothing,
 * so making it again is safe.
 */
export async function undisturbed(win: Page, attempt: () => Promise<void>) {
  const resizes = () =>
    win.evaluate(() => {
      const w = window as unknown as { __resizes?: number };
      if (w.__resizes === undefined) {
        w.__resizes = 0;
        window.addEventListener("resize", () => (w.__resizes = (w.__resizes ?? 0) + 1));
      }
      return w.__resizes;
    });
  for (let n = 1; ; n++) {
    const before = await resizes();
    try {
      await attempt();
    } catch (e) {
      // A drag that did not begin (the window was resized under it): let go, and make it again.
      await win.mouse.up().catch(() => undefined);
      if (n === 3 || (await resizes()) === before) throw e;
      continue;
    }
    if ((await resizes()) === before || n === 3) return;
  }
}

/** Drags with the mouse in steps, the way a person does, so the drag library sees a drag. */
export async function drag(win: Page, from: Locator, to: Locator) {
  await dragOnce(win, from, to);
}

async function dragOnce(win: Page, from: Locator, to: Locator) {
  await undisturbed(win, async () => {
    const a = (await from.boundingBox())!;
    await win.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await win.mouse.down();
    await win.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 8, { steps: 3 });
    await drawn(win);
    // Where the target is now, once the drag has begun and the sidebar has drawn what a drag shows.
    const b = (await to.boundingBox())!;
    await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
    await drawn(win);
    await win.mouse.up();
    await dropped(win);
  });
}

/**
 * A drop is over: the drag library swallows the click that follows one for a moment (a person never clicks that fast),
 * so this waits until a click reaches the page again.
 */
export async function dropped(win: Page) {
  await expect
    .poll(() =>
      win.evaluate(() => {
        let heard = false;
        const hear = () => (heard = true);
        document.body.addEventListener("click", hear);
        document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        document.body.removeEventListener("click", hear);
        return heard;
      }),
    )
    .toBe(true);
}

/**
 * What the record folder holds, asked of the port the window was given: proof that the window, the core, the port and
 * the adapter are joined, with nothing on screen for it.
 */
export const recordNames = (win: Page): Promise<string[]> =>
  win.evaluate(async () => {
    const port = (window as unknown as { jukpo: { record: { list(path: string): Promise<{ name: string }[]> } } })
      .jukpo;
    return (await port.record.list("")).map((e) => e.name).sort();
  });

/** The window is up: its first screen is drawn. */
export const windowUp = (win: Page) => expect(win.getByRole("heading", { name: "Home" })).toBeVisible();

/**
 * A screenshot of the main screens, taken once every transition has finished and the window has drawn (a switch
 * half-way across is no picture).
 */
export async function shot(win: Page, name: string) {
  await win.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    );
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await win.screenshot({ path: `test-results/${name}.png` });
}

/** The name of what has the focus: its aria-label, else its label, else its text. */
export const focusedName = (win: Page): Promise<string> =>
  win.evaluate(() => {
    const el = document.activeElement as (HTMLElement & { labels?: NodeListOf<HTMLLabelElement> }) | null;
    return (
      el?.getAttribute("aria-label") ??
      el?.labels?.[0]?.textContent?.trim() ??
      el?.textContent?.trim().slice(0, 80) ??
      ""
    );
  });

/**
 * Presses Tab until the focus is on something named (or whose text is) `name`; fails after `limit` presses. For tests
 * that use the keyboard and nothing else.
 */
export async function tabTo(win: Page, name: string | RegExp, limit = 60): Promise<void> {
  for (let n = 0; n < limit; n++) {
    await win.keyboard.press("Tab");
    const at = await focusedName(win);
    if (typeof name === "string" ? at === name : name.test(at)) return;
  }
  throw new Error(`Tab did not reach "${name}" in ${limit} presses; the focus is on "${await focusedName(win)}"`);
}

/**
 * Puts a Space in a folder through its "…" menu and Move to…, which is what a person without a pointer does (and is
 * deterministic: a drag is not).
 */
export async function moveTo(win: Page, spaceName: string, folderName: string) {
  await win.locator(`aside [data-space="${spaceName}"]`).first().hover();
  await win
    .getByRole("button", { name: `More for ${spaceName}` })
    .first()
    .click();
  await win.getByRole("menuitem", { name: "Move to…" }).click();
  await win.getByRole("option", { name: folderName }).click();
  await expect(win.getByRole("dialog")).toHaveCount(0);
}
