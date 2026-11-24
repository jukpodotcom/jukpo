/** Every path through Settings: appearance, the providers and tiers (against fake CLIs), and where the record is kept. */
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type { Port } from "../../src/core/port";
import { fakeEnvironment } from "../support/fakes";
import { launch } from "../support/launch";
import { shot } from "../support/ui";
import { scratchDir } from "../support/scratch";

declare global {
  interface Window {
    jukpo: Port;
  }
}

const openSettings = async (win: Page, section: "Appearance" | "Model" | "Storage" | "About") => {
  await win.getByRole("button", { name: "Settings", exact: true }).click();
  await win.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: section }).click();
};
const html = (win: Page, name: string) => win.evaluate((n) => document.documentElement.dataset[n], name);
const css = (win: Page, selector: string, property: string) => win.locator(selector).first().evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property);

test("appearance: theme, text size, content width and reduce motion are applied at once, kept per device, and honoured everywhere", async () => {
  const { app, home, close } = await launch();
  try {
    const win = await app.firstWindow();
    await win.setViewportSize({ width: 1800, height: 900 });
    await win.emulateMedia({ colorScheme: "dark" });
    await openSettings(win, "Appearance");

    // Theme: System follows the operating system (here, dark); Light and Dark are chosen.
    expect(await html(win, "theme")).toBe("dark");
    expect(await css(win, "body", "background-color")).toBe("rgb(16, 16, 16)");
    await shot(win, "shell-settings-appearance-dark");
    await win.getByRole("radio", { name: "Light" }).click();
    expect(await html(win, "theme")).toBe("light");
    expect(await css(win, "body", "background-color")).toBe("rgb(237, 237, 232)");
    await shot(win, "shell-settings-appearance");
    await win.emulateMedia({ colorScheme: "light" });
    await win.getByRole("radio", { name: "Dark" }).click();
    expect(await html(win, "theme")).toBe("dark");
    await win.getByRole("radiogroup", { name: "Theme" }).getByRole("radio", { name: "System" }).click();
    expect(await html(win, "theme")).toBe("light");
    await win.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => html(win, "theme")).toBe("dark");

    // Text size scales every size in the window.
    const fontSize = async () => parseFloat(await css(win, "html", "font-size"));
    expect(await fontSize()).toBe(13);
    await win.getByRole("radio", { name: "Small" }).click();
    expect(await fontSize()).toBeCloseTo(11.7, 1);
    await win.getByRole("radio", { name: "Large" }).click();
    expect(await fontSize()).toBeCloseTo(14.95, 1);
    await win.getByRole("radio", { name: "Small", exact: true }).click();
    await win.getByRole("radio", { name: "Default" }).first().click();
    expect(await fontSize()).toBe(13);

    // Content width: how wide a page runs.
    const width = async () => Math.round((await win.getByTestId("settings-content").boundingBox())!.width);
    const widthChoice = win.getByRole("radiogroup", { name: "Content width" });
    await widthChoice.getByRole("radio", { name: "Narrow" }).click();
    expect(await width()).toBe(640);
    await widthChoice.getByRole("radio", { name: "Default" }).click();
    expect(await width()).toBe(740);
    await widthChoice.getByRole("radio", { name: "Wide" }).click();
    expect(await width()).toBe(960);

    // Reduce motion: no transitions anywhere.
    const transition = () => css(win, '[role="radio"]', "transition-duration");
    expect(await transition()).toBe("0.1s");
    await win.getByRole("switch", { name: "Reduce motion" }).click();
    expect(await html(win, "motion")).toBe("reduced");
    expect(await transition()).toBe("0s");
    expect(await css(win, "aside button", "transition-duration")).toBe("0s");

    // Kept in the device folder, and applied again when the window reloads.
    await expect.poll(async () => JSON.parse(await readFile(join(home, "appearance.json"), "utf8"))).toMatchObject({ theme: "system", textSize: "default", width: "wide", reduceMotion: true });
    await win.reload();
    await expect.poll(() => html(win, "width")).toBe("wide");
    expect(await html(win, "motion")).toBe("reduced");
    expect(await html(win, "theme")).toBe("dark");
  } finally {
    await close();
  }
});

