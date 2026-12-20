import { chromium, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { setUpServerAdmin, type Member } from "./members";
import { joinOnPhone, openPhone, type Phone } from "./mobile-members";
import { startMobileBundleServer, type MobileBundleServer } from "./mobile-server";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const leaseMs = 7 * 24 * 60 * 60 * 1000;
const shortDate = (timestamp: number) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(timestamp));

const ada: Member = { username: "ada", displayName: "Ada Lovelace", password: "ada-password-123" };
const sam: Member = { username: "sam", displayName: "Sam Rivera", password: "sam-password-123" };
const bea: Member = { username: "bea", displayName: "Bea Okafor", password: "bea-password-123" };

async function expectNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    if (document.documentElement.scrollWidth > window.innerWidth) return true;
    for (const el of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="dialog"] .body')) {
      if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth) return true;
    }
    return false;
  });
  expect(overflow).toBe(false);
}

async function withPhones(body: (browser: Browser, bundle: MobileBundleServer) => Promise<void>): Promise<void> {
  const bundle = await startMobileBundleServer();
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    await body(browser, bundle);
  } finally {
    await browser?.close();
    await bundle.stop();
  }
}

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
  await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
}

async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Accounts" });
  await expect(settings).toBeVisible();
  return settings;
}

async function openManageServer(page: Page): Promise<Locator> {
  const settings = await openSettings(page);
  await settings.getByRole("button", { name: "Manage server" }).click();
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
  const sheet = page.getByRole("dialog", { name: displayName });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("menuitem", { name: action, exact: true }).click();
}

async function createInvite(settings: Locator): Promise<string> {
  const invites = settings.getByRole("list", { name: "Open invites" }).getByRole("listitem");
  const before = await invites.count();
  await settings.getByRole("button", { name: "Create invite" }).click();
  await expect(invites).toHaveCount(before + 1);
  return (await invites.last().locator("code").textContent()) ?? "";
}

async function logIn(page: Page, server: RunningServer, member: Member, serverName: string, refusal?: string) {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByRole("button", { name: `Log in to ${serverName}` }).click();
  await page.getByLabel("Username").fill(member.username);
  await page.getByLabel("Password").fill(member.password);
  await page.getByRole("button", { name: "Log in" }).click();
  if (refusal === undefined) {
    await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
    return;
  }
  await expect(page.getByText(refusal)).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
}

async function logOut(page: Page, username: string): Promise<void> {
  const settings = await openSettings(page);
  await settings.getByRole("button", { name: new RegExp(`@${username}\\b`) }).click();
  await settings.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("heading", { name: "Connect your server" })).toBeVisible();
}

