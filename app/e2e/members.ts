// A real Server's Admin driven over HTTP, and the App steps that bring its Users into shared Spaces, for E2E suites
// where several Devices share Spaces and a Server needs Users no App signs in as.
import { randomBytes } from "node:crypto";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  encodeBase64,
  newUserKeys,
  parseCreatedInviteAnswer,
  parseSessionAnswer,
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  type UserChange,
} from "@jukpo/core";
import { expect, type Page } from "@playwright/test";
import type { RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

const leaseAndADayMs = 8 * 24 * 60 * 60 * 1000;

export type ServerAdmin = {
  /** A fresh Invite link for one newcomer. */
  invite(): Promise<string>;
  /** Changes another User, such as deleting them, which holds the Spaces they own for the Lease (D4). */
  act(username: string, change: UserChange): Promise<void>;
  /** Joins a User who never opens an App, so Owners can grant them Spaces. */
  join(username: string, displayName: string): Promise<void>;
};

export type Member = { username: string; displayName: string; password: string };

/** Sets the Server up with an Admin whose keys never reach a Device; it only invites and manages Users. */
export async function setUpServerAdmin(server: RunningServer, serverName = "Studio House"): Promise<ServerAdmin> {
  const setup = await call(server, "/setup", undefined, {
    setupCode: server.setupCode,
    serverName,
    ...(await newUserBody("root", "Root")),
  });
  const session = parseSessionAnswer(await setup.json());
  if (session === undefined) throw new Error("The Server refused to set up its Admin.");
  const { token } = session;
  const invite = async (): Promise<string> => {
    const created = parseCreatedInviteAnswer(await (await call(server, "/invites", token)).json());
    if (created === undefined) throw new Error("The Server refused to create an Invite.");
    return created.token;
  };
  return {
    invite: async () => `${server.origin}/invite/${await invite()}`,
    async act(username, change) {
      const res = await call(server, `/users/${username}/${change}`, token);
      if (!res.ok) throw new Error(`The Server refused to ${change} @${username}: ${res.status}`);
    },
    async join(username, displayName) {
      const body = { token: await invite(), ...(await newUserBody(username, displayName)) };
      const res = await call(server, "/join", undefined, body);
      if (!res.ok) throw new Error(`The Server refused to join @${username}: ${res.status}`);
    },
  };
}

// Real public keys, so Owners can wrap Space keys for the User; the rest only has to look like what an App sends.
async function newUserBody(username: string, displayName: string) {
  const keys = await newUserKeys();
  const random = (length: number) => encodeBase64(randomBytes(length));
  return {
    username,
    displayName,
    salt: random(16),
    proof: random(32),
    wrappedKeys: random(105),
    recoveryProof: random(32),
    recoveryWrappedKeys: random(105),
    encryptionKey: encodeBase64(keys.encryption.publicKey),
    signingKey: encodeBase64(keys.signing.publicKey),
  };
}

async function call(server: RunningServer, path: string, token: string | undefined, body?: unknown) {
  return fetch(`${server.origin}${path}`, {
    method: "POST",
    headers: {
      [PROTOCOL_HEADER]: String(PROTOCOL_VERSION),
      ...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

/** Joins a fresh Desktop App to the Server through `invite` as `member`, ending in their workspace. */
export async function joinWithInvite(page: Page, invite: string, member: Member): Promise<void> {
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
  await expect(page.getByRole("navigation", { name: "Space sidebar" })).toBeVisible();
}

/** Creates a Space from the rail and waits until it is the one shown. */
export async function createSpace(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "New space" }).click();
  const dialog = page.getByRole("dialog", { name: "New space" });
  await dialog.getByRole("textbox").fill(name);
  await dialog.getByRole("button", { name: "Create space" }).click();
  await expect(page.getByRole("button", { name: `Open ${name} overview` })).toBeVisible();
}

/** Opens the shown Space's options from the sidebar and picks `item`. */
export async function spaceOption(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "Space options" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** As the Owner, grants `username` the shown Space in `role` and waits for the roster to list them. */
export async function share(page: Page, username: string, role: "editor" | "reader"): Promise<void> {
  await spaceOption(page, "Share…");
  const dialog = page.getByRole("dialog", { name: "Share space" });
  await dialog.getByLabel("Person to add").selectOption(username);
  await dialog.getByLabel("Role for new member").selectOption(role);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByRole("list", { name: "Members" }).getByText(`@${username}`)).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
}

/** Opens `space` from the rail, then its Page `title`. */
export async function openPage(page: Page, space: string, title: string): Promise<void> {
  await page.getByRole("button", { name: space, exact: true }).click();
  const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
  await sidebar.getByRole("button", { name: title, exact: true }).click();
  await expect(page.getByLabel("Page title")).toHaveValue(title);
}

/** As the Owner, changes a Member's role in the shown Space and waits for it to save. */
export async function setRole(page: Page, displayName: string, role: "editor" | "reader"): Promise<void> {
  await spaceOption(page, "Share…");
  const dialog = page.getByRole("dialog", { name: "Share space" });
  await dialog.getByLabel(`Role for ${displayName}`).selectOption(role);
  await expect(dialog.getByLabel(`Role for ${displayName}`)).toHaveValue(role);
  await expect(dialog.getByLabel(`Role for ${displayName}`)).toBeEnabled();
  await dialog.getByRole("button", { name: "Done" }).click();
}

/** Ages the Account's last sync on a closed App's Device past the Lease, so its shared Spaces lock (D7). */
export function expireLease(userData: string): void {
  const db = new DatabaseSync(path.join(userData, "jukpo.sqlite"));
  try {
    db.prepare("update accounts set last_synced_at = last_synced_at - ?").run(leaseAndADayMs);
  } finally {
    db.close();
  }
}
