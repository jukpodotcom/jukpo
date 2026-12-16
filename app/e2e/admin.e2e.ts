import { rm } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./launch";
import { joinWithInvite, setUpServerAdmin, type Member } from "./members";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const leaseMs = 7 * 24 * 60 * 60 * 1000;
const shortDate = (timestamp: number) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(timestamp));

const ada = { username: "ada", displayName: "Ada Lovelace", password: "ada-password-123" };
const sam: Member = { username: "sam", displayName: "Sam Rivera", password: "sam-password-123" };
const bea: Member = { username: "bea", displayName: "Bea Okafor", password: "bea-password-123" };

/** Sets up a fresh Server named `name` from the Connect screen, with Ada as its first Admin. */
async function setUpAsAda(page: Page, server: RunningServer, name: string): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill(ada.username);
  await page.getByLabel("Display name (optional)").fill(ada.displayName);
  await page.getByLabel("Password", { exact: true }).fill(ada.password);
  await page.getByLabel("Confirm password").fill(ada.password);
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
}

async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  return settings;
}

/** Opens Settings on ManageServer for the Server the Device's Admin Account is on. */
async function openManageServer(page: Page): Promise<Locator> {
  const settings = await openSettings(page);
  await settings.getByRole("navigation").getByRole("button", { name: "Manage server" }).click();
  await expect(settings.getByRole("heading", { name: "Invites" })).toBeVisible();
  return settings;
}

const peopleList = (settings: Locator) => settings.getByRole("list", { name: "People", exact: true });
const personRow = (settings: Locator, username: string) =>
  peopleList(settings)
    .getByRole("listitem")
    .filter({ hasText: `@${username}` });

async function chooseUserAction(page: Page, settings: Locator, displayName: string, action: string): Promise<void> {
  await settings.getByRole("button", { name: `More for ${displayName}` }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}

async function createInvite(settings: Locator): Promise<string> {
  const invites = settings.getByRole("list", { name: "Open invites" }).getByRole("listitem");
  const before = await invites.count();
  await settings.getByRole("button", { name: "Create invite" }).click();
  await expect(invites).toHaveCount(before + 1);
  return (await invites.last().locator("code").textContent()) ?? "";
}

/** Logs in from the Connect screen, expecting the workspace unless `refusal` names the problem shown instead. */
async function logIn(page: Page, server: RunningServer, member: Member, serverName: string, refusal?: string) {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByRole("button", { name: `Log in to ${serverName}` }).click();
  await page.getByLabel("Username").fill(member.username);
  await page.getByLabel("Password").fill(member.password);
  await page.getByRole("button", { name: "Log in" }).click();
  if (refusal === undefined) {
    await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
    return;
  }
  await expect(page.getByText(refusal)).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
}

async function logOut(page: Page): Promise<void> {
  const settings = await openSettings(page);
  await settings.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("heading", { name: "Connect your server" })).toBeVisible();
}

