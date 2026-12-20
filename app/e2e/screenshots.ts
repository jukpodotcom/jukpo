// Captures light and dark Desktop and Mobile screenshots across onboarding, auth, workspace, comment, and Version
// history screens.
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { chromium, expect, type Page } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./launch";
import {
  createSpace,
  expireLease,
  joinWithInvite,
  openPage,
  setRole,
  setUpServerAdmin,
  share,
  spaceOption,
} from "./members";
import {
  createSpaceWithPage,
  joinOnPhone,
  openPageOnPhone,
  openPhone,
  setRoleOnPhone,
  shareOnPhone,
  spaceOptionOnPhone,
} from "./mobile-members";
import { startMobileBundleServer } from "./mobile-server";
import { comment, dragSelect, selectWords } from "./page-comments";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const outDir = path.resolve(import.meta.dirname, "../test-results/screenshots");

async function captureThemes(page: Page, dir: string, name: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.screenshot({ path: path.join(dir, `${name}-${theme}.png`), fullPage: true, animations: "disabled" });
  }
}

async function setUpFieldNotes(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: /Connect to Server/ }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Field Notes");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
  await page.getByLabel("Password", { exact: true }).fill("field-pass-123");
  await page.getByLabel("Confirm password").fill("field-pass-123");
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
}

async function writeSurveyNote(page: Page): Promise<void> {
  const tool = (label: string) =>
    page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: label, exact: true }).click();
  await page.getByLabel("Page title").fill("Ridge survey");
  await page.getByLabel("Page title").press("Enter");
  await page.keyboard.type("Walk the north ridge at first light and log every ");
  await tool("Bold");
  await page.keyboard.type("lichen colony");
  await tool("Bold");
  await page.keyboard.type(" above the tree line.\n");
  await page.getByRole("toolbar", { name: "Formatting" }).getByLabel("Text style").selectOption("2");
  await page.keyboard.type("Checklist\n");
  await tool("Checklist");
  await page.keyboard.type("Pack the field kit\nCalibrate the GPS\n\n");
  await page.getByRole("checkbox", { name: /Pack the field kit/ }).check();
  await tool("Quote");
  await page.keyboard.type("Leave every site as you found it.\n\n");
  await page.keyboard.type("```python ");
  await page.keyboard.type(
    [
      "def survey(site: str, grid: int = 20) -> list[str]:",
      "    # One plot per grid square above the tree line",
      '    return [f"{site}-{n}" for n in range(grid)]',
    ].join("\n"),
  );
  await expect(page.locator("pre code .hljs-keyword").first()).toHaveText("def");
}

async function nameInSheet(page: Page, title: string, name: string, confirm: string): Promise<void> {
  const sheet = page.getByRole("dialog", { name: title });
  await sheet.getByRole("textbox").fill(name);
  await sheet.getByRole("button", { name: confirm }).click();
  await expect(sheet).toBeHidden();
}

async function captureAuthScreens(page: Page, server: RunningServer, platform: "desktop" | "mobile"): Promise<void> {
  const dir = path.join(outDir, platform, "auth");

  await expect(page.getByRole("heading", { name: "Connect your server" })).toBeVisible();
  await page.waitForTimeout(1_600);
  await captureThemes(page, dir, "01-connect");

  // Step 1: Setup code
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: /Connect to Server/ }).click();
  await expect(page.getByRole("heading", { name: "Set up your server" })).toBeVisible();
  await captureThemes(page, dir, "02-setup-code");

  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 2: Server name
  await expect(page.getByRole("heading", { name: "Name your server" })).toBeVisible();
  await captureThemes(page, dir, "03-setup-name");

  await page.getByLabel("Server name").fill("Field Notes");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 3: Admin account
  await expect(page.getByRole("heading", { name: "Create your admin account" })).toBeVisible();
  await captureThemes(page, dir, "04-setup-account");

  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Display name (optional)").fill("Ada Lovelace");
  await page.getByLabel("Password", { exact: true }).fill("field-pass-123");
  await page.getByLabel("Confirm password").fill("field-pass-123");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 4: Recovery key + confirmation
  await expect(page.getByRole("heading", { name: "Save your recovery key" })).toBeVisible();
  await captureThemes(page, dir, "05-recovery-key");

  await confirmRecoveryKey(page, () => captureThemes(page, dir, "06-recovery-confirm"));

  // Signed-in workspace + invite creation
  if (platform === "desktop") {
    await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
  } else {
    await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
  }
  let inviteUrl: string;
  if (platform === "desktop") {
    await page.getByRole("button", { name: "Accounts", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Accounts" });
    await expect(settings.getByRole("group", { name: "Field Notes" })).toBeVisible();
    await settings.getByRole("navigation").getByRole("button", { name: "Manage server" }).click();
    await settings.getByRole("button", { name: "Create invite" }).click();
    const inviteCode = settings.locator("code");
    await expect(inviteCode).toContainText(`${server.origin}/invite/`);
    inviteUrl = (await inviteCode.textContent()) ?? "";
    await captureThemes(page, dir, "07-signed-in");
    await settings.getByRole("navigation").getByRole("button", { name: /@ada/ }).click();
  } else {
    await page.getByRole("button", { name: "Accounts" }).click();
    const settings = page.getByRole("dialog", { name: "Accounts" });
    await expect(settings.getByRole("group", { name: "Field Notes" })).toBeVisible();
    await settings.getByRole("button", { name: "Manage server" }).click();
    await settings.getByRole("button", { name: "Create invite" }).click();
    const inviteCode = settings.locator("code");
    await expect(inviteCode).toContainText(`${server.origin}/invite/`);
    inviteUrl = (await inviteCode.textContent()) ?? "";
    await captureThemes(page, dir, "07-signed-in");
    await settings.getByRole("button", { name: "Back to Accounts" }).click();
    await settings.getByRole("button", { name: /@ada/ }).click();
  }

  // Log out -> Connect -> Log in
  await page.getByRole("button", { name: "Log out" }).click();
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: /Connect to Server/ }).click();
  await page.getByRole("button", { name: "Log in to Field Notes" }).click();
  await expect(page.getByRole("heading", { name: "Log in to Field Notes" })).toBeVisible();
  await captureThemes(page, dir, "08-login");

  // Recover password
  await page.getByLabel("Username").fill("ada");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password on Field Notes" })).toBeVisible();
  await captureThemes(page, dir, "09-recover");

  // Join server via invite link
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Log in to Field Notes" })).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByLabel("Server address or invite link").fill(inviteUrl);
  await page.getByRole("button", { name: /Join via Invite/ }).click();
  await expect(page.getByRole("heading", { name: "Join Field Notes" })).toBeVisible();
  await expect(page.getByText("Invited by Ada Lovelace")).toBeVisible();
  await captureThemes(page, dir, "10-join");
}