/** Stubs what the app would do outside the window (open a link or a folder, write the clipboard) so a test sees the calls and nothing real happens: the real clipboard is never touched. */
async function spy(app: ElectronApplication) {
  await app.evaluate(({ shell, clipboard }) => {
    const g = globalThis as unknown as { __calls: Record<string, unknown[]> };
    g.__calls = {};
    const record = (key: string) => async (arg: unknown) => ((g.__calls[key] ??= []).push(arg), "");
    (shell as unknown as Record<string, unknown>)["openExternal"] = record("openExternal");
    (shell as unknown as Record<string, unknown>)["openPath"] = record("openPath");
    (clipboard as unknown as Record<string, unknown>)["writeText"] = (text: string) => void (g.__calls["writeText"] ??= []).push(text);
  });
}
const calls = (app: ElectronApplication, key: string) => app.evaluate((_e, k) => ((globalThis as unknown as { __calls: Record<string, unknown[]> }).__calls[k] ?? []), key);

test("providers: a row each in order with its state; install steps with a copyable command and the guide; sign in; on and off; the API address and key together", async () => {
  const scratch = await scratchDir("jukpo-e2e-fake-");
  const { app, close } = await launch({ env: await fakeEnvironment(scratch, "settings") });
  try {
    const win = await app.firstWindow();
    await win.setViewportSize({ width: 1200, height: 1000 });
    await spy(app);
    await openSettings(win, "Model");
    const row = (id: string) => win.locator(`[data-provider="${id}"]`);
    const status = (id: string) => win.getByTestId(`status-${id}`);

    // One row per provider, in alphabetical order, with its state.
    await expect(win.locator("[data-provider]")).toHaveCount(4);
    expect(await win.locator("[data-provider]").evaluateAll((els) => els.map((e) => e.getAttribute("data-provider")))).toEqual(["antigravity", "claude", "codex", "openai"]);
    await expect(status("antigravity")).toHaveText("Not installed");
    await expect(status("claude")).toHaveText("Not signed in");
    await expect(status("codex")).toHaveText("Available · 3 models · c@d.e · plus");
    await expect(status("openai")).toHaveText("Off");
    await shot(win, "shell-settings-model");

    // Not installed: numbered steps for this computer, the vendor's command as text with a Copy button, then the guide.
    await win.getByRole("button", { name: "Antigravity details" }).click();
    await expect(row("antigravity")).toContainText("The Antigravity CLI is not on this computer yet. To add it:");
    await expect(win.getByTestId("caution-antigravity")).toHaveText("Antigravity is a coding agent: Jukpo cannot stop it using its own tools.");
    const steps = row("antigravity").getByRole("listitem");
    await expect(steps).toHaveCount(4);
    await expect(steps.nth(0)).toContainText(/Open (a terminal|Terminal)/);
    await expect(win.getByTestId("install-command")).toHaveText("curl -fsSL https://antigravity.google/cli/install.sh | bash");
    await expect(steps.nth(2)).toContainText("press Check again");
    await win.getByRole("button", { name: "Copy the install command" }).click();
    await expect(win.getByRole("button", { name: "Copy the install command" })).toHaveText("Copied");
    expect(await calls(app, "writeText")).toEqual(["curl -fsSL https://antigravity.google/cli/install.sh | bash"]);
    await win.getByRole("button", { name: /antigravity.google\/docs\/cli/ }).click();
    await expect.poll(() => calls(app, "openExternal")).toEqual(["https://antigravity.google/docs/cli"]);
    await win.getByRole("button", { name: "Check again" }).click();
    await expect(status("antigravity")).toHaveText("Not installed");
    await shot(win, "shell-settings-install");

    // Signed out: sign in, and the row becomes available.
    await win.getByRole("button", { name: "Claude details" }).click();
    await expect(row("claude")).toContainText("Claude Code is installed but not signed in. To sign in:");
    await expect(row("claude").getByRole("listitem")).toHaveText(["Press Sign in with Claude below. Your browser opens.", "Sign in there with the account that has your plan, then come back here."]);
    await win.getByRole("button", { name: "Sign in with Claude" }).click();
    await expect(status("claude")).toHaveText(/^Available · 3 models · new@example.com · max$/);

    // The switch: off reads Off; on asks again.
    await win.getByRole("switch", { name: "Use Codex" }).click();
    await expect(status("codex")).toHaveText("Off");
    await win.getByRole("switch", { name: "Use Codex" }).click();
    await expect(status("codex")).toHaveText(/^Available/, { timeout: 20_000 });

    // The OpenAI-compatible server: the address and the key are saved in one change, and the key never comes back.
    await win.getByRole("button", { name: "OpenAI-compatible details" }).click();
    await expect(win.getByRole("textbox", { name: "API key" })).toHaveAttribute("placeholder", /API key \(not needed/);
    await win.getByRole("textbox", { name: "Base URL" }).fill("http://127.0.0.1:9/v1");
    await win.getByLabel("API key").fill("sk-e2e-secret");
    await win.getByRole("button", { name: "Save" }).click();
    await expect(win.getByLabel("API key")).toHaveAttribute("placeholder", "Stored");
    await expect(win.getByText("Changing the address clears the saved key")).toBeVisible();
    await expect(win.getByLabel("API key")).toHaveValue("");
    await expect(win.getByRole("textbox", { name: "Base URL" })).toHaveValue("http://127.0.0.1:9/v1");
    const saved = await win.evaluate(async () => (await window.jukpo.models.providers()).find((p) => p.id === "openai"));
    expect(saved).toMatchObject({ baseUrl: "http://127.0.0.1:9/v1", hasKey: true });
    expect(JSON.stringify(saved)).not.toContain("sk-e2e-secret");
    await expect(win.locator("body")).not.toContainText("sk-e2e-secret");
    // Saving only a new address (no key typed) keeps the form honest: it still saves.
    await win.getByRole("textbox", { name: "Base URL" }).fill("not a url");
    await win.getByRole("button", { name: "Save" }).click();
    await expect(row("openai").getByRole("alert")).toBeVisible();
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("tiers: Fast, Standard and Deep each choose provider, then model; a model with levels gets a level select; Same as Standard", async () => {
  const scratch = await scratchDir("jukpo-e2e-fake-");
  const { app, close } = await launch({ env: await fakeEnvironment(scratch, "settings") });
  try {
    const win = await app.firstWindow();
    await win.setViewportSize({ width: 1200, height: 1000 });
    await openSettings(win, "Model");
    await expect(win.getByTestId("status-codex")).toHaveText(/^Available/);
    const tiers = () => win.evaluate(() => window.jukpo.models.tiers());
    await expect(win.getByRole("button", { name: "Standard model" })).toHaveText("Choose a model");
    await expect(win.getByRole("button", { name: "Fast model" })).toHaveText("Same as Standard");
    await expect(win.getByRole("button", { name: /thinking level/ })).toHaveCount(0);

    // Two levels of menu: provider, then model. The submenu opens to the left of the menu, never over it.
    // (Radix hides the other layers from the accessibility tree while one opens, so items are found by role attribute.)
    const items = win.locator('[role="menuitem"], [role="menuitemradio"]');
    /** Opens a provider's submenu by keyboard (Right, as in any left-to-right menu, though it opens leftwards here), which does not depend on where the pointer passes. */
    const openProvider = async (name: string) => {
      await items.filter({ hasText: name }).focus();
      await win.keyboard.press("ArrowRight");
    };
    await win.getByRole("button", { name: "Standard model" }).click();
    // A provider says whose models it has, after its name.
    await expect(items).toHaveText(["CodexOpenAI"]);
    await openProvider("Codex");
    await expect(items).toHaveText(["CodexOpenAI", "GPT-5.5"]);
    const menu = (await items.filter({ hasText: "Codex" }).boundingBox())!;
    const sub = (await items.filter({ hasText: "GPT-5.5" }).boundingBox())!;
    expect(sub.x + sub.width).toBeLessThanOrEqual(menu.x + 2);
    await shot(win, "shell-settings-tiers");
    await win.keyboard.press("Enter");
    await expect(win.getByRole("button", { name: "Standard model" })).toHaveText("GPT-5.5 · Codex");
    expect((await tiers()).standard).toEqual({ provider: "codex", model: "gpt-5.5@high" }); // choosing the model picks its usual level

    // The level select appears beside it, with the current level checked.
    const level = win.getByRole("button", { name: "Standard thinking level" });
    await expect(level).toHaveText("High");
    await level.click();
    await expect(win.getByRole("menuitemradio")).toHaveText(["Low", "Medium", "High"]);
    await expect(win.getByRole("menuitemradio", { name: "High" })).toHaveAttribute("aria-checked", "true");
    await win.getByRole("menuitemradio", { name: "Medium" }).click();
    await expect(level).toHaveText("Medium");
    expect((await tiers()).standard).toEqual({ provider: "codex", model: "gpt-5.5@medium" });

    // The current choice is the checked item.
    await win.getByRole("button", { name: "Standard model" }).click();
    await openProvider("Codex");
    await expect(items.filter({ hasText: "GPT-5.5" })).toHaveAttribute("aria-checked", "true");
    await win.keyboard.press("Escape");
    await win.keyboard.press("Escape");

    // Deep starts on Same as Standard (checked), and goes back to it.
    await win.getByRole("button", { name: "Deep model" }).click();
    await expect(win.getByRole("menuitemradio", { name: "Same as Standard" })).toHaveAttribute("aria-checked", "true");
    await openProvider("Codex");
    await win.keyboard.press("Enter");
    await expect(win.getByRole("button", { name: "Deep thinking level" })).toHaveText("High");
    await win.getByRole("button", { name: "Deep model" }).click();
    await win.getByRole("menuitemradio", { name: "Same as Standard" }).click();
    await expect(win.getByRole("button", { name: "Deep model" })).toHaveText("Same as Standard");
    expect((await tiers()).deep).toBeNull();
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("model work settings persist across restart", async () => {
  const { app, close, reopen } = await launch();
  try {
    const win = await app.firstWindow();
    await openSettings(win, "Model");
    const calls = win.getByRole("combobox", { name: "Model calls at once" });
    const background = win.getByRole("switch", { name: "Background work" });
    await expect(calls).toBeEnabled();
    await expect(calls).toHaveValue("4");
    await expect(background).toHaveAttribute("aria-checked", "true");
    await calls.selectOption("6");
    await expect(calls).toHaveValue("6");
    await background.click();
    await expect(background).toHaveAttribute("aria-checked", "false");
    await expect(calls).toBeEnabled();
    const restarted = await (await reopen()).firstWindow();
    await openSettings(restarted, "Model");
    await expect(restarted.getByRole("combobox", { name: "Model calls at once" })).toHaveValue("6");
    await expect(restarted.getByRole("switch", { name: "Background work" })).toHaveAttribute("aria-checked", "false");
  } finally {
    await close();
  }
});

test("storage: under JUKPO_HOME the record's place is fixed, and Change… says so", async () => {
  const { app, home, close } = await launch();
  try {
    const win = await app.firstWindow();
    await openSettings(win, "Storage");
    await expect(win.getByTestId("record-folder")).toHaveText(join(home, "record"));
    await expect(win.getByRole("button", { name: "Change…" })).toBeDisabled();
    await expect(win.getByText("Set by JUKPO_HOME")).toBeVisible();
    await expect(win.getByRole("button", { name: "Open folder" })).toBeEnabled();
    await shot(win, "shell-settings-storage");
  } finally {
    await close();
  }
});

test("storage: Open folder, and Change… with what the next start will do by the record folder's rules; a pending change can be cancelled", async () => {
  const scratch = await scratchDir("jukpo-e2e-pick-");
  const { app, home, userData, close } = await launch({ ownPlace: true });
  try {
    const win = await app.firstWindow();
    await spy(app);
    await openSettings(win, "Storage");
    // Linux keeps the record under XDG_DATA_HOME (the launcher points it into the temp root); macOS and Windows keep it inside userData, which --user-data-dir put in the temp root.
    const record = process.platform === "linux" ? join(dirname(home), "data", "Jukpo", "record") : join(await realpath(userData), "record"); // (the app shows the real place: on macOS a temp folder is reached through a link)
    await expect(win.getByTestId("record-folder")).toHaveText(record);
    await expect(win.getByRole("button", { name: "Change…" })).toBeEnabled();
    await expect(win.getByTestId("record-next")).toHaveCount(0);

    await win.getByRole("button", { name: "Open folder" }).click();
    await expect.poll(() => calls(app, "openPath")).toEqual([record]);

    // The folder picker is the main process's; a test answers it.
    const pick = (path: string | null) =>
      app.evaluate(({ dialog }, p) => {
        (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({ canceled: p === null, filePaths: p === null ? [] : [p] });
      }, path);
    const next = async () => (JSON.parse(await readFile(join(userData, "settings.json"), "utf8")) as { record?: { next?: string } }).record?.next;

    await pick(null);
    await win.getByRole("button", { name: "Change…" }).click();
    await expect(win.getByTestId("record-next")).toHaveCount(0);

    const empty = join(scratch, "empty");
    await mkdir(empty);
    await pick(empty);
    await win.getByRole("button", { name: "Change…" }).click();
    await expect(win.getByTestId("record-next")).toContainText(`${empty}. It is empty, so your record will be copied into it.`);
    expect(await next()).toBe(empty);
    await shot(win, "shell-settings-storage-chosen");

    // A pending change can be cancelled: nothing is saved.
    await win.getByRole("button", { name: "Cancel change" }).click();
    await expect(win.getByTestId("record-next")).toHaveCount(0);
    expect(await next()).toBeUndefined();

    const synced = join(scratch, "synced");
    await mkdir(synced);
    await writeFile(join(synced, "jukpo-record.json"), "{}");
    await pick(synced);
    await win.getByRole("button", { name: "Change…" }).click();
    await expect(win.getByTestId("record-next")).toContainText(`${synced}. It already holds a record, which will be used as it is.`);
    expect(await next()).toBe(synced);

    const other = join(scratch, "documents");
    await mkdir(other);
    await writeFile(join(other, "notes.txt"), "x");
    await pick(other);
    await win.getByRole("button", { name: "Change…" }).click();
    await expect(win.getByTestId("record-next")).toContainText(`${join(other, "Jukpo")}. It holds other files, so your record will be copied into a Jukpo folder inside it.`);
    // The record in use is still the old one: nothing moves until the next start.
    await expect(win.getByTestId("record-folder")).toHaveText(record);
    expect(await next()).toBe(other);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("reduce motion follows the computer's own setting until it is chosen; Settings remembers its section", async () => {
  const { app, home, close } = await launch();
  try {
    const win = await app.firstWindow();
    await win.emulateMedia({ reducedMotion: "reduce" });
    await openSettings(win, "Appearance");
    await expect.poll(() => html(win, "motion")).toBe("reduced");
    const motion = win.getByRole("switch", { name: "Reduce motion" });
    await expect(motion).toHaveAttribute("aria-checked", "true");
    await motion.click(); // the learner's choice now wins
    await expect.poll(() => html(win, "motion")).toBe("full");
    await expect.poll(async () => JSON.parse(await readFile(join(home, "appearance.json"), "utf8")).reduceMotion).toBe(false);
    await win.emulateMedia({ reducedMotion: "no-preference" });
    await motion.click();
    await expect.poll(() => html(win, "motion")).toBe("reduced");

    // Settings opens on the section it was left on.
    await openSettings(win, "Storage");
    await win.getByRole("button", { name: "Home", exact: true }).click();
    await win.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(win.getByTestId("record-folder")).toBeVisible();
  } finally {
    await close();
  }
});

test("a move that failed at the start is told once on Home, with a way to Storage", async () => {
  const scratch = await scratchDir("jukpo-e2e-move-");
  const target = join(scratch, "target");
  await mkdir(target);
  // A folder was chosen last time, but there is no record yet to copy into it: the move cannot happen, and the record stays.
  const { app, close } = await launch({
    ownPlace: true,
    before: async (home) => {
      const userData = join(dirname(home), "user-data");
      await mkdir(userData, { recursive: true });
      await writeFile(join(userData, "settings.json"), JSON.stringify({ format: 1, record: { next: target } }));
    },
  });
  try {
    const win = await app.firstWindow();
    const notice = win.getByTestId("move-notice");
    await expect(notice).toContainText("The record was not moved");
    await win.getByRole("button", { name: "Open Storage" }).click();
    await expect(win.getByTestId("record-notice")).toContainText("The record was not moved");
    await win.getByRole("button", { name: "Home", exact: true }).click();
    await expect(win.getByTestId("move-notice")).toHaveCount(0);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("about: the version, the licence and the brand note", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await openSettings(win, "About");
    await expect(win.getByTestId("version")).toHaveText("Version 0.0.0");
    // An unpackaged app never updates itself: it says so, and says why.
    await expect(win.getByTestId("update-status")).toHaveText("Updates are off in this build");
    await expect(win.getByRole("button", { name: "Check for updates" })).toBeDisabled();
    await expect(win.getByText("this copy is running from source")).toBeVisible();
    await expect(win.getByRole("button", { name: "Restart to update" })).toHaveCount(0);
    await expect(win.getByText("The code is open source under the MIT licence.")).toBeVisible();
    await expect(win.getByText(/name, logo, wordmark and app icons are all rights reserved/)).toBeVisible();
    await shot(win, "shell-settings-about");
  } finally {
    await close();
  }
});


test("Search settings shows only the matching rows of every group, and says so when none match", async () => {
  const { app, close } = await launch();
  try {
    const win = await app.firstWindow();
    await openSettings(win, "Appearance");
    const field = win.getByRole("textbox", { name: "Search settings" });
    await field.fill("motion");
    await expect(win.getByRole("switch", { name: "Reduce motion" })).toBeVisible();
    await expect(win.getByText("Content width", { exact: true })).toHaveCount(0);
    await field.fill("zzzz");
    await expect(win.getByText("Nothing in Settings matches “zzzz”.")).toBeVisible();
    await field.fill("");
    await expect(win.getByText("Content width", { exact: true })).toBeVisible();
  } finally {
    await close();
  }
});
