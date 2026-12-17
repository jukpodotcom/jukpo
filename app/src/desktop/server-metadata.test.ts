import { describe, expect, it } from "vitest";
import type { SecretStore } from "../client/ports";
import { createServerMetadata } from "../client/server-metadata";
import { createSessionVault, type StoredSession } from "../client/sessions";
import { openStore } from "../client/store";
import { createDesktopSqlDriver } from "./sql-driver";

const origin = "https://notes.example.com";

function storedSession(userId: string, username: string, role: "admin" | "user" = "admin"): StoredSession {
  return {
    origin,
    serverName: "Workshop",
    username,
    displayName: username,
    role,
    token: `tok-${userId}`,
    userId,
    keys: "AAAA",
    salt: "BBBB",
    wrappedKeys: "CCCC",
  };
}

describe("createServerMetadata", () => {
  it("never moves watermarks backward when persistence pauses across an applyWrite", async () => {
    let raw: string | undefined;
    let pauseNextWrite = false;
    let releaseWrite: (() => void) | undefined;
    let markPaused: (() => void) | undefined;
    const writePaused = new Promise<void>((resolve) => {
      markPaused = resolve;
    });
    const secrets: SecretStore = {
      read: async () => raw,
      write: async (next) => {
        if (pauseNextWrite) {
          pauseNextWrite = false;
          markPaused?.();
          await new Promise<void>((resolve) => {
            releaseWrite = resolve;
          });
        }
        raw = next;
      },
    };
    const vault = createSessionVault(secrets);
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      await vault.keep(storedSession("user-ada", "ada"));
      const account = await store.accounts.upsert({
        id: "acc-ada",
        serverOrigin: origin,
        serverName: "Workshop",
        userId: "user-ada",
        username: "ada",
        displayName: "ada",
        role: "admin",
      });
      const metadata = createServerMetadata({ vault, store });

      const earlyRead = metadata.beginRead(origin);
      const delayedPreRenameRead = metadata.beginRead(origin);

      pauseNextWrite = true;
      const earlyDone = metadata.applyRead(earlyRead, { serverName: "Old Name" });
      await writePaused;

      const renameDone = metadata.applyWrite(origin, {
        serverName: "Atelier",
        users: [{ id: "user-ada", username: "ada", displayName: "Ada", role: "admin" }],
      });
      releaseWrite?.();
      await Promise.all([earlyDone, renameDone]);

      await metadata.applyRead(delayedPreRenameRead, {
        serverName: "Workshop",
        users: [{ id: "user-ada", username: "ada", displayName: "Stale", role: "user" }],
      });

      expect((await vault.list())[0]).toMatchObject({ serverName: "Atelier", displayName: "Ada", role: "admin" });
      expect(await store.accounts.get(account.id)).toMatchObject({
        serverName: "Atelier",
        displayName: "Ada",
        role: "admin",
      });
    } finally {
      await store.close();
    }
  });

  it("tracks watermarks per User ID so partial non-Admin snapshots do not drop omitted Users", async () => {
    let raw: string | undefined;
    const vault = createSessionVault({
      read: async () => raw,
      write: async (next) => {
        raw = next;
      },
    });
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      await vault.keep(storedSession("user-ada", "ada", "admin"));
      await vault.keep(storedSession("user-sam", "sam", "admin"));
      const samAcc = await store.accounts.upsert({
        id: "acc-sam",
        serverOrigin: origin,
        serverName: "Workshop",
        userId: "user-sam",
        username: "sam",
        displayName: "sam",
        role: "admin",
      });
      const metadata = createServerMetadata({ vault, store });

      const adminTicket = metadata.beginRead(origin);
      const nonAdminTicket = metadata.beginRead(origin);

      await metadata.applyRead(nonAdminTicket, {
        serverName: "Atelier",
        users: [{ id: "user-ada", username: "ada", displayName: "Ada L.", role: "user" }],
      });
      await metadata.applyRead(adminTicket, {
        serverName: "Workshop",
        users: [
          { id: "user-ada", username: "ada", displayName: "Stale Ada", role: "admin" },
          { id: "user-sam", username: "sam", displayName: "Sam R.", role: "user" },
        ],
      });

      const listed = await vault.list();
      expect(listed.find((a) => a.username === "ada")).toMatchObject({
        serverName: "Atelier",
        displayName: "Ada L.",
        role: "user",
      });
      expect(listed.find((a) => a.username === "sam")).toMatchObject({
        serverName: "Atelier",
        displayName: "Sam R.",
        role: "user",
      });
      expect(await store.accounts.get(samAcc.id)).toMatchObject({
        serverName: "Atelier",
        displayName: "Sam R.",
        role: "user",
      });
    } finally {
      await store.close();
    }
  });

  it("matches Accounts by User ID so a reclaimed username (A14) cannot overwrite an older identity", async () => {
    let raw: string | undefined;
    const vault = createSessionVault({
      read: async () => raw,
      write: async (next) => {
        raw = next;
      },
    });
    const store = await openStore(createDesktopSqlDriver(":memory:"));
    try {
      await vault.keep(storedSession("user-sam-old", "sam", "user"));
      const oldAcc = await store.accounts.upsert({
        id: "acc-sam-old",
        serverOrigin: origin,
        serverName: "Workshop",
        userId: "user-sam-old",
        username: "sam",
        displayName: "Old Sam",
        role: "user",
      });
      const metadata = createServerMetadata({ vault, store });

      await metadata.applyWrite(origin, {
        serverName: "Workshop",
        users: [{ id: "user-sam-new", username: "sam", displayName: "New Sam", role: "admin" }],
      });

      expect((await vault.list())[0]).toMatchObject({ displayName: "sam", role: "user" });
      expect(await store.accounts.get(oldAcc.id)).toMatchObject({ displayName: "Old Sam", role: "user" });
    } finally {
      await store.close();
    }
  });
});