test.describe("Auth screenshots", () => {
  test.beforeAll(async () => {
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
  });

  test("captures Desktop onboarding and auth screens in light and dark mode", async ({ startServer }) => {
    const server = await startServer();
    const app = await launchApp();
    try {
      await captureAuthScreens(app.page, server, "desktop");
      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  });

  test("captures Desktop workspace shell screens in light and dark mode", async ({ startServer }) => {
    const server = await startServer();
    const app = await launchApp();
    try {
      const { page } = app;
      const dir = path.join(outDir, "desktop", "workspace");

      await setUpFieldNotes(page, server);

      const sidebarNav = page.getByRole("navigation", { name: "Space sidebar" });
      await expect(sidebarNav).toBeVisible();
      await sidebarNav.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New folder" }).click();
      await page.getByLabel("Folder name").fill("Fieldwork");
      await page.getByLabel("Folder name").press("Enter");
      await sidebarNav.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New page" }).click();
      await page.getByRole("button", { name: "Change page icon" }).click();
      await page.getByRole("combobox", { name: "Search icons" }).fill("compass");
      await page.getByRole("option", { name: "Compass" }).first().click();
      await writeSurveyNote(page);
      await expect(page.getByRole("tab", { name: "Ridge survey" })).toBeVisible();

      await page.getByRole("button", { name: "New space" }).click();
      await page.getByLabel("Space name").fill("Research");
      await page.getByRole("button", { name: "Create space" }).click();
      await page.getByRole("button", { name: "Space options" }).click();
      await page.getByRole("menuitem", { name: "Edit space…" }).click();
      await page.getByRole("radio", { name: "Delft" }).click();
      await page.getByRole("tab", { name: "Icon" }).click();
      await page.getByRole("option", { name: "Flask Conical", exact: true }).click();
      await captureThemes(page, dir, "03-edit-space-dialog");
      await page.getByRole("button", { name: "Save" }).click();

      await page.getByRole("button", { name: "Personal", exact: true }).click();
      await expect(page.getByRole("button", { name: "Fieldwork", exact: true })).toBeVisible();
      await captureThemes(page, dir, "01-workspace-space");

      await page.locator(".note-surface").evaluate((surface) => surface.scrollTo({ top: surface.scrollHeight }));
      await page.locator(".note-sheet pre").hover();
      await expect(page.getByRole("tooltip")).toHaveCount(0);
      await captureThemes(page, dir, "04-code-block");

      const platform = await page.evaluate(() => document.documentElement.dataset.platform ?? null);
      await page.evaluate(() => {
        document.documentElement.dataset.platform = "mac";
      });
      await captureThemes(page, dir, "02-workspace-mac");
      await page.evaluate((value) => {
        if (value === null) delete document.documentElement.dataset.platform;
        else document.documentElement.dataset.platform = value;
      }, platform);

      await sidebarNav.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New page" }).click();
      await page.getByLabel("Page title").fill("Lichen field guide");
      await page.getByLabel("Page title").press("Enter");
      await page.keyboard.type("Crustose lichen grows flat on granite, while foliose lichen lifts at its edges.");
      await page.keyboard.press("ControlOrMeta+K");
      const search = page.getByRole("dialog", { name: "Search pages" });
      await expect(search.getByRole("listbox", { name: "Recent pages", exact: true }).getByRole("option")).toHaveCount(
        2,
      );
      await captureThemes(page, dir, "09-search-recent");
      await search.getByRole("combobox", { name: "Search pages" }).fill("lichen");
      await expect(search.getByRole("listbox", { name: "Pages", exact: true }).getByRole("option")).toHaveCount(2);
      await captureThemes(page, dir, "10-search-results");
      await page.keyboard.press("Escape");

      await page
        .getByRole("navigation", { name: "Space sidebar" })
        .getByRole("button", { name: "Open Personal overview" })
        .click();
      await expect(page.getByRole("article", { name: "Personal overview" })).toBeVisible();
      await captureThemes(page, dir, "11-space-overview");

      // Create a top-level README page and a couple of tasks to capture the Space overview README + Tasks
      // and Folder overview.
      await page.getByRole("article", { name: "Personal overview" }).getByRole("button", { name: "New page" }).click();
      await page.getByLabel("Page title").fill("README");
      await page.getByLabel("Page title").press("Enter");
      await page.keyboard.type("# Welcome to Personal");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Field notes, trip plans, and quick references live here.");
      await page.keyboard.press("Enter");
      await page.keyboard.type("- Check `Field Notes` for active logs");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Keep shared docs tidy before inviting collaborators");

      await page
        .getByRole("navigation", { name: "Space sidebar" })
        .getByRole("button", { name: "Lichen field guide", exact: true })
        .click();
      await page.getByRole("textbox", { name: "Page body" }).click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("[] Photograph crustose specimens along north ridge");
      await page.keyboard.press("Enter");
      await page.keyboard.type("[] Log GPS coordinates for site B");
      await page.keyboard.press("Enter");
      await page.keyboard.type("[x] Calibrate hand lens");

      await page
        .getByRole("navigation", { name: "Space sidebar" })
        .getByRole("button", { name: "Open Personal overview" })
        .click();
      await expect(page.getByRole("region", { name: "README" })).toBeVisible();
      await expect(page.getByRole("checkbox", { name: "Log GPS coordinates for site B" })).toBeVisible();
      await captureThemes(page, dir, "12-space-overview-readme");

      await page
        .getByRole("article", { name: "Personal overview" })
        .getByRole("button", { name: /^Fieldwork/ })
        .click();
      await expect(page.getByRole("article", { name: "Fieldwork overview" })).toBeVisible();
      await captureThemes(page, dir, "13-folder-overview");

      await page.getByRole("button", { name: "Home", exact: true }).click();
      await expect(page.getByRole("article", { name: "Home" })).toBeVisible();
      await captureThemes(page, dir, "14-home-overview");

      await page.keyboard.press("Escape");
      await sidebarNav.getByRole("button", { name: "Sort pages", exact: true }).click();
      await expect(page.getByRole("menu", { name: "Sort pages" })).toBeVisible();
      await captureThemes(page, dir, "15-sort-menu");
      await page.keyboard.press("Escape");

      await sidebarNav.getByRole("button", { name: "New", exact: true }).click();
      await expect(page.getByRole("menu", { name: "New" })).toBeVisible();
      await captureThemes(page, dir, "16-add-menu");
      await page.keyboard.press("Escape");

      await page.keyboard.press("ControlOrMeta+\\");
      await expect(page.locator('[data-pane="pane-2"]')).toBeVisible();
      await sidebarNav.getByRole("button", { name: "README", exact: true }).click();
      await expect(page.locator('[data-pane="pane-2"]').getByLabel("Page title")).toHaveValue("README");
      await captureThemes(page, dir, "17-split-view");

      await sidebarNav.getByRole("button", { name: "Ridge survey", exact: true }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await sidebarNav.getByRole("button", { name: "Trash" }).click();
      await expect(page.getByRole("dialog", { name: "Trash" })).toBeVisible();
      await captureThemes(page, dir, "18-trash");
      await page.keyboard.press("Escape");

      await page.keyboard.press("ControlOrMeta+\\");
      await sidebarNav.getByRole("button", { name: "Lichen field guide", exact: true }).click();
      await page.getByRole("button", { name: "Add property" }).click();
      await page.getByLabel("New property name").fill("status");
      await page.getByLabel("New property type").selectOption("text");
      await page.getByRole("button", { name: "Add", exact: true }).click();
      const desktopProps = page.getByRole("region", { name: "Page properties" });
      await desktopProps.getByLabel("status", { exact: true }).fill("In review");
      await page.getByRole("button", { name: "Add property" }).click();
      await page.getByLabel("New property name").fill("tags");
      await page.getByLabel("New property type").selectOption("tags");
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await desktopProps.getByLabel("Add to tags").fill("fieldwork");
      await desktopProps.getByLabel("Add to tags").press("Enter");
      await desktopProps.getByLabel("Add to tags").fill("botany");
      await desktopProps.getByLabel("Add to tags").press("Enter");
      await captureThemes(page, dir, "19-properties");

      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  });

  test("captures Desktop sharing, members, refused edits, and the Lease lock in light and dark mode", async ({
    startServer,
  }) => {
    test.setTimeout(180_000);
    const server = await startServer();
    const dir = path.join(outDir, "desktop", "sharing");
    const admin = await setUpServerAdmin(server, "Field Notes");
    const apps: LaunchedApp[] = [];
    try {
      const owner = await launchApp();
      apps.push(owner);
      const member = await launchApp();
      apps.push(member);
      const sam = { username: "sam", displayName: "Sam Rivera", password: "field-pass-456" };
      await joinWithInvite(owner.page, await admin.invite(), {
        username: "ada",
        displayName: "Ada Lovelace",
        password: "field-pass-123",
      });
      await joinWithInvite(member.page, await admin.invite(), sam);
      await admin.join("lin", "Lin Okafor");

      const { page } = owner;
      await createSpace(page, "Fieldwork");
      await page.getByRole("navigation", { name: "Space sidebar" }).getByRole("button", { name: "New" }).click();
      await page.getByRole("menuitem", { name: "New page" }).click();
      await writeSurveyNote(page);
      await share(page, "sam", "editor");

      await spaceOption(page, "Share…");
      const shareDialog = page.getByRole("dialog", { name: "Share space" });
      await shareDialog.getByLabel("Person to add").selectOption("lin");
      await shareDialog.getByLabel("Role for new member").selectOption("reader");
      await captureThemes(page, dir, "01-share-space");
      await page.keyboard.press("Escape");

      await openPage(member.page, "Fieldwork", "Ridge survey");
      await spaceOption(member.page, "Members…");
      await expect(member.page.getByRole("dialog", { name: "Members" }).getByText("@ada")).toBeVisible();
      await captureThemes(member.page, dir, "02-members");
      await member.page.keyboard.press("Escape");
      await member.close({ keepUserData: true });

      await setRole(page, "Sam Rivera", "reader");
      await server.stop();
      const offline = await launchApp(member.userData);
      apps.push(offline);
      await openPage(offline.page, "Fieldwork", "Ridge survey");
      await offline.page.getByLabel("Page title").fill("Ridge survey, revised");
      await server.start();
      await expect(offline.page.getByText("You're a reader here now")).toBeVisible({ timeout: 60_000 });
      await expect(offline.page.getByText(/^Offline/)).toBeHidden({ timeout: 60_000 });
      await captureThemes(offline.page, dir, "03-refused-banner");

      await offline.page.getByRole("button", { name: "Review unsaved changes" }).click();
      const refused = offline.page.getByRole("dialog", { name: "Unsaved changes" });
      await refused.getByRole("button", { name: /^Preview / }).click();
      await expect(refused.getByLabel(/^Markdown preview of /)).toBeVisible();
      await captureThemes(offline.page, dir, "04-refused-edits");
      await offline.page.keyboard.press("Escape");
      await offline.close({ keepUserData: true });

      await server.stop();
      expireLease(member.userData);
      const locked = await launchApp(member.userData);
      apps.push(locked);
      await expect(locked.page.getByRole("heading", { name: "Fieldwork is locked" })).toBeVisible();
      await captureThemes(locked.page, dir, "05-unlock-spaces");
      await locked.page.getByLabel("Password").fill("not-the-password");
      await locked.page.getByRole("button", { name: "Unlock" }).click();
      await expect(locked.page.getByRole("alert")).toBeVisible();
      await captureThemes(locked.page, dir, "06-unlock-wrong-password");

      for (const app of [owner, locked]) expect(app.errors).toEqual([]);
    } finally {
      for (const app of apps) await app.close();
      const memberData = apps[1]?.userData;
      if (memberData !== undefined) await rm(memberData, { recursive: true, force: true });
    }
  });

  test("captures Desktop inline comments in light and dark mode", async ({ startServer }) => {
    test.setTimeout(180_000);
    const server = await startServer();
    const dir = path.join(outDir, "desktop", "comments");
    const admin = await setUpServerAdmin(server, "Field Notes");
    const apps: LaunchedApp[] = [];
    try {
      const owner = await launchApp();
      apps.push(owner);
      const reader = await launchApp();
      apps.push(reader);
      await joinWithInvite(owner.page, await admin.invite(), {
        username: "ada",
        displayName: "Ada Lovelace",
        password: "field-pass-123",
      });
      await joinWithInvite(reader.page, await admin.invite(), {
        username: "rae",
        displayName: "Rae Okafor",
        password: "field-pass-789",
      });

      // Wide enough for the Comments panel to sit beside the Page rather than over it.
      for (const app of apps) {
        await app.electron.evaluate(({ BrowserWindow }) => {
          for (const window of BrowserWindow.getAllWindows()) window.setSize(1180, 760);
        });
        await expect.poll(() => app.page.evaluate(() => window.innerWidth)).toBeGreaterThan(1000);
      }
      const { page } = owner;
      await createSpace(page, "Fieldwork");
      await page.getByRole("navigation", { name: "Space sidebar" }).getByRole("button", { name: "New" }).click();
      await page.getByRole("menuitem", { name: "New page" }).click();
      await writeSurveyNote(page);
      await share(page, "rae", "reader");
      await openPage(reader.page, "Fieldwork", "Ridge survey");

      // A Reader's question near the top, a resolved note, and an open note lower down so margin alignment shows.
      await comment(reader.page, "north ridge", "Should we start from the south trailhead instead?");
      await reader.page.keyboard.press("Escape");
      await comment(page, "above the tree line", "Mark the line on the map first.");
      await page.getByRole("dialog", { name: "Comment thread" }).getByRole("button", { name: "Resolve" }).click();
      await page.keyboard.press("Escape");
      await comment(page, "every site", "Including the old cairns.");
      await page.keyboard.press("Escape");
      const highlight = page.getByLabel("Page body").locator("[data-comment-thread]", { hasText: "north ridge" });
      await highlight.click();
      const thread = page.getByRole("dialog", { name: "Comment thread" });
      await thread.getByRole("textbox", { name: "Reply" }).fill("North first: the light is better there at dawn.");
      await thread.getByRole("button", { name: "Reply", exact: true }).click();
      await expect(thread).toContainText("the light is better");
      await expect(thread).not.toContainText("Sending…");
      await page.mouse.move(0, 0);
      await captureThemes(page, dir, "01-popover");

      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Comments (2 open)" }).click();
      const panel = page.getByRole("complementary", { name: "Comments" });
      await expect(panel.getByRole("tab", { name: "Resolved (1)" })).toBeVisible();
      await panel.getByRole("article", { name: "every site" }).getByRole("button").click();
      await expect(panel.getByRole("textbox", { name: "Reply" })).toBeVisible();
      await page.mouse.move(0, 0);
      await captureThemes(page, dir, "02-panel");
      await panel.getByRole("button", { name: "More actions for the comment" }).click();
      await page.getByRole("menuitem", { name: "Delete comment" }).click();
      await expect(panel.getByRole("group", { name: "Confirm delete" })).toBeVisible();
      await captureThemes(page, dir, "04-delete-confirm");
      await panel.getByRole("button", { name: "Cancel" }).click();

      await expect(reader.page.getByRole("navigation", { name: "Page path" })).toContainText("Read-only");
      await dragSelect(reader.page, "lichen colony");
      await expect(reader.page.getByRole("toolbar", { name: "Selection" })).toBeVisible();
      await captureThemes(reader.page, dir, "03-reader-select");

      for (const app of apps) expect(app.errors).toEqual([]);
    } finally {
      for (const app of apps) await app.close();
    }
  });

  test("captures Desktop Version history in light and dark mode", async ({ startServer }) => {
    test.setTimeout(180_000);
    const server = await startServer();
    const dir = path.join(outDir, "desktop", "versions");
    const admin = await setUpServerAdmin(server, "Field Notes");
    const app = await launchApp();
    try {
      const { page } = app;
      await joinWithInvite(page, await admin.invite(), {
        username: "ada",
        displayName: "Ada Lovelace",
        password: "field-pass-123",
      });
      await app.electron.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) window.setSize(1180, 760);
      });
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeGreaterThan(1000);
      await createSpace(page, "Fieldwork");
      await page.getByRole("navigation", { name: "Space sidebar" }).getByRole("button", { name: "New" }).click();
      await page.getByRole("menuitem", { name: "New page" }).click();
      await writeSurveyNote(page);
      await page.getByRole("button", { name: "Add property" }).click();
      await page.getByLabel("New property name").fill("status");
      await page.getByLabel("New property type").selectOption("text");
      await page.getByRole("button", { name: "Add", exact: true }).click();
      const status = page.getByRole("region", { name: "Page properties" }).getByLabel("status", { exact: true });
      await status.fill("Draft");

      const openHistory = async () => {
        await page
          .getByRole("navigation", { name: "Page path" })
          .getByRole("button", { name: "Version history" })
          .click();
        const history = page.getByRole("dialog", { name: "Version history" });
        await expect(history.getByText(/Loading/)).toHaveCount(0);
        return history;
      };
      const saveVersion = async (count: number) => {
        const history = await openHistory();
        await history.getByRole("button", { name: "Save version" }).click();
        await expect(history.getByRole("option")).toHaveCount(count);
        await page.keyboard.press("Escape");
        await expect(history).toBeHidden();
      };

      // Two saved Versions, then edits to the title, a property, and the body since the older one.
      await saveVersion(1);
      await dragSelect(page, "first light");
      await page.keyboard.type("dawn");
      await saveVersion(2);
      await page.getByLabel("Page title").fill("Ridge survey, north face");
      await status.fill("Scheduled");
      await dragSelect(page, "every site");
      await page.keyboard.type("the north cairns");

      const history = await openHistory();
      await expect(history.getByText("Unsynced")).toHaveCount(0, { timeout: 15_000 });
      await history.getByRole("option").last().click();
      await expect(history.getByRole("region", { name: "Title changes" })).toBeVisible();
      await page.mouse.move(0, 0);
      await captureThemes(page, dir, "01-history");

      await history.getByRole("button", { name: "Restore this version" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Version restored" })).toBeVisible();
      await expect(page.getByLabel("Page title")).toHaveValue("Ridge survey");
      await captureThemes(page, dir, "02-restored");

      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  });

  test("captures Desktop Settings and server admin screens in light and dark mode", async ({ startServer }) => {
    test.setTimeout(120_000);
    const server = await startServer();
    const dir = path.join(outDir, "desktop", "admin");
    const root = await setUpServerAdmin(server, "Field Notes");
    for (const [username, displayName] of Object.entries({
      sam: "Sam Rivera",
      lin: "Lin Okafor",
      kim: "Kim Park",
    })) {
      await root.join(username, displayName);
    }
    await root.act("kim", "disable");
    await root.join("max", "Max Ortiz");
    await root.act("max", "delete");
    const app = await launchApp();
    try {
      const { page } = app;
      await joinWithInvite(page, await root.invite(), {
        username: "ada",
        displayName: "Ada Lovelace",
        password: "field-pass-123",
      });
      await root.act("ada", "make-admin");

      await page.getByRole("button", { name: "Account (Ada Lovelace)" }).click();
      const settings = page.getByRole("dialog", { name: "Accounts" });
      await expect(settings.getByText("Connected to Field Notes")).toBeVisible();
      await expect(settings.getByText("Admin", { exact: true })).toBeVisible();
      await captureThemes(page, dir, "01-settings-account");

      await settings.getByRole("navigation").getByRole("button", { name: "Manage server" }).click();
      await settings.getByRole("button", { name: "Create invite" }).click();
      await expect(settings.getByRole("list", { name: "Open invites" }).getByRole("listitem")).toHaveCount(1);
      await expect(settings.getByRole("list", { name: "Recently deleted" })).toContainText("@max");
      await settings.getByRole("heading", { name: "Server", exact: true }).scrollIntoViewIfNeeded();
      await captureThemes(page, dir, "02-manage-server");

      await settings.getByRole("button", { name: "More for Sam Rivera" }).click();
      await expect(page.getByRole("menu", { name: "Actions for Sam Rivera" })).toBeVisible();
      await captureThemes(page, dir, "03-user-actions-menu");

      await page.getByRole("menuitem", { name: "Delete" }).click();
      await expect(page.getByRole("dialog", { name: "Delete Sam Rivera?" })).toBeVisible();
      await captureThemes(page, dir, "04-delete-user-confirm");
      await page.getByRole("button", { name: "Cancel" }).click();
      await settings.getByRole("list", { name: "Open invites" }).scrollIntoViewIfNeeded();
      await captureThemes(page, dir, "05-deleted-and-invites");

      await settings.getByRole("button", { name: "Close" }).click();
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      const appSettings = page.getByRole("dialog", { name: "Settings" });
      await expect(appSettings).toBeVisible();
      await expect(appSettings.getByRole("radio", { name: /Flynt/ })).toBeChecked();
      await captureThemes(page, dir, "06-appearance");
      await appSettings.getByText("Tokyo Night", { exact: true }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "tokyo-night");
      await appSettings.getByRole("button", { name: "Close" }).click();
      await captureThemes(page, dir, "07-tokyo-night");
      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  });

  test("captures the Desktop rich editor in light and dark mode", async ({ startServer }) => {
    const server = await startServer();
    const app = await launchApp();
    try {
      const { page } = app;
      const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
      const body = page.getByRole("textbox", { name: "Page body" });
      const pick = async (menu: string, typed: string, option: string) => {
        await page.keyboard.type(typed);
        await page.getByRole("listbox", { name: menu }).getByRole("option", { name: option, exact: true }).click();
      };
      const lastLine = () => body.locator(":scope > p").last().click();

      await setUpFieldNotes(page, server);
      await sidebar.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New page" }).click();
      await page.getByLabel("Page title").fill("Base camp");
      await sidebar.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New page" }).click();
      await page.getByLabel("Page title").fill("Expedition brief");
      await page.getByLabel("Page title").press("Enter");

      await page.keyboard.type("Supplies are staged at ");
      await pick("Link page", "[[base", "Base camp");
      await page.keyboard.type("for the north ridge.");
      await pick("Insert block", "\n/callout", "Callout");
      await page.keyboard.type("Turn back if the cloud base drops below the ridge line.");
      await lastLine();
      await pick("Insert block", "/table", "Table");
      const cells = ["Day", "Route", "Distance", "1", "Valley trail", "9 km", "2", "North ridge", "6 km"];
      for (const [index, cell] of cells.entries()) {
        if (index > 0) await page.keyboard.press("Tab");
        await page.keyboard.type(cell);
      }
      await lastLine();

      await sidebar.getByRole("button", { name: "Base camp", exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Base camp");
      await page.getByLabel("Page title").press("Enter");
      await page.keyboard.type("Stock the tents before ");
      await pick("Link page", "[[exped", "Expedition brief");

      await sidebar.getByRole("button", { name: "Expedition brief", exact: true }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Expedition brief");
      await expect(
        page.getByRole("region", { name: "Linked from" }).getByRole("button", { name: /Base camp/ }),
      ).toBeVisible();
      // Clicking into the body could land on the link to Base camp and open it, so the title takes the focus.
      await page.getByLabel("Page title").focus();
      await expect(page.getByLabel("Page title")).toHaveValue("Expedition brief");
      await expect(body.locator('[data-type="callout"]')).toContainText("Turn back if the cloud base drops");
      await expect(body.locator("table td").filter({ hasText: "North ridge" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Linked from" })).toBeVisible();
      await captureThemes(page, path.join(outDir, "desktop", "workspace"), "05-rich-editor");

      await body
        .locator(":scope > p")
        .first()
        .dblclick({ position: { x: 8, y: 10 } });
      const bubble = page.getByRole("toolbar", { name: "Selection formatting" });
      await bubble.getByRole("button", { name: "Highlight", exact: true }).click();

      await lastLine();
      await page.keyboard.press("ControlOrMeta+f");
      await page.getByRole("search", { name: "Find in page" }).getByRole("textbox").fill("ridge");
      await expect(page.getByRole("search", { name: "Find in page" }).getByRole("status")).toHaveText("1 of 3");
      await captureThemes(page, path.join(outDir, "desktop", "workspace"), "06-find-bar");

      const find = page.getByRole("search", { name: "Find in page" });
      await find.getByRole("textbox").press("Escape");
      await lastLine();
      await pick("Insert block", "/link", "Image link");
      await page.getByLabel("Image address").fill("https://pictures.example.com/north-ridge.jpg");
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await expect(body.locator(".web-image").getByRole("button", { name: "Load image" })).toBeVisible();
      await body.locator(".web-image").scrollIntoViewIfNeeded();
      await captureThemes(page, path.join(outDir, "desktop", "workspace"), "07-web-image");

      await app.electron.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) window.setSize(640, 720);
      });
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(640);
      await page.getByLabel("Page title").click();
      await page.keyboard.press("ControlOrMeta+f");
      await find.getByRole("textbox").fill("ridge");
      await expect(find.getByRole("status")).toHaveText("1 of 3");
      await captureThemes(page, path.join(outDir, "desktop", "workspace"), "08-find-bar-narrow");

      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  });

  test("captures the Mobile rich editor in light and dark mode", async ({ startServer }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    try {
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        const errors: string[] = [];
        try {
          const page = await context.newPage();
          page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
          page.on("console", (message) => {
            if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
          });
          const dir = path.join(outDir, "mobile", "workspace");
          const body = page.getByRole("textbox", { name: "Page body" });
          const tool = (label: string) =>
            page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: label, exact: true }).tap();
          const insert = async (block: string) => {
            await tool("Insert");
            await page.getByRole("dialog", { name: "Insert block" }).getByRole("menuitem", { name: block }).tap();
          };
          const linkNote = async (query: string, title: string) => {
            await tool("Link page");
            const sheet = page.getByRole("dialog", { name: "Link page" });
            await sheet.getByRole("searchbox").fill(query);
            await sheet.getByRole("button", { name: title }).tap();
          };
          const lastLine = () => body.locator(":scope > p").last().tap();
          const back = () => page.getByRole("button", { name: "Back to Personal" }).click();

          await page.goto(bundle.origin);
          await setUpFieldNotes(page, server);
          await page.getByRole("button", { name: /^Personal/ }).click();
          await page.getByRole("button", { name: "New", exact: true }).click();
          await page.getByRole("menuitem", { name: "New page" }).click();
          await page.getByLabel("Page title").fill("Base camp");
          await back();
          await page.getByRole("button", { name: "New", exact: true }).click();
          await page.getByRole("menuitem", { name: "New page" }).click();
          await page.getByLabel("Page title").fill("Expedition brief");
          await page.getByLabel("Page title").press("Enter");

          await page.keyboard.type("Supplies are staged at ");
          await linkNote("base", "Base camp");
          await page.keyboard.type("for the north ridge.");
          await page.keyboard.press("Enter");
          await insert("Callout");
          await page.keyboard.type("Turn back if the cloud base drops below the ridge line.");
          await lastLine();
          await insert("Table");
          const cells = ["Day", "Route", "Distance", "1", "Valley trail", "9 km", "2", "North ridge", "6 km"];
          for (const [index, cell] of cells.entries()) {
            if (index > 0) await page.keyboard.press("Tab");
            await page.keyboard.type(cell);
          }
          await lastLine();
          const fileChooser = page.waitForEvent("filechooser");
          await insert("File");
          await (
            await fileChooser
          ).setFiles({ name: "permit.txt", mimeType: "text/plain", buffer: Buffer.from("Permit 2207") });
          await expect(body.getByRole("button", { name: "Open permit.txt" })).toBeVisible();

          await back();
          await page.getByRole("button", { name: "Base camp", exact: true }).click();
          await page.getByLabel("Page title").press("Enter");
          await page.keyboard.type("Stock the tents before ");
          await linkNote("exped", "Expedition brief");
          await back();
          await page.getByRole("button", { name: "Expedition brief", exact: true }).click();
          await expect(
            page.getByRole("region", { name: "Linked from" }).getByRole("button", { name: /Base camp/ }),
          ).toBeVisible();

          await body.locator("table td").filter({ hasText: "North ridge" }).tap();
          await expect(page.getByRole("toolbar", { name: "Table" })).toBeVisible();
          await captureThemes(page, dir, "09-rich-editor");

          // At the line's start, clear of the Note link in it.
          await body
            .locator(":scope > p")
            .first()
            .tap({ position: { x: 2, y: 10 } });
          await tool("Insert");
          await expect(page.getByRole("dialog", { name: "Insert block" })).toBeVisible();
          await captureThemes(page, dir, "10-insert-sheet");
          await page.getByRole("button", { name: "Cancel" }).tap();

          await page.getByRole("button", { name: "Find in page" }).tap();
          await page.getByRole("search", { name: "Find in page" }).getByRole("textbox").fill("ridge");
          await expect(page.getByRole("search", { name: "Find in page" }).getByRole("status")).toHaveText("1 of 3");
          await captureThemes(page, dir, "11-find-bar");
          expect(errors).toEqual([]);
        } finally {
          await context.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      await bundle.stop();
    }
  });

  test("captures Mobile onboarding and auth screens in light and dark mode", async ({ startServer }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    try {
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        const errors: string[] = [];
        try {
          const page = await context.newPage();
          page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
          page.on("console", (message) => {
            if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
          });
          await page.goto(bundle.origin);
          await captureAuthScreens(page, server, "mobile");
          expect(errors).toEqual([]);
        } finally {
          await context.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      await bundle.stop();
    }
  });

  test("captures Mobile workspace navigation screens in light and dark mode", async ({ startServer }) => {
    const server = await startServer();
    const bundle = await startMobileBundleServer();
    try {
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        const errors: string[] = [];
        try {
          const page = await context.newPage();
          page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
          page.on("console", (message) => {
            if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
          });
          const dir = path.join(outDir, "mobile", "workspace");
          await page.goto(bundle.origin);
          await setUpFieldNotes(page, server);
          await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();

          // Fill Personal with a folder, notes, and icons.
          await page.getByRole("button", { name: /^Personal/ }).click();
          await page.getByRole("button", { name: "New", exact: true }).click();
          await page.getByRole("menuitem", { name: "New folder" }).click();
          await nameInSheet(page, "New folder", "Fieldwork", "Create folder");
          await page.getByRole("button", { name: "New", exact: true }).click();
          await page.getByRole("menuitem", { name: "New page" }).click();
          await page.getByRole("button", { name: "Change page icon" }).click();
          await page.getByRole("combobox", { name: "Search icons" }).fill("compass");
          await page.getByRole("option", { name: "Compass" }).first().click();
          await page.getByRole("button", { name: "Back to Personal" }).click();
          await page.getByRole("button", { name: /^Fieldwork/ }).click();
          await page.getByRole("button", { name: "New", exact: true }).click();
          await page.getByRole("menuitem", { name: "New folder" }).click();
          await nameInSheet(page, "New folder", "Survey sites", "Create folder");
          await page.getByRole("button", { name: "New", exact: true }).click();
          await page.getByRole("menuitem", { name: "New page" }).click();
          await writeSurveyNote(page);
          await expect(page.getByRole("navigation", { name: "Page path" })).toContainText("Ridge survey");
          await captureThemes(page, dir, "04-page");
          await page.getByRole("button", { name: "Back to Fieldwork" }).click();
          await expect(page.getByRole("navigation", { name: "Folder path" })).toBeVisible();
          await captureThemes(page, dir, "03-folder");

          await page.getByRole("button", { name: "Options for Survey sites" }).click();
          await expect(page.getByRole("menu", { name: "Survey sites" })).toBeVisible();
          await captureThemes(page, dir, "05-item-actions");
          await page.getByRole("button", { name: "Cancel" }).click();

          await page.getByRole("button", { name: "Back to Personal" }).click();
          await expect(page.getByRole("button", { name: /^Fieldwork/ })).toBeVisible();
          await captureThemes(page, dir, "02-space-contents");

          await page.getByRole("button", { name: "Search pages" }).click();
          const searchPanel = page.getByRole("dialog", { name: "Search pages" });
          await expect(searchPanel.getByRole("listbox", { name: "Recent pages", exact: true })).toBeVisible();
          await expect(searchPanel.getByRole("option")).toHaveCount(2);
          await captureThemes(page, dir, "09-search-recent");
          await searchPanel.getByRole("combobox", { name: "Search pages" }).fill("ridge");
          await expect(searchPanel.getByRole("option")).toHaveCount(1);
          await captureThemes(page, dir, "10-search-results");
          await searchPanel.getByRole("button", { name: "Cancel" }).click();
          await expect(searchPanel).toBeHidden();

          await page.getByRole("button", { name: "Sort pages" }).click();
          await expect(page.getByRole("dialog", { name: "Sort pages" })).toBeVisible();
          await captureThemes(page, dir, "11-sort-sheet");
          await page.getByRole("button", { name: "Cancel" }).click();

          // Trash one Page, capture full-screen Mobile Trash, then restore it so counts stay intact.
          await page.getByRole("button", { name: "Options for Untitled" }).click();
          await page.getByRole("menuitem", { name: "Delete" }).click();
          await page.getByRole("button", { name: /^Trash/ }).click();
          const trashDialog = page.getByRole("dialog", { name: "Trash" });
          await expect(trashDialog).toBeVisible();
          await captureThemes(page, dir, "12-trash");
          await trashDialog.getByRole("button", { name: "Restore" }).click();
          await trashDialog.getByRole("button", { name: "Close trash" }).click();
          await expect(trashDialog).toBeHidden();

          // Second space with a custom Look, then the Spaces list.
          await page.getByRole("button", { name: "Back to Spaces" }).click();
          await page.getByRole("button", { name: "New space" }).click();
          await expect(page.getByRole("dialog", { name: "New space" })).toBeVisible();
          await page.getByRole("dialog", { name: "New space" }).getByRole("textbox").fill("Research");
          await captureThemes(page, dir, "06-new-space-sheet");
          await page.getByRole("dialog", { name: "New space" }).getByRole("button", { name: "Create space" }).click();
          await page.getByRole("button", { name: "Space options" }).click();
          await page.getByRole("menuitem", { name: "Edit space…" }).click();
          await page.getByRole("radio", { name: "Delft" }).click();
          await page.getByRole("tab", { name: "Icon" }).click();
          await page.getByRole("option", { name: "Flask Conical", exact: true }).click();
          await captureThemes(page, dir, "07-edit-space-dialog");
          await page.getByRole("button", { name: "Save" }).click();
          await page.getByRole("button", { name: "Back to Spaces" }).click();
          await expect(page.getByRole("button", { name: /^Research/ })).toBeVisible();
          await expect(page.getByRole("button", { name: /^Personal/ })).toContainText("2 pages · 2 folders");
          await captureThemes(page, dir, "01-spaces");

          await page.getByRole("button", { name: "Accounts" }).click();
          await expect(page.getByRole("dialog", { name: "Accounts" })).toBeVisible();
          await captureThemes(page, dir, "08-accounts");
          await page.getByRole("button", { name: "Close" }).click();

          await page.getByRole("button", { name: /^Personal/ }).click();
          await page.getByRole("button", { name: /^Fieldwork/ }).click();
          await page.getByRole("button", { name: "Ridge survey", exact: true }).click();
          await page.getByRole("button", { name: "Add property" }).click();
          await page.getByLabel("New property name").fill("status");
          await page.getByLabel("New property type").selectOption("text");
          await page.getByRole("button", { name: "Add", exact: true }).click();
          const mobileProps = page.getByRole("region", { name: "Page properties" });
          await mobileProps.getByLabel("status", { exact: true }).fill("Active");
          await page.getByRole("button", { name: "Add property" }).click();
          await page.getByLabel("New property name").fill("tags");
          await page.getByLabel("New property type").selectOption("tags");
          await page.getByRole("button", { name: "Add", exact: true }).click();
          await mobileProps.getByLabel("Add to tags").fill("fieldwork");
          await mobileProps.getByLabel("Add to tags").press("Enter");
          await captureThemes(page, dir, "13-properties");
          expect(errors).toEqual([]);
        } finally {
          await context.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      await bundle.stop();
    }
  });

  test("captures Mobile sharing, members, refused edits, and the Lease lock in light and dark mode", async ({
    startServer,
  }) => {
    test.setTimeout(180_000);
    const server = await startServer();
    const dir = path.join(outDir, "mobile", "sharing");
    const admin = await setUpServerAdmin(server, "Field Notes");
    const bundle = await startMobileBundleServer();
    try {
      const browser = await chromium.launch();
      try {
        const owner = await openPhone(browser, bundle.origin);
        const member = await openPhone(browser, bundle.origin);
        try {
          const ada = { username: "ada", displayName: "Ada Lovelace", password: "field-pass-123" };
          const sam = { username: "sam", displayName: "Sam Rivera", password: "field-pass-456" };
          await joinOnPhone(owner.page, await admin.invite(), ada);
          await joinOnPhone(member.page, await admin.invite(), sam);
          await admin.join("lin", "Lin Okafor");

          await createSpaceWithPage(
            owner.page,
            "Fieldwork",
            "Ridge survey",
            "North ridge cairn measured at 1,840m in clear light.",
          );
          await shareOnPhone(owner.page, "sam", "editor");

          await spaceOptionOnPhone(owner.page, "Share…");
          const shareDialog = owner.page.getByRole("dialog", { name: "Share space" });
          await shareDialog.getByLabel("Person to add").selectOption("lin");
          await shareDialog.getByLabel("Role for new member").selectOption("reader");
          await captureThemes(owner.page, dir, "01-share-space");
          await shareDialog.getByRole("button", { name: "Done" }).click();

          await openPageOnPhone(member.page, "Fieldwork", "Ridge survey");
          await member.page.getByRole("button", { name: "Back to Fieldwork" }).click();
          await spaceOptionOnPhone(member.page, "Members…");
          await expect(member.page.getByRole("dialog", { name: "Members" }).getByText("@ada")).toBeVisible();
          await captureThemes(member.page, dir, "02-members");
          await member.page.getByRole("dialog", { name: "Members" }).getByRole("button", { name: "Done" }).click();

          await member.page.getByRole("button", { name: "Ridge survey", exact: true }).click();
          await member.page.context().setOffline(true);
          await member.page.getByLabel("Page title").fill("Ridge survey, revised");
          await setRoleOnPhone(owner.page, "Sam Rivera", "reader");
          await member.page.context().setOffline(false);
          await expect(member.page.getByText("You're a reader here now")).toBeVisible({ timeout: 60_000 });
          await expect(member.page.getByText(/^Offline/)).toBeHidden({ timeout: 60_000 });
          await captureThemes(member.page, dir, "03-refused-banner");

          await member.page.getByRole("button", { name: "Review unsaved changes" }).click();
          const refused = member.page.getByRole("dialog", { name: "Unsaved changes" });
          await refused.getByRole("button", { name: /^Preview / }).click();
          await expect(refused.getByLabel(/^Markdown preview of /)).toBeVisible();
          await captureThemes(member.page, dir, "04-refused-edits");
          await member.page.keyboard.press("Escape");

          await server.stop();
          const leaseAndADayMs = 8 * 24 * 60 * 60 * 1000;
          await member.page.clock.install({ time: Date.now() + leaseAndADayMs });
          await member.page.reload();
          await member.page.getByRole("button", { name: /^Fieldwork/ }).click();
          await expect(member.page.getByRole("heading", { name: "Fieldwork is locked" })).toBeVisible();
          await captureThemes(member.page, dir, "05-unlock-spaces");

          await member.page.getByLabel("Password").fill("not-the-password");
          await member.page.getByRole("button", { name: "Unlock" }).click();
          await expect(member.page.getByRole("alert")).toBeVisible();
          await captureThemes(member.page, dir, "06-unlock-wrong-password");

          expect(owner.errors).toEqual([]);
          expect(member.errors).toEqual([]);
        } finally {
          await Promise.all([owner.context.close(), member.context.close()]);
        }
      } finally {
        await browser.close();
      }
    } finally {
      await bundle.stop();
    }
  });

  test("captures Mobile Settings and server admin screens in light and dark mode", async ({ startServer }) => {
    test.setTimeout(120_000);
    const server = await startServer();
    const dir = path.join(outDir, "mobile", "admin");
    const root = await setUpServerAdmin(server, "Field Notes");
    for (const [username, displayName] of Object.entries({
      sam: "Sam Rivera",
      lin: "Lin Okafor",
      kim: "Kim Park",
    })) {
      await root.join(username, displayName);
    }
    await root.act("kim", "disable");
    await root.join("max", "Max Ortiz");
    await root.act("max", "delete");
    const bundle = await startMobileBundleServer();
    try {
      const browser = await chromium.launch();
      try {
        const phone = await openPhone(browser, bundle.origin);
        try {
          const { page } = phone;
          await joinOnPhone(page, await root.invite(), {
            username: "ada",
            displayName: "Ada Lovelace",
            password: "field-pass-123",
          });
          await root.act("ada", "make-admin");

          await page.getByRole("button", { name: "Accounts" }).click();
          const settings = page.getByRole("dialog", { name: "Accounts" });
          await expect(settings.getByRole("button", { name: "Manage server" })).toBeVisible();
          await captureThemes(page, dir, "01-settings-root");

          await settings.getByRole("button", { name: /@ada/ }).click();
          await expect(settings.getByText("Connected to Field Notes")).toBeVisible();
          await expect(settings.getByText("Admin", { exact: true })).toBeVisible();
          await captureThemes(page, dir, "02-settings-account");

          await settings.getByRole("button", { name: "Manage server" }).click();
          await settings.getByRole("button", { name: "Create invite" }).click();
          await expect(settings.getByRole("list", { name: "Open invites" }).getByRole("listitem")).toHaveCount(1);
          await expect(settings.getByRole("list", { name: "Recently deleted" })).toContainText("@max");
          await settings.getByRole("heading", { name: "Server", exact: true }).scrollIntoViewIfNeeded();
          await captureThemes(page, dir, "03-manage-server");

          await settings.getByRole("button", { name: "More for Sam Rivera" }).click();
          await expect(page.getByRole("dialog", { name: "Sam Rivera" })).toBeVisible();
          await captureThemes(page, dir, "04-user-actions-sheet");

          await page.getByRole("menuitem", { name: "Delete" }).click();
          await expect(page.getByRole("dialog", { name: "Delete Sam Rivera?" })).toBeVisible();
          await captureThemes(page, dir, "05-delete-user-confirm");
          await page.getByRole("button", { name: "Cancel" }).click();
          await settings.getByRole("list", { name: "Open invites" }).scrollIntoViewIfNeeded();
          await captureThemes(page, dir, "06-deleted-and-invites");

          await settings.getByRole("button", { name: "Close" }).click();
          await page.getByRole("button", { name: "Settings" }).click();
          const appSettings = page.getByRole("dialog", { name: "Settings" });
          await appSettings.getByText("Catppuccin", { exact: true }).click();
          await expect(page.locator("html")).toHaveAttribute("data-theme", "catppuccin");
          await captureThemes(page, dir, "07-appearance");
          expect(phone.errors).toEqual([]);
        } finally {
          await phone.context.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      await bundle.stop();
    }
  });

  test("captures Mobile inline Page comments screens in light and dark mode", async ({ startServer }) => {
    test.setTimeout(180_000);
    const server = await startServer();
    const dir = path.join(outDir, "mobile", "comments");
    const admin = await setUpServerAdmin(server, "Field Notes");
    const bundle = await startMobileBundleServer();
    try {
      const browser = await chromium.launch();
      try {
        const owner = await openPhone(browser, bundle.origin);
        const reader = await openPhone(browser, bundle.origin);
        try {
          await joinOnPhone(owner.page, await admin.invite(), {
            username: "ada",
            displayName: "Ada Lovelace",
            password: "field-pass-123",
          });
          await joinOnPhone(reader.page, await admin.invite(), {
            username: "rae",
            displayName: "Rae Okafor",
            password: "reader-pass-123",
          });
          await createSpaceWithPage(
            owner.page,
            "Fieldwork",
            "Ridge survey",
            [
              "Walk the north ridge at first light and log every lichen colony above the tree line.",
              "Review the trail map before sunrise.",
            ].join("\n"),
          );
          await shareOnPhone(owner.page, "rae", "reader");
          await owner.page.getByRole("button", { name: "Ridge survey", exact: true }).click();
          await openPageOnPhone(reader.page, "Fieldwork", "Ridge survey");

          // 01: Reader composing a comment on a read-only Page.
          await selectWords(reader.page, "lichen colony");
          await reader.page
            .getByRole("toolbar", { name: "Selection" })
            .getByRole("button", { name: "Comment" })
            .click();
          const draft = reader.page.getByRole("dialog", { name: "New comment" });
          await draft.getByRole("textbox", { name: "Comment" }).fill("Include GPS coordinates for each colony.");
          await captureThemes(reader.page, dir, "01-compose");
          await draft.getByRole("button", { name: "Comment", exact: true }).click();
          await expect(reader.page.getByRole("dialog", { name: "Comment thread" })).toBeVisible();

          // 02: Owner viewing a thread with a reply, Resolve, and comment actions.
          await expect(owner.page.getByRole("button", { name: "Comments (1 open)" })).toBeVisible();
          await owner.page
            .getByLabel("Page body")
            .locator("[data-comment-thread]", { hasText: "lichen colony" })
            .first()
            .click();
          const ownerThread = owner.page.getByRole("dialog", { name: "Comment thread" });
          await ownerThread.getByRole("textbox", { name: "Reply" }).fill("Good call — adding coordinates now.");
          await ownerThread.getByRole("button", { name: "Reply", exact: true }).click();
          await expect(ownerThread).toContainText("Good call — adding coordinates now.");
          await expect(ownerThread).not.toContainText("Sending…");
          await captureThemes(owner.page, dir, "02-thread");

          // 03: Mobile ActionSheet for editing/deleting a reply.
          await ownerThread.getByRole("button", { name: "More actions for reply 1" }).click();
          await expect(owner.page.getByRole("dialog", { name: "Comment actions" })).toBeVisible();
          await captureThemes(owner.page, dir, "03-actions");
          await owner.page.getByRole("button", { name: "Cancel" }).click();
          await ownerThread.getByRole("button", { name: "Close", exact: true }).click();

          // 04: Comments list sheet with Open threads.
          await selectWords(owner.page, "trail map");
          await owner.page
            .getByRole("toolbar", { name: "Formatting" })
            .getByRole("button", { name: "Comment" })
            .click();
          const ownerDraft = owner.page.getByRole("dialog", { name: "New comment" });
          await ownerDraft.getByRole("textbox", { name: "Comment" }).fill("Updated map is in the pack.");
          await ownerDraft.getByRole("button", { name: "Comment", exact: true }).click();
          await owner.page
            .getByRole("dialog", { name: "Comment thread" })
            .getByRole("button", { name: "Close" })
            .click();
          await owner.page.getByRole("button", { name: "Comments (2 open)" }).click();
          await expect(owner.page.getByRole("dialog", { name: "Comments" })).toBeVisible();
          await captureThemes(owner.page, dir, "04-list");

          expect(owner.errors).toEqual([]);
          expect(reader.errors).toEqual([]);
        } finally {
          await Promise.all([owner.context.close(), reader.context.close()]);
        }
      } finally {
        await browser.close();
      }
    } finally {
      await bundle.stop();
    }
  });

  test("captures Mobile Version history in light and dark mode", async ({ startServer }) => {
    test.setTimeout(180_000);
    const server = await startServer();
    const dir = path.join(outDir, "mobile", "versions");
    const admin = await setUpServerAdmin(server, "Field Notes");
    const bundle = await startMobileBundleServer();
    try {
      const browser = await chromium.launch();
      try {
        const owner = await openPhone(browser, bundle.origin);
        try {
          const { page } = owner;
          await joinOnPhone(page, await admin.invite(), {
            username: "ada",
            displayName: "Ada Lovelace",
            password: "field-pass-123",
          });
          await createSpaceWithPage(
            page,
            "Fieldwork",
            "Ridge survey",
            [
              "Walk the north ridge at first light and log every lichen colony above the tree line.",
              "Review the trail map before sunrise.",
            ].join("\n"),
          );
          await page.getByRole("button", { name: "Ridge survey", exact: true }).click();
          await expect(page.getByLabel("Page title")).toHaveValue("Ridge survey");

          const openHistory = async () => {
            await page.getByRole("button", { name: "Version history" }).click();
            const history = page.getByRole("dialog", { name: "Version history" });
            await expect(history.getByText(/Loading/)).toHaveCount(0);
            return history;
          };
          const body = page.getByLabel("Page body");
          await body.press("ControlOrMeta+End");
          await page.keyboard.type("\nPack the field kit.");
          let history = await openHistory();
          const rows = history.getByRole("list", { name: "Versions" }).getByRole("button");
          const before = await rows.count();
          await history.getByRole("button", { name: "Save version" }).click();
          await expect(rows).toHaveCount(before + 1);
          await history.getByRole("button", { name: "Close version history" }).click();

          await page.getByLabel("Page title").fill("Ridge survey, north face");
          await selectWords(page, "first light");
          await page.keyboard.type("dawn");
          await body.press("ControlOrMeta+End");
          await page.keyboard.type("\nBook the hut for Friday.");
          await expect(body).toContainText("Book the hut");

          history = await openHistory();
          await expect(history.getByText("Unsynced")).toHaveCount(0, { timeout: 15_000 });
          await captureThemes(page, dir, "01-list");
          await rows.first().click();
          await expect(history.getByRole("region", { name: "Page changes" }).locator("ins").first()).toBeVisible();
          await captureThemes(page, dir, "02-diff");

          expect(owner.errors).toEqual([]);
        } finally {
          await owner.context.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      await bundle.stop();
    }
  });
});
