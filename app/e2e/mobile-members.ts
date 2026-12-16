// Phones for multi-user E2E suites: each Member gets their own mobile browser context on the Capacitor bundle, so
// their local stores never mix, plus the touch steps that share a Space between them.
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import type { Member } from "./members";
import { confirmRecoveryKey } from "./recovery";

export type Phone = { page: Page; context: BrowserContext; errors: string[] };

/** Opens the mobile bundle at `origin` on a fresh phone-sized context, collecting page errors. */
export async function openPhone(browser: Browser, origin: string): Promise<Phone> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // A Device that can't reach its Server or pushes a refused offline edit logs the failed fetch; the App handles it.
    if (/net::ERR_(CONNECTION_REFUSED|INTERNET_DISCONNECTED)/.test(message.text())) return;
    if (message.text().includes("status of 403 (Forbidden)")) return;
    errors.push(`console.error: ${message.text()}`);
  });
  await page.goto(origin);
  return { page, context, errors };
}

/** Joins the phone's App to the Server through `invite` as `member`, ending at the Spaces list. */
export async function joinOnPhone(page: Page, invite: string, member: Member): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(invite);
  await page.getByRole("button", { name: "Join via Invite" }).click();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Username").fill(member.username);
  await expect(page.getByText(`@${member.username} is available`)).toBeVisible();
  await page.getByLabel("Display name (optional)").fill(member.displayName);
  await page.getByLabel("Password", { exact: true }).fill(member.password);
  await page.getByLabel("Confirm password").fill(member.password);
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("heading", { name: "Spaces" })).toBeVisible();
}

/** Creates a Space from the Spaces list, writes its Page `title` with `body`, and goes back to the Space. */
export async function createSpaceWithPage(page: Page, space: string, title: string, body: string): Promise<void> {
  await page.getByRole("button", { name: "New space" }).click();
  const sheet = page.getByRole("dialog", { name: "New space" });
  await sheet.getByRole("textbox").fill(space);
  await sheet.getByRole("button", { name: "Create space" }).click();
  await expect(page.getByRole("heading", { level: 1, name: space })).toBeVisible();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await page.getByLabel("Page title").fill(title);
  await page.getByLabel("Page title").press("Enter");
  await page.keyboard.type(body);
  await page.getByRole("button", { name: `Back to ${space}` }).click();
  await expect(page.getByRole("button", { name: title, exact: true })).toBeVisible();
}

/** From inside a Space, opens its options sheet and picks `item`. */
export async function spaceOptionOnPhone(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "Space options" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** As the Owner inside the Space, grants `username` in `role` and waits for the roster to list them. */
export async function shareOnPhone(page: Page, username: string, role: "editor" | "reader"): Promise<void> {
  await spaceOptionOnPhone(page, "Share…");
  const dialog = page.getByRole("dialog", { name: "Share space" });
  await dialog.getByLabel("Person to add").selectOption(username);
  await dialog.getByLabel("Role for new member").selectOption(role);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByRole("list", { name: "Members" }).getByText(`@${username}`)).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
}

/** As the Owner inside the Space, changes a Member's role and waits for it to save. */
export async function setRoleOnPhone(page: Page, displayName: string, role: "editor" | "reader"): Promise<void> {
  await spaceOptionOnPhone(page, "Share…");
  const dialog = page.getByRole("dialog", { name: "Share space" });
  const select = dialog.getByLabel(`Role for ${displayName}`);
  await select.selectOption(role);
  await expect(select).toHaveValue(role);
  await expect(select).toBeEnabled();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
}

/** Opens `space` from the Spaces list, then its Page `title`. */
export async function openPageOnPhone(page: Page, space: string, title: string): Promise<void> {
  const escaped = space.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await page.getByRole("button", { name: new RegExp(`^${escaped}`) }).click();
  await page.getByRole("button", { name: title, exact: true }).click();
  await expect(page.getByLabel("Page title")).toHaveValue(title);
}
