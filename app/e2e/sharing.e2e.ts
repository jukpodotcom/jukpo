import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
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
  type Member,
} from "./members";
import { test, type RunningServer } from "./real-server";

const ada: Member = { username: "ada", displayName: "Ada Lovelace", password: "owner-pass-123" };
const sam: Member = { username: "sam", displayName: "Sam Rivera", password: "member-pass-123" };

type Pair = { owner: LaunchedApp; member: LaunchedApp };

/** Ada and Sam, each on their own Desktop App, with Ada owning a Space "Studio" holding the Page "Plan". */
async function twoDevices(server: RunningServer, apps: LaunchedApp[]): Promise<Pair> {
  const admin = await setUpServerAdmin(server);
  const owner = await launchApp();
  apps.push(owner);
  const member = await launchApp();
  apps.push(member);
  await joinWithInvite(owner.page, await admin.invite(), ada);
  await joinWithInvite(member.page, await admin.invite(), sam);
  await createSpace(owner.page, "Studio");
  await writePlan(owner.page);
  return { owner, member };
}

async function writePlan(page: Page): Promise<void> {
  const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
  await sidebar.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await page.getByLabel("Page title").fill("Plan");
  await page.getByLabel("Page title").press("Enter");
  await page.keyboard.type("Shared plan for the week.\n");
  await page.keyboard.type("```js ");
  await page.keyboard.type("const week = 1;");
  await expect(page.getByLabel("Code language")).toHaveValue("javascript");
}