test.describe("Mobile server admin", () => {
  test.describe.configure({ timeout: 240_000 });

  test("renames the Server, manages Invites, and changes, disables, deletes, and restores Users", async ({
    startServer,
  }) => {
    const server = await startServer();
    await withPhones(async (browser, bundle) => {
      const phones: Phone[] = [];
      const admin = await openPhone(browser, bundle.origin);
      phones.push(admin);
      try {
        await setUpAsAda(admin.page, server, "Workshop");

        let settings = await openSettings(admin.page);
        await expectNoOverflow(admin.page);
        await settings.getByRole("button", { name: /@ada\b/ }).click();
        await expect(settings.getByRole("heading", { name: "Ada Lovelace" })).toBeVisible();
        await expect(settings.getByText("Connected to Workshop")).toBeVisible();
        await expectNoOverflow(admin.page);

        await settings.getByRole("button", { name: "Manage server" }).click();
        await expect(settings.getByRole("heading", { name: "Manage Workshop" })).toBeVisible();
        await expectNoOverflow(admin.page);

        const nameField = settings.getByLabel("Server name");
        const renameButton = settings.getByRole("button", { name: "Rename" });
        await expect(nameField).toHaveValue("Workshop");
        await expect(renameButton).toBeDisabled();
        await nameField.fill("   ");
        await expect(renameButton).toBeDisabled();
        await nameField.fill("  Atelier  ");
        await renameButton.click();
        await expect(settings.getByRole("heading", { name: "Manage Atelier" })).toBeVisible();
        await expect(nameField).toHaveValue("Atelier");
        await expect(renameButton).toBeDisabled();

        await expect(personRow(settings, "ada")).toContainText("@ada · You");
        await expect(personRow(settings, "ada")).toContainText("Admin");
        await expect(settings.getByRole("button", { name: "More for Ada Lovelace" })).toHaveCount(0);

        const kept = await createInvite(settings);
        expect(kept).toContain(`${server.origin}/invite/`);
        const revoked = await createInvite(settings);
        const keptRow = settings.getByRole("listitem").filter({ hasText: kept });
        await expect(keptRow).toContainText(`Expires ${shortDate(Date.now() + leaseMs)} · Created by Ada Lovelace`);
        await expectNoOverflow(admin.page);
        await settings
          .getByRole("listitem")
          .filter({ hasText: revoked })
          .getByRole("button", { name: "Revoke" })
          .click();
        await expect(settings.getByText(revoked)).toHaveCount(0);
        await expect(keptRow).toBeVisible();

        await settings.getByRole("button", { name: "Back to Accounts" }).click();
        await expect(settings.getByRole("group", { name: "Atelier" })).toBeVisible();
        await settings.getByRole("button", { name: "Close" }).click();
        await expect(settings).toBeHidden();
        await expect(admin.page.getByText("Atelier")).toBeVisible();

        await admin.page.reload();
        await expect(admin.page.getByRole("heading", { name: "Spaces" })).toBeVisible();
        settings = await openManageServer(admin.page);
        await expect(settings.getByLabel("Server name")).toHaveValue("Atelier");
        await expect(settings.getByText(kept)).toBeVisible();

        const newcomer = await openPhone(browser, bundle.origin);
        phones.push(newcomer);
        await newcomer.page.getByLabel("Server address or invite link").fill(revoked);
        await newcomer.page.getByRole("button", { name: "Join via Invite" }).click();
        await expect(newcomer.page.getByRole("alert")).toContainText("This invite no longer works.");
        await newcomer.page.getByRole("button", { name: "Paste another link" }).click();
        await joinOnPhone(newcomer.page, kept, sam);

        let samSettings = await openSettings(newcomer.page);
        await expect(samSettings.getByRole("button", { name: "Manage server" })).toHaveCount(0);
        await expect(samSettings.getByText("Admin", { exact: true })).toHaveCount(0);
        await samSettings.getByRole("button", { name: /@sam\b/ }).click();
        await expect(samSettings.getByRole("heading", { name: "Sam Rivera" })).toBeVisible();
        await expect(samSettings.getByRole("button", { name: "Manage server" })).toHaveCount(0);
        await samSettings.getByRole("button", { name: "Close" }).click();

        await settings.getByRole("button", { name: "Close" }).click();
        settings = await openManageServer(admin.page);
        await expect(settings.getByText(kept)).toHaveCount(0);
        await expect(personRow(settings, "sam")).toBeVisible();
        await expect(settings.getByRole("heading", { name: "People (2)" })).toBeVisible();

        await chooseUserAction(admin.page, settings, "Sam Rivera", "Make admin");
        await expect(personRow(settings, "sam")).toContainText("Admin");
        await expect(settings.getByRole("button", { name: "More for Sam Rivera" })).toBeFocused();

        await settings.getByRole("button", { name: "More for Sam Rivera" }).click();
        const samSheet = admin.page.getByRole("dialog", { name: "Sam Rivera" });
        await expect(samSheet.getByRole("menuitem", { name: "Remove admin" })).toBeVisible();
        await admin.page.keyboard.press("Escape");
        await expect(samSheet).toBeHidden();
        await expect(settings).toBeVisible();
        await expect(settings.getByRole("button", { name: "More for Sam Rivera" })).toBeFocused();

        await settings.getByRole("button", { name: "More for Sam Rivera" }).click();
        await expect(samSheet).toBeVisible();
        const adminViewport = admin.page.viewportSize() ?? { width: 390, height: 844 };
        await admin.page.mouse.click(adminViewport.width / 2, 40);
        await expect(samSheet).toBeHidden();
        await expect(settings.getByRole("button", { name: "More for Sam Rivera" })).toBeFocused();

        await chooseUserAction(admin.page, settings, "Sam Rivera", "Remove admin");
        await expect(personRow(settings, "sam")).not.toContainText("Admin");

        await chooseUserAction(admin.page, settings, "Sam Rivera", "Disable");
        await expect(personRow(settings, "sam")).toContainText("Disabled");
        await expect(newcomer.page.getByText("Your account is disabled on Atelier.")).toBeVisible({ timeout: 20_000 });
        await logOut(newcomer.page, "sam");
        await logIn(newcomer.page, server, sam, "Atelier", "@sam is disabled on Atelier. Ask an admin.");

        await chooseUserAction(admin.page, settings, "Sam Rivera", "Enable");
        await expect(personRow(settings, "sam")).not.toContainText("Disabled");
        await logIn(newcomer.page, server, sam, "Atelier");

        await chooseUserAction(admin.page, settings, "Sam Rivera", "Delete");
        let confirm = admin.page.getByRole("dialog", { name: "Delete Sam Rivera?" });
        await expect(confirm).toContainText(`You can undo this until ${shortDate(Date.now() + leaseMs)}.`);
        await expect(confirm).toContainText("Shared spaces they don't own stay with the people in them");
        await expectNoOverflow(admin.page);
        await confirm.getByRole("button", { name: "Cancel" }).click();
        await expect(confirm).toBeHidden();
        await expect(personRow(settings, "sam")).toBeVisible();

        await chooseUserAction(admin.page, settings, "Sam Rivera", "Delete");
        confirm = admin.page.getByRole("dialog", { name: "Delete Sam Rivera?" });
        await admin.page.keyboard.press("Escape");
        await expect(confirm).toBeHidden();
        await expect(settings).toBeVisible();

        // Keep Sam's account pane open while Ada deletes Sam, verifying the 7-day undo notice appears live.
        samSettings = await openSettings(newcomer.page);
        await samSettings.getByRole("button", { name: /@sam\b/ }).click();
        await expect(samSettings.getByText("Connected to Atelier")).toBeVisible();

        await chooseUserAction(admin.page, settings, "Sam Rivera", "Delete");
        await confirm.getByRole("button", { name: "Delete" }).click();
        await expect(confirm).toBeHidden();
        await expect(personRow(settings, "sam")).toHaveCount(0);
        const deletedList = settings.getByRole("list", { name: "Recently deleted" });
        await expect(deletedList).toContainText(`@sam · Until ${shortDate(Date.now() + leaseMs)}`);

        await expect(samSettings.getByText(/An admin deleted this account\. They can undo it until/)).toBeVisible({
          timeout: 20_000,
        });
        await samSettings.getByRole("button", { name: "Close" }).click();
        await expect(newcomer.page.getByText("Your account was removed from Atelier.")).toBeVisible({
          timeout: 20_000,
        });
        await expect(newcomer.page.getByRole("button", { name: /^Personal/ })).toContainText("Read-only");
        await newcomer.page.getByRole("button", { name: "Account settings" }).click();
        samSettings = newcomer.page.getByRole("dialog", { name: "Accounts" });
        await expect(samSettings.getByText(/An admin deleted this account\. They can undo it until/)).toBeVisible();

        // A7: while deleted, fresh logins on another Device are refused as unknown.
        const loginProbe = await openPhone(browser, bundle.origin);
        phones.push(loginProbe);
        await logIn(loginProbe.page, server, sam, "Atelier", "There's no @sam on Atelier.");

        // A10, A11: Undo restores Sam on their original Device without logging out and reopens their held Space.
        await deletedList.getByRole("button", { name: "Undo deleting Sam Rivera" }).click();
        await expect(personRow(settings, "sam")).toBeVisible();
        await expect(settings.getByRole("heading", { name: "Recently deleted" })).toHaveCount(0);
        await expect(samSettings.getByText("Connected to Atelier")).toBeVisible({ timeout: 20_000 });
        await expect(samSettings.getByText(/An admin deleted this account/)).toHaveCount(0);
        await samSettings.getByRole("button", { name: "Close" }).click();
        await expect(newcomer.page.getByRole("button", { name: /^Personal/ })).not.toContainText("Read-only", {
          timeout: 20_000,
        });

        // Intentional 401/403/404 login probes in WebView log network errors; allow only those expected refusal logs.
        expect(admin.errors).toEqual([]);
        expect(newcomer.errors.filter((error) => !/status of (401|403|404)\b/.test(error))).toEqual([]);
        expect(loginProbe.errors.filter((error) => !/status of (401|403|404)\b/.test(error))).toEqual([]);
      } finally {
        await Promise.all(phones.map((phone) => phone.context.close()));
      }
    });
  });

  test("never lets an Admin change themselves, and takes ManageServer from an Admin another demoted", async ({
    startServer,
  }) => {
    const server = await startServer();
    await withPhones(async (browser, bundle) => {
      const adaPhone = await openPhone(browser, bundle.origin);
      const beaPhone = await openPhone(browser, bundle.origin);
      try {
        await setUpAsAda(adaPhone.page, server, "Workshop");
        const adaSettings = await openManageServer(adaPhone.page);
        await joinOnPhone(beaPhone.page, await createInvite(adaSettings), bea);
        await adaSettings.getByRole("button", { name: "Close" }).click();

        const reopened = await openManageServer(adaPhone.page);
        await chooseUserAction(adaPhone.page, reopened, "Bea Okafor", "Make admin");
        await expect(personRow(reopened, "bea")).toContainText("Admin");

        const beaSettings = await openManageServer(beaPhone.page);
        await expect(personRow(beaSettings, "bea")).toContainText("@bea · You");
        await expect(beaSettings.getByRole("button", { name: "More for Bea Okafor" })).toHaveCount(0);

        await chooseUserAction(beaPhone.page, beaSettings, "Ada Lovelace", "Remove admin");
        await expect(personRow(beaSettings, "ada")).not.toContainText("Admin");
        await expect(peopleList(beaSettings).getByText("Admin", { exact: true })).toHaveCount(1);
        await expect(beaSettings.getByRole("button", { name: "More for Bea Okafor" })).toHaveCount(0);
        await beaSettings.getByRole("button", { name: "More for Ada Lovelace" }).click();
        await expect(beaPhone.page.getByRole("dialog", { name: "Ada Lovelace" }).getByRole("menuitem")).toHaveText([
          "Make admin",
          "Disable",
          "Delete",
        ]);
        await beaPhone.page
          .getByRole("dialog", { name: "Ada Lovelace" })
          .getByRole("button", { name: "Cancel" })
          .click();

        // Ada's open Mobile Settings drops Manage server automatically without clicking anything.
        await expect(reopened.getByText("You're no longer an admin on Workshop.")).toBeVisible({ timeout: 15_000 });
        await expect(reopened.getByRole("button", { name: "Manage server" })).toHaveCount(0);
        await expect(reopened.getByRole("heading", { name: "Ada Lovelace" })).toBeVisible();
        await reopened.getByRole("button", { name: "Back to Accounts" }).click();
        await expect(reopened.getByRole("button", { name: "Manage server" })).toHaveCount(0);

        expect(adaPhone.errors).toEqual([]);
        expect(beaPhone.errors).toEqual([]);
      } finally {
        await Promise.all([adaPhone.context.close(), beaPhone.context.close()]);
      }
    });
  });

  test("filters a long People list on Mobile and resets cleanly below threshold", async ({ startServer }) => {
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
    await withPhones(async (browser, bundle) => {
      const phone = await openPhone(browser, bundle.origin);
      try {
        const { page } = phone;
        await joinOnPhone(page, await root.invite(), ada);
        await root.act("ada", "make-admin");
        const settings = await openManageServer(page);
        await expect(settings.getByRole("heading", { name: "People (7)" })).toBeVisible();
        await expectNoOverflow(page);

        const filter = settings.getByRole("searchbox", { name: "Filter people" });
        await filter.fill("okafor");
        await expect(peopleList(settings).getByRole("listitem")).toHaveCount(1);
        await expect(personRow(settings, "lin")).toBeVisible();
        await filter.fill("zzz");
        await expect(settings.getByText("No one matches “zzz”.")).toBeVisible();
        await filter.press("Escape");
        await expect(filter).toHaveValue("");
        await expect(settings).toBeVisible();

        await filter.fill("kim");
        await chooseUserAction(page, settings, "Kim Park", "Delete");
        await page.getByRole("dialog", { name: "Delete Kim Park?" }).getByRole("button", { name: "Delete" }).click();
        await expect(settings.getByRole("heading", { name: "People (6)" })).toBeVisible();
        await expect(filter).toHaveCount(0);
        await expect(peopleList(settings).getByRole("listitem")).toHaveCount(6);
        await expectNoOverflow(page);

        await settings.getByRole("button", { name: "Undo deleting Kim Park" }).click();
        await expect(settings.getByRole("heading", { name: "People (7)" })).toBeVisible();
        await expect(filter).toHaveValue("");
        await expect(peopleList(settings).getByRole("listitem")).toHaveCount(7);

        // Clipboard failure stays visible while scrolled down to Invites and clears on retry.
        await createInvite(settings);
        const copyButton = settings.getByRole("button", { name: "Copy link" });
        await copyButton.scrollIntoViewIfNeeded();
        await page.evaluate(() => {
          let fail = true;
          Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: {
              writeText: async () => {
                if (fail) {
                  fail = false;
                  throw new Error("denied");
                }
              },
            },
          });
        });
        await copyButton.click();
        const alert = settings.getByRole("alert");
        await expect(alert).toContainText("Couldn't copy the link.");
        const alertBox = await alert.boundingBox();
        const viewport = page.viewportSize() ?? { width: 390, height: 844 };
        expect(alertBox).not.toBeNull();
        expect((alertBox?.y ?? -1) >= 0 && (alertBox?.y ?? 999) + (alertBox?.height ?? 999) <= viewport.height).toBe(
          true,
        );
        await copyButton.click();
        await expect(settings.getByRole("button", { name: "Copied" })).toBeVisible();
        await expect(alert).toHaveCount(0);

        expect(phone.errors).toEqual([]);
      } finally {
        await phone.context.close();
      }
    });
  });

  test("keeps acting admin, live action sheets, and long-name layouts consistent on Mobile", async ({
    startServer,
  }) => {
    const longServer = "Server".concat("X".repeat(79));
    const longName = "Display".concat("Y".repeat(78));
    const server = await startServer();
    const root = await setUpServerAdmin(server, longServer);
    await root.join("sam", longName);

    await withPhones(async (browser, bundle) => {
      const phone = await openPhone(browser, bundle.origin);
      try {
        const { page } = phone;
        await joinOnPhone(page, await root.invite(), ada);
        await root.act("ada", "make-admin");
        let settings = await openSettings(page);
        await settings.getByRole("button", { name: "Add a server" }).click();
        await joinOnPhone(page, await root.invite(), bea);
        await root.act("bea", "make-admin");

        // Opening Manage server from Bea's Account detail executes as Bea, not Ada.
        settings = await openSettings(page);
        await settings.getByRole("button", { name: /@bea\b/ }).click();
        await expect(settings.getByRole("heading", { name: "Bea Okafor" })).toBeVisible();
        await expect(settings.evaluate((el) => el.scrollWidth <= el.clientWidth)).resolves.toBe(true);
        await settings.getByRole("button", { name: "Manage server" }).click();
        await expect(settings.getByText(/as @bea\b/)).toBeVisible();
        const invite = await createInvite(settings);
        await expect(settings.getByRole("listitem").filter({ hasText: invite })).toContainText("Created by Bea Okafor");

        // Long unbreakable names keep Delete confirmation buttons inside the 390px viewport above workspace banners.
        await chooseUserAction(page, settings, longName, "Delete");
        const confirm = page.getByRole("dialog", { name: `Delete ${longName}?` });
        await expect(confirm).toBeVisible();
        await expectNoOverflow(page);
        const confirmBox = await confirm.boundingBox();
        const deleteBox = await confirm.getByRole("button", { name: "Delete" }).boundingBox();
        const viewport = page.viewportSize() ?? { width: 390, height: 844 };
        expect(confirmBox).not.toBeNull();
        expect(deleteBox).not.toBeNull();
        expect(
          (confirmBox?.x ?? -1) >= 0 && (confirmBox?.x ?? 999) + (confirmBox?.width ?? 999) <= viewport.width,
        ).toBe(true);
        expect(
          (confirmBox?.y ?? -1) >= 0 && (confirmBox?.y ?? 999) + (confirmBox?.height ?? 999) <= viewport.height,
        ).toBe(true);
        expect((deleteBox?.x ?? -1) >= 0 && (deleteBox?.x ?? 999) + (deleteBox?.width ?? 999) <= viewport.width).toBe(
          true,
        );
        expect((deleteBox?.y ?? -1) >= 0 && (deleteBox?.y ?? 999) + (deleteBox?.height ?? 999) <= viewport.height).toBe(
          true,
        );
        await expect(page.locator(".workspace-shell")).toHaveAttribute("inert", "");
        const deleteTargetInside = await page.evaluate(
          ({ x, y }) => {
            const hit = document.elementFromPoint(x, y);
            return hit?.closest('[role="dialog"]')?.getAttribute("aria-label")?.startsWith("Delete ") ?? false;
          },
          {
            x: (deleteBox?.x ?? 0) + (deleteBox?.width ?? 0) / 2,
            y: (deleteBox?.y ?? 0) + (deleteBox?.height ?? 0) / 2,
          },
        );
        expect(deleteTargetInside).toBe(true);
        await confirm.getByRole("button", { name: "Cancel" }).click();

        // A live refresh replacing a focused action moves focus to Cancel so Enter cannot run the opposite action.
        await settings.getByRole("button", { name: `More for ${longName}` }).click();
        const sheet = page.getByRole("dialog", { name: longName });
        await expect(sheet.getByRole("menuitem", { name: "Make admin" })).toBeFocused();
        await root.act("sam", "make-admin");
        await expect(sheet.getByRole("menuitem", { name: "Remove admin" })).toBeVisible({ timeout: 15_000 });
        await expect(sheet.getByRole("button", { name: "Cancel" })).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(sheet).toBeHidden();
        await expect(personRow(settings, "sam")).toContainText("Admin");

        // Deleting the target closes the open ActionSheet and keeps focus inside Settings.
        await settings.getByRole("button", { name: `More for ${longName}` }).click();
        await expect(sheet.getByRole("menuitem", { name: "Remove admin" })).toBeVisible();
        await root.act("sam", "delete");
        await expect(sheet).toBeHidden({ timeout: 15_000 });
        await expect.poll(() => settings.evaluate((el) => el.contains(document.activeElement))).toBe(true);

        // A transient poll failure after load shows a stale-refresh alert with Try again, then clears on retry.
        let failPeople = true;
        await page.route(`${server.origin}/people`, async (route) => {
          if (failPeople) await route.abort("failed");
          else await route.continue();
        });
        await expect(settings.getByText(/Couldn't reach/)).toBeVisible({ timeout: 15_000 });
        await expect(settings.getByRole("button", { name: "Try again" })).toBeVisible();
        failPeople = false;
        await settings.getByRole("button", { name: "Try again" }).click();
        await expect(settings.getByText(/Couldn't reach/)).toHaveCount(0);
        await page.unroute(`${server.origin}/people`);

        // A delayed pre-demotion write response from Bea cannot repopulate Bea's admin cache or overwrite Ada's pane.
        let releaseRename: (() => void) | undefined;
        let renameIntercepted: (() => void) | undefined;
        let renameDelivered: (() => void) | undefined;
        const renameHeld = new Promise<void>((resolve) => {
          renameIntercepted = resolve;
        });
        const renameDone = new Promise<void>((resolve) => {
          renameDelivered = resolve;
        });
        await page.route(`${server.origin}/server/name`, async (route) => {
          const response = await route.fetch();
          const body = await response.body();
          renameIntercepted?.();
          await new Promise<void>((resolve) => {
            releaseRename = resolve;
          });
          await route.fulfill({ response, body });
          renameDelivered?.();
        });
        const renamedServer = "Renamed".concat("Z".repeat(20));
        await settings.getByLabel("Server name").fill(renamedServer);
        await settings.getByRole("button", { name: "Rename" }).click();
        await renameHeld;
        await root.act("bea", "remove-admin");
        await expect(settings.getByText(/as @ada\b/)).toBeVisible({ timeout: 15_000 });
        // Hold GET /people so no poll can mask a buggy cache write from Bea's delayed pre-demotion response.
        let holdPeople = true;
        let replacementRefreshHits = 0;
        const releaseHeldPeople: (() => void)[] = [];
        await page.route(`${server.origin}/people`, async (route) => {
          replacementRefreshHits++;
          if (holdPeople) {
            await new Promise<void>((resolve) => {
              releaseHeldPeople.push(resolve);
            });
          }
          await route.continue();
        });
        releaseRename?.();
        await renameDone;
        await expect.poll(() => replacementRefreshHits, { timeout: 5_000 }).toBeGreaterThan(0);
        await expect(settings.getByText(/as @ada\b/)).toBeVisible();

        // Confirm Bea stayed demoted while /people is still held (delayed response did not repopulate Bea's cache).
        await settings.getByRole("button", { name: "Back to Accounts" }).click();
        await settings.getByRole("button", { name: /@bea\b/ }).click();
        await expect(settings.getByRole("button", { name: "Manage server" })).toHaveCount(0);
        await expect(settings.getByText("Admin", { exact: true })).toHaveCount(0);

        holdPeople = false;
        for (const release of releaseHeldPeople) release();
        await page.unroute(`${server.origin}/server/name`);
        await page.unroute(`${server.origin}/people`);

        // A delayed write from an Admin who stays eligible (Ada) also cannot restore a sibling's (Bea's) Admin state.
        await root.act("bea", "make-admin");
        await settings.getByRole("button", { name: "Back to Accounts" }).click();
        await settings.getByRole("button", { name: /@ada\b/ }).click();
        await settings.getByRole("button", { name: "Manage server" }).click();
        await expect(settings.getByText(/as @ada\b/)).toBeVisible();
        await expect(personRow(settings, "bea")).toContainText("Admin", { timeout: 15_000 });
        let releaseAdaRename: (() => void) | undefined;
        let adaRenameIntercepted: (() => void) | undefined;
        let adaRenameDelivered: (() => void) | undefined;
        const adaRenameHeld = new Promise<void>((resolve) => {
          adaRenameIntercepted = resolve;
        });
        const adaRenameDone = new Promise<void>((resolve) => {
          adaRenameDelivered = resolve;
        });
        await page.route(`${server.origin}/server/name`, async (route) => {
          const response = await route.fetch();
          const body = await response.body();
          adaRenameIntercepted?.();
          await new Promise<void>((resolve) => {
            releaseAdaRename = resolve;
          });
          await route.fulfill({ response, body });
          adaRenameDelivered?.();
        });
        await settings.getByLabel("Server name").fill("SiblingSafe".concat("Q".repeat(12)));
        await settings.getByRole("button", { name: "Rename" }).click();
        await adaRenameHeld;
        await root.act("bea", "remove-admin");
        await expect(personRow(settings, "bea")).not.toContainText("Admin", { timeout: 15_000 });
        let holdAfterSiblingDemote = true;
        let adaRefreshHits = 0;
        const releaseAdaPeople: (() => void)[] = [];
        await page.route(`${server.origin}/people`, async (route) => {
          adaRefreshHits++;
          if (holdAfterSiblingDemote) {
            await new Promise<void>((resolve) => {
              releaseAdaPeople.push(resolve);
            });
          }
          await route.continue();
        });
        releaseAdaRename?.();
        await adaRenameDone;
        await expect.poll(() => adaRefreshHits, { timeout: 5_000 }).toBeGreaterThan(0);
        await settings.getByRole("button", { name: "Back to Accounts" }).click();
        await settings.getByRole("button", { name: /@bea\b/ }).click();
        await expect(settings.getByRole("button", { name: "Manage server" })).toHaveCount(0);
        await expect(settings.getByText("Admin", { exact: true })).toHaveCount(0);
        holdAfterSiblingDemote = false;
        for (const release of releaseAdaPeople) release();
        await page.unroute(`${server.origin}/server/name`);
        await page.unroute(`${server.origin}/people`);

        // An authoritative refusal from /people evicts cached privileged data and stays evicted across network errors.
        await settings.getByRole("button", { name: "Back to Accounts" }).click();
        await settings.getByRole("button", { name: "Manage server" }).click();
        await expect(settings.getByRole("heading", { name: "Invites" })).toBeVisible();
        await createInvite(settings);
        await expect(settings.getByRole("list", { name: "Open invites" })).toBeVisible();
        let refusalHits = 0;
        let failAfterRefusal = false;
        let networkFailuresAfterRefusal = 0;
        await page.route(`${server.origin}/people`, async (route) => {
          if (route.request().method() !== "GET") {
            await route.continue();
            return;
          }
          if (failAfterRefusal) {
            networkFailuresAfterRefusal++;
            await route.abort("failed");
            return;
          }
          refusalHits++;
          await route.fulfill({
            status: 403,
            contentType: "application/json",
            headers: {
              "access-control-allow-origin": "*",
              "access-control-expose-headers": "Jukpo-Protocol",
              "Jukpo-Protocol": "1",
            },
            body: JSON.stringify({ error: "disabled", message: "disabled" }),
          });
        });
        await expect.poll(() => refusalHits, { timeout: 15_000 }).toBeGreaterThan(0);
        await expect(settings.getByText(/You're no longer an admin on/)).toBeVisible({ timeout: 15_000 });
        await expect(settings.getByRole("heading", { name: "Invites" })).toHaveCount(0);
        await expect(settings.getByRole("list", { name: "Open invites" })).toHaveCount(0);
        await expect(settings.getByRole("button", { name: "Manage server" })).toHaveCount(0);

        // A transient network failure after an authoritative refusal must not bring Manage server back.
        failAfterRefusal = true;
        await settings.getByRole("button", { name: "Back to Accounts" }).click();
        await settings.getByRole("button", { name: /@ada\b/ }).click();
        await expect.poll(() => networkFailuresAfterRefusal, { timeout: 10_000 }).toBeGreaterThan(0);
        await expect(settings.getByRole("button", { name: "Manage server" })).toHaveCount(0);
        await page.unroute(`${server.origin}/people`);

        expect(phone.errors.filter((error) => !/(ERR_FAILED|status of 403\b)/.test(error))).toEqual([]);
      } finally {
        await phone.context.close();
      }
    });
  });
});