test.describe("Desktop server admin", () => {
  test("renames the Server, manages Invites, and changes, disables, deletes, and restores Users", async ({
    startServer,
  }) => {
    test.setTimeout(180_000);
    const server = await startServer();
    const apps: LaunchedApp[] = [];
    const first = await launchApp();
    apps.push(first);
    try {
      const { page } = first;
      await setUpAsAda(page, server, "Workshop");

      // Cmd/Ctrl+, opens Settings on Ada's Account, an Admin who can manage the Server.
      await page.keyboard.press("ControlOrMeta+Comma");
      let settings = page.getByRole("dialog", { name: "Settings" });
      await expect(settings.getByRole("heading", { name: "Ada Lovelace" })).toBeVisible();
      await expect(settings.getByText("Connected to Workshop")).toBeVisible();
      // The Account pane's own button, after the one in the sections list.
      await settings.getByRole("button", { name: "Manage server" }).last().click();
      await expect(settings.getByRole("heading", { name: "Manage Workshop" })).toBeVisible();

      // Rename: blank and unchanged names can't be sent; the sent name is trimmed and reaches every view.
      const nameField = settings.getByLabel("Server name");
      const renameButton = settings.getByRole("button", { name: "Rename" });
      await expect(nameField).toHaveValue("Workshop");
      await expect(renameButton).toBeDisabled();
      await nameField.fill("   ");
      await expect(renameButton).toBeDisabled();
      await nameField.fill("  Atelier  ");
      await renameButton.click();
      await expect(settings.getByRole("heading", { name: "Manage Atelier" })).toBeVisible();
      await expect(settings.getByRole("group", { name: "Atelier" })).toBeVisible();
      await expect(nameField).toHaveValue("Atelier");
      await expect(renameButton).toBeDisabled();

      // Ada is listed first as "You", with no actions on her own User.
      await expect(personRow(settings, "ada")).toContainText("@ada · You");
      await expect(personRow(settings, "ada")).toContainText("Admin");
      await expect(settings.getByRole("button", { name: "More for Ada Lovelace" })).toHaveCount(0);

      // Invites: create two, copy one, revoke the other.
      const kept = await createInvite(settings);
      expect(kept).toContain(`${server.origin}/invite/`);
      const revoked = await createInvite(settings);
      const keptRow = settings.getByRole("listitem").filter({ hasText: kept });
      await expect(keptRow).toContainText(`Expires ${shortDate(Date.now() + leaseMs)} · Created by Ada Lovelace`);
      await keptRow.getByRole("button", { name: "Copy link" }).click();
      await expect(keptRow.getByRole("button", { name: "Copied" })).toBeVisible();
      expect(await first.electron.evaluate(({ clipboard }) => clipboard.readText())).toBe(kept);
      await settings.getByRole("listitem").filter({ hasText: revoked }).getByRole("button", { name: "Revoke" }).click();
      await expect(settings.getByText(revoked)).toHaveCount(0);
      await expect(keptRow).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(settings).toBeHidden();
      await expect(page.getByRole("navigation", { name: "Space sidebar" })).toContainText("Atelier");
      expect(first.errors).toEqual([]);
      await first.close({ keepUserData: true });

      // The name and the open Invite survive a restart.
      const admin = await launchApp(first.userData);
      apps.push(admin);
      settings = await openManageServer(admin.page);
      await expect(settings.getByLabel("Server name")).toHaveValue("Atelier");
      await expect(settings.getByText(kept)).toBeVisible();

      // A revoked Invite is refused; the kept one makes Sam a User who can't manage the Server.
      const newcomer = await launchApp();
      apps.push(newcomer);
      await newcomer.page.getByLabel("Server address or invite link").fill(revoked);
      await newcomer.page.getByRole("button", { name: "Join via Invite" }).click();
      await expect(newcomer.page.getByRole("alert")).toContainText("This invite no longer works.");
      await newcomer.page.getByRole("button", { name: "Paste another link" }).click();
      await joinWithInvite(newcomer.page, kept, sam);
      let samSettings = await openSettings(newcomer.page);
      await expect(samSettings.getByRole("heading", { name: "Sam Rivera" })).toBeVisible();
      await expect(samSettings.getByRole("button", { name: "Manage server" })).toHaveCount(0);
      await expect(samSettings.getByText("Admin", { exact: true })).toHaveCount(0);
      await newcomer.page.keyboard.press("Escape");

      // A used Invite leaves the list and can't be used again.
      await admin.page.keyboard.press("Escape");
      settings = await openManageServer(admin.page);
      await expect(settings.getByText(kept)).toHaveCount(0);
      await expect(personRow(settings, "sam")).toBeVisible();
      await expect(settings.getByRole("heading", { name: "People (2)" })).toBeVisible();

      // Promote, then demote, Sam; a menu's Escape closes only the menu.
      await chooseUserAction(admin.page, settings, "Sam Rivera", "Make admin");
      await expect(personRow(settings, "sam")).toContainText("Admin");
      await settings.getByRole("button", { name: "More for Sam Rivera" }).click();
      await expect(admin.page.getByRole("menuitem", { name: "Remove admin" })).toBeVisible();
      await admin.page.keyboard.press("Escape");
      await expect(admin.page.getByRole("menu")).toBeHidden();
      await expect(settings).toBeVisible();
      await chooseUserAction(admin.page, settings, "Sam Rivera", "Remove admin");
      await expect(personRow(settings, "sam")).not.toContainText("Admin");

      // Disabling Sam stops their live Device's sync and their logins until enabled again.
      await chooseUserAction(admin.page, settings, "Sam Rivera", "Disable");
      await expect(personRow(settings, "sam")).toContainText("Disabled");
      await expect(newcomer.page.getByText("Your account is disabled on Atelier.")).toBeVisible({ timeout: 20_000 });
      await logOut(newcomer.page);
      await logIn(newcomer.page, server, sam, "Atelier", "@sam is disabled on Atelier. Ask an admin.");
      await chooseUserAction(admin.page, settings, "Sam Rivera", "Enable");
      await expect(personRow(settings, "sam")).not.toContainText("Disabled");
      await logIn(newcomer.page, server, sam, "Atelier");

      // Deleting asks first, with the undo deadline; Cancel and Escape keep Sam.
      await chooseUserAction(admin.page, settings, "Sam Rivera", "Delete");
      let confirm = admin.page.getByRole("dialog", { name: "Delete Sam Rivera?" });
      await expect(confirm).toContainText(`You can undo this until ${shortDate(Date.now() + leaseMs)}.`);
      await expect(confirm).toContainText("Shared spaces they don't own stay with the people in them");
      await confirm.getByRole("button", { name: "Cancel" }).click();
      await expect(confirm).toBeHidden();
      await expect(personRow(settings, "sam")).toBeVisible();
      await chooseUserAction(admin.page, settings, "Sam Rivera", "Delete");
      confirm = admin.page.getByRole("dialog", { name: "Delete Sam Rivera?" });
      await admin.page.keyboard.press("Escape");
      await expect(confirm).toBeHidden();
      await expect(settings).toBeVisible();

      await chooseUserAction(admin.page, settings, "Sam Rivera", "Delete");
      await confirm.getByRole("button", { name: "Delete" }).click();
      await expect(confirm).toBeHidden();
      await expect(personRow(settings, "sam")).toHaveCount(0);
      const deletedList = settings.getByRole("list", { name: "Recently deleted" });
      await expect(deletedList).toContainText(`@sam · Until ${shortDate(Date.now() + leaseMs)}`);

      // Sam's Device learns the deadline, and Sam can't log in again until Undo.
      await expect(newcomer.page.getByText("Your account was removed from Atelier.")).toBeVisible({ timeout: 20_000 });
      await newcomer.page.getByRole("button", { name: "Account settings" }).click();
      samSettings = newcomer.page.getByRole("dialog", { name: "Settings" });
      await expect(samSettings.getByText(/An admin deleted this account\. They can undo it until/)).toBeVisible();
      await newcomer.page.keyboard.press("Escape");
      await logOut(newcomer.page);
      await logIn(newcomer.page, server, sam, "Atelier", "There's no @sam on Atelier.");

      await deletedList.getByRole("button", { name: "Undo deleting Sam Rivera" }).click();
      await expect(personRow(settings, "sam")).toBeVisible();
      await expect(settings.getByRole("heading", { name: "Recently deleted" })).toHaveCount(0);
      await logIn(newcomer.page, server, sam, "Atelier");

      for (const app of apps) expect(app.errors).toEqual([]);
    } finally {
      for (const app of apps) await app.close();
      await rm(first.userData, { recursive: true, force: true });
    }
  });

  test("never lets an Admin change themselves, and takes ManageServer from an Admin another demoted", async ({
    startServer,
  }) => {
    test.setTimeout(120_000);
    const server = await startServer();
    const apps: LaunchedApp[] = [];
    try {
      const adaApp = await launchApp();
      apps.push(adaApp);
      const beaApp = await launchApp();
      apps.push(beaApp);
      await setUpAsAda(adaApp.page, server, "Workshop");
      const adaSettings = await openManageServer(adaApp.page);
      await joinWithInvite(beaApp.page, await createInvite(adaSettings), bea);
      await adaApp.page.keyboard.press("Escape");

      // Ada promotes Bea; Bea's Settings picks up the role without logging in again.
      const reopened = await openManageServer(adaApp.page);
      await chooseUserAction(adaApp.page, reopened, "Bea Okafor", "Make admin");
      await expect(personRow(reopened, "bea")).toContainText("Admin");
      await beaApp.page.getByRole("button", { name: "Account (Bea Okafor)" }).click();
      const beaAccount = beaApp.page.getByRole("dialog", { name: "Settings" });
      await expect(beaAccount.getByRole("heading", { name: "Bea Okafor" })).toBeVisible();
      await expect(beaAccount.getByText("Admin", { exact: true })).toBeVisible();
      await beaApp.page.keyboard.press("Escape");
      const beaSettings = await openManageServer(beaApp.page);
      await expect(personRow(beaSettings, "bea")).toContainText("@bea · You");
      await expect(beaSettings.getByRole("button", { name: "More for Bea Okafor" })).toHaveCount(0);

      // Bea demotes Ada, leaving Bea the only Admin, who still can't change herself.
      await chooseUserAction(beaApp.page, beaSettings, "Ada Lovelace", "Remove admin");
      await expect(personRow(beaSettings, "ada")).not.toContainText("Admin");
      await expect(peopleList(beaSettings).getByText("Admin", { exact: true })).toHaveCount(1);
      await expect(beaSettings.getByRole("button", { name: "More for Bea Okafor" })).toHaveCount(0);
      await beaSettings.getByRole("button", { name: "More for Ada Lovelace" }).click();
      await expect(beaApp.page.getByRole("menuitem")).toHaveText(["Make admin", "Disable", "Delete"]);
      await beaApp.page.keyboard.press("Escape");

      // Ada, still looking at ManageServer, is refused and loses it.
      await reopened.getByRole("button", { name: "Create invite" }).click();
      await expect(reopened.getByText("You're no longer an admin on Workshop.")).toBeVisible();
      await expect(reopened.getByRole("button", { name: "Manage server" })).toHaveCount(0);
      await expect(reopened.getByRole("heading", { name: "Ada Lovelace" })).toBeVisible();
      await adaApp.page.keyboard.press("Escape");
      const adaAgain = await openSettings(adaApp.page);
      await expect(adaAgain.getByRole("button", { name: "Manage server" })).toHaveCount(0);

      for (const app of apps) expect(app.errors).toEqual([]);
    } finally {
      for (const app of apps) await app.close();
    }
  });

  test("filters a long People list and acts on a filtered row", async ({ startServer }) => {
    test.setTimeout(120_000);
    const server = await startServer();
    const root = await setUpServerAdmin(server, "Big House");
    for (const [username, displayName] of Object.entries({
      kim: "Kim Park",
      lin: "Lin Okafor",
      max: "Max Ortiz",
      noa: "Noa Levi",
      oli: "Oli Brandt",
    })) {
      await root.join(username, displayName);
    }
    const app = await launchApp();
    try {
      const { page } = app;
      await joinWithInvite(page, await root.invite(), ada);
      // Ada joins as a User; the directory Settings reads shows the Admin role she was given since.
      await root.act("ada", "make-admin");
      const settings = await openManageServer(page);
      await expect(settings.getByRole("heading", { name: "People (7)" })).toBeVisible();

      const filter = settings.getByRole("searchbox", { name: "Filter people" });
      await filter.fill("okafor");
      await expect(peopleList(settings).getByRole("listitem")).toHaveCount(1);
      await expect(personRow(settings, "lin")).toBeVisible();
      await filter.fill("MAX");
      await expect(peopleList(settings).getByRole("listitem")).toHaveCount(1);
      await filter.fill("zzz");
      await expect(settings.getByText("No one matches “zzz”.")).toBeVisible();
      await filter.fill("kim");
      await chooseUserAction(page, settings, "Kim Park", "Disable");
      await expect(personRow(settings, "kim")).toContainText("Disabled");
      await filter.fill("");
      await expect(peopleList(settings).getByRole("listitem")).toHaveCount(7);
      expect(app.errors).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