async function expectEditing(page: Page, editing: boolean): Promise<void> {
  const toolbar = page.getByRole("toolbar", { name: "Formatting" });
  const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
  if (editing) {
    await expect(toolbar).toBeVisible();
    await expect(page.getByLabel("Page title")).toBeEditable();
    await expect(page.getByLabel("Code language")).toBeEnabled();
    await expect(sidebar.getByRole("button", { name: "New", exact: true })).toBeVisible();
    return;
  }
  await expect(toolbar).toBeHidden();
  await expect(page.getByLabel("Page title")).not.toBeEditable();
  await expect(page.getByLabel("Page body")).toHaveAttribute("contenteditable", "false");
  await expect(page.getByLabel("Code language")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add property" })).toBeHidden();
  await expect(sidebar.getByRole("button", { name: "New", exact: true })).toBeHidden();
}

async function closeAll(apps: readonly LaunchedApp[], options?: { keepUserData?: boolean }): Promise<void> {
  await Promise.all(apps.map((app) => app.close(options)));
}

test.describe("Desktop sharing, roles, and edge states", () => {
  test.describe.configure({ timeout: 240_000 });

  test("shares a Space, lists its Members, and switches a Member live between Editor, Reader, and removed", async ({
    startServer,
  }) => {
    const server = await startServer();
    const apps: LaunchedApp[] = [];
    try {
      const { owner, member } = await twoDevices(server, apps);
      await share(owner.page, "sam", "editor");

      // Sam sees the Space and its Page live, and edits it.
      await expect(member.page.getByRole("button", { name: "Studio", exact: true })).toBeVisible();
      await openPage(member.page, "Studio", "Plan");
      await expectEditing(member.page, true);
      await member.page.getByLabel("Page body").click();
      await member.page.keyboard.press("ControlOrMeta+End");
      await member.page.keyboard.type(" Sam was here.");
      await owner.page.getByRole("navigation", { name: "Space sidebar" }).getByRole("button", { name: "Plan" }).click();
      await expect(owner.page.getByLabel("Page body")).toContainText("Sam was here.");

      // Every Member sees the member list with roles (M11), read-only unless they own the Space.
      await spaceOption(member.page, "Members…");
      const members = member.page.getByRole("dialog", { name: "Members" });
      const roster = members.getByRole("list", { name: "Members" });
      await expect(roster.getByRole("listitem")).toHaveCount(2);
      await expect(roster.getByRole("listitem").first()).toContainText("Ada Lovelace");
      await expect(roster.getByRole("listitem").first()).toContainText("Owner");
      await expect(roster.getByRole("listitem").nth(1)).toContainText("You");
      await expect(roster.getByRole("listitem").nth(1)).toContainText("Editor");
      await expect(members.getByRole("combobox")).toHaveCount(0);
      await expect(members.getByRole("button", { name: "Leave space" })).toBeVisible();
      await member.page.keyboard.press("Escape");
      await expect(members).toBeHidden();
      await expect(member.page.getByRole("button", { name: "Space options" })).toBeFocused();

      // An open folder menu closes at once when the Editor is demoted to Reader.
      const memberSidebar = member.page.getByRole("navigation", { name: "Space sidebar" });
      await memberSidebar.getByRole("button", { name: "New", exact: true }).click();
      await member.page.getByRole("menuitem", { name: "New folder" }).click();
      await member.page.getByLabel("Folder name").fill("Ideas");
      await member.page.getByLabel("Folder name").press("Enter");
      await expect(
        owner.page
          .getByRole("navigation", { name: "Space sidebar" })
          .getByRole("button", { name: "Ideas", exact: true }),
      ).toBeVisible();
      await memberSidebar.getByRole("button", { name: "Ideas", exact: true }).click({ button: "right" });
      await expect(member.page.getByRole("menu", { name: "Ideas" })).toBeVisible();

      // Demoted while the Page and folder menu are open, Sam drops into strict Reader mode at once.
      await setRole(owner.page, "Sam Rivera", "reader");
      await expect(member.page.getByRole("menu", { name: "Ideas" })).toBeHidden();
      await expectEditing(member.page, false);
      await expect(member.page.getByRole("navigation", { name: "Page path" })).toContainText("Read-only");
      await member.page.getByRole("button", { name: "Trash" }).click();
      const trash = member.page.getByRole("dialog", { name: "Trash" });
      await expect(trash.getByRole("button", { name: "Empty trash" })).toBeHidden();
      await trash.getByRole("button", { name: "Close trash" }).click();

      // Promoted back, editing returns without reopening the Page.
      await setRole(owner.page, "Sam Rivera", "editor");
      await expectEditing(member.page, true);

      // Opening the icon picker before removal proves popovers dismiss when access is lost.
      await member.page.getByRole("button", { name: "Change page icon" }).click();
      await expect(member.page.getByRole("dialog", { name: "Change icon" })).toBeVisible();

      // Removed, Sam loses the Space live and is told why; Remove confirmation keeps keyboard focus intact.
      await spaceOption(owner.page, "Share…");
      const shareDialog = owner.page.getByRole("dialog", { name: "Share space" });
      const removeSam = shareDialog.getByRole("button", { name: "Remove Sam Rivera" });
      await removeSam.focus();
      await owner.page.keyboard.press("Enter");
      await expect(shareDialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      await owner.page.keyboard.press("Escape");
      await expect(removeSam).toBeFocused();
      await removeSam.click();
      await shareDialog.getByRole("button", { name: "Confirm remove" }).click();
      await expect(shareDialog.getByRole("list", { name: "Members" }).getByRole("listitem")).toHaveCount(1);
      await owner.page.keyboard.press("Escape");
      await expect(owner.page.getByRole("button", { name: "Space options" })).toBeFocused();

      await expect(member.page.getByRole("dialog", { name: "Change icon" })).toBeHidden();
      await expect(member.page.getByRole("button", { name: "Studio", exact: true })).toBeHidden();
      await expect(member.page.getByText("You no longer have access to “Studio”")).toBeVisible();
      await expect(member.page.getByRole("button", { name: "Open Personal overview" })).toBeVisible();

      expect(owner.errors).toEqual([]);
      expect(member.errors).toEqual([]);
    } finally {
      await closeAll(apps);
    }
  });

  test("hands a shared Space over to a Member, who then deletes it", async ({ startServer }) => {
    const server = await startServer();
    const apps: LaunchedApp[] = [];
    try {
      const { owner, member } = await twoDevices(server, apps);
      await share(owner.page, "sam", "editor");
      await expect(member.page.getByRole("button", { name: "Studio", exact: true })).toBeVisible();

      await spaceOption(owner.page, "Leave space…");
      const handOver = owner.page.getByRole("dialog", { name: "Hand over space" });
      await expect(handOver.getByRole("button", { name: "Hand over and leave" })).toBeDisabled();
      await handOver.getByLabel("New owner").selectOption("sam");
      await handOver.getByRole("button", { name: "Hand over and leave" }).click();
      await expect(handOver).toBeHidden();
      await expect(owner.page.getByRole("button", { name: "Studio", exact: true })).toBeHidden();
      await expect(owner.page.getByText("You no longer have access")).toBeHidden();

      await member.page.getByRole("button", { name: "Studio", exact: true }).click();
      await expect(member.page.getByRole("navigation", { name: "Space sidebar" })).toContainText("Owner");
      await member.page.getByRole("button", { name: "Space options" }).click();
      for (const item of ["Share…", "Edit space…", "Delete space…"]) {
        await expect(member.page.getByRole("menuitem", { name: item })).toBeVisible();
      }
      await member.page.getByRole("menuitem", { name: "Delete space…" }).click();
      const deletion = member.page.getByRole("dialog", { name: "Delete space" });
      await expect(deletion.getByRole("button", { name: "Delete space" })).toBeDisabled();
      await deletion.getByLabel("Type Studio to confirm").fill("Studio");
      await deletion.getByRole("button", { name: "Delete space" }).click();
      await expect(deletion).toBeHidden();
      await expect(member.page.getByRole("button", { name: "Studio", exact: true })).toBeHidden();
      await expect(member.page.getByText("You no longer have access")).toBeHidden();

      expect(owner.errors).toEqual([]);
      expect(member.errors).toEqual([]);
    } finally {
      await closeAll(apps);
    }
  });

  test("holds a Space read-only while its Owner is deleted, and reopens it on Undo", async ({ startServer }) => {
    const server = await startServer();
    const apps: LaunchedApp[] = [];
    const admin = await setUpServerAdmin(server);
    try {
      const owner = await launchApp();
      apps.push(owner);
      const member = await launchApp();
      apps.push(member);
      await joinWithInvite(owner.page, await admin.invite(), ada);
      await joinWithInvite(member.page, await admin.invite(), sam);
      await createSpace(owner.page, "Studio");
      await writePlan(owner.page);
      await share(owner.page, "sam", "editor");
      await expect(member.page.getByRole("button", { name: "Studio", exact: true })).toBeVisible();
      await openPage(member.page, "Studio", "Plan");
      await expectEditing(member.page, true);

      await admin.act("ada", "delete");
      await expect(member.page.getByText("This space's owner was deleted")).toBeVisible();
      await expectEditing(member.page, false);

      await admin.act("ada", "restore");
      await expect(member.page.getByText("This space's owner was deleted")).toBeHidden();
      await expectEditing(member.page, true);

      expect(member.errors).toEqual([]);
    } finally {
      await closeAll(apps);
    }
  });

  test("locks a shared Space after a Lease offline until the Password unlocks it", async ({ startServer }) => {
    const server = await startServer();
    const apps: LaunchedApp[] = [];
    let relaunched: LaunchedApp | undefined;
    try {
      const { owner, member } = await twoDevices(server, apps);
      await share(owner.page, "sam", "editor");
      await openPage(member.page, "Studio", "Plan");
      await owner.close();
      await member.close({ keepUserData: true });

      await server.stop();
      expireLease(member.userData);

      relaunched = await launchApp(member.userData);
      const { page } = relaunched;
      await expect(page.getByRole("heading", { name: "Studio is locked" })).toBeVisible();
      await expect(
        page.getByRole("navigation", { name: "Space sidebar" }).getByRole("button", { name: "Plan" }),
      ).toBeHidden();
      await expect(page.getByRole("button", { name: "Search pages" })).toBeHidden();

      await page.getByLabel("Password").fill("not-the-password");
      await page.getByRole("button", { name: "Unlock" }).click();
      await expect(page.getByRole("alert")).toContainText("That password isn't right");
      await expect(page.getByLabel("Password")).toBeFocused();

      await page.getByLabel("Password").fill(sam.password);
      await page.getByRole("button", { name: "Unlock" }).click();
      await expect(page.getByRole("heading", { name: "Studio is locked" })).toBeHidden();
      const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
      await sidebar.getByRole("button", { name: "Plan", exact: true }).click();
      await expect(page.getByLabel("Page body")).toContainText("Shared plan for the week.");
      expect(relaunched.errors).toEqual([]);
    } finally {
      await relaunched?.close();
      await closeAll(apps);
      const memberData = apps[1]?.userData;
      if (memberData !== undefined) await rm(memberData, { recursive: true, force: true });
    }
  });

  test("exports and discards offline edits the Server refused after a demotion", async ({ startServer }) => {
    const server = await startServer();
    const apps: LaunchedApp[] = [];
    let relaunched: LaunchedApp | undefined;
    try {
      const { owner, member } = await twoDevices(server, apps);
      await share(owner.page, "sam", "editor");
      await openPage(member.page, "Studio", "Plan");
      await member.close({ keepUserData: true });

      await setRole(owner.page, "Sam Rivera", "reader");
      await server.stop();

      relaunched = await launchApp(member.userData);
      const { page, electron } = relaunched;
      await openPage(page, "Studio", "Plan");
      await expectEditing(page, true);
      await page.getByLabel("Page body").click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type(" Offline idea.");

      await server.start();
      const banner = page.getByText("You're a reader here now");
      await expect(banner).toBeVisible({ timeout: 60_000 });
      await expectEditing(page, false);

      await page.getByRole("button", { name: "Review unsaved changes" }).click();
      const dialog = page.getByRole("dialog", { name: "Unsaved changes" });
      const pages = dialog.getByRole("list", { name: "Unsaved pages" });
      await expect(pages.getByRole("listitem")).toHaveCount(1);
      await expect(pages).toContainText("Plan");
      await expect(pages).toContainText("Read-only");
      await dialog.getByRole("button", { name: "Preview Plan" }).click();
      await expect(dialog.getByLabel("Markdown preview of Plan")).toContainText("Offline idea.");

      const exported = path.join(relaunched.userData, "Plan.md");
      await electron.evaluate(({ dialog: dialogs }, filePath) => {
        Object.assign(dialogs, { showSaveDialog: async () => ({ canceled: false, filePath }) });
      }, exported);
      await dialog.getByRole("button", { name: "Export Plan as Markdown" }).click();
      await expect(dialog.getByRole("status")).toContainText("Exported “Plan”.");
      const markdown = await readFile(exported, "utf8");
      expect(markdown).toContain("# Plan");
      expect(markdown).toContain("Shared plan for the week.");
      expect(markdown).toContain("Offline idea.");
      expect(markdown).toContain("```js\nconst week = 1;\n```");

      const discardButton = dialog.getByRole("button", { name: "Discard & revert" });
      await discardButton.click();
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(discardButton).toBeFocused();
      await discardButton.click();
      await dialog.getByRole("button", { name: "Confirm discard & revert" }).click();
      await expect(dialog).toBeHidden();
      await expect(banner).toBeHidden();
      await expect(page.getByLabel("Page body")).toContainText("Shared plan for the week.");
      await expect(page.getByLabel("Page body")).not.toContainText("Offline idea.");
      await expect(page.getByRole("navigation", { name: "Page path" })).toContainText("Read-only");
      await expectEditing(page, false);
      expect(relaunched.errors).toEqual([]);
    } finally {
      await relaunched?.close();
      await closeAll(apps);
      const memberData = apps[1]?.userData;
      if (memberData !== undefined) await rm(memberData, { recursive: true, force: true });
    }
  });
});
