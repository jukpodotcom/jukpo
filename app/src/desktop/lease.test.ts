import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createLeaseGuard, LEASE_MS } from "../client/lease";
import { openStore, type Store } from "../client/store";
import { createDesktopSqlDriver } from "./sql-driver";

const origin = "https://notes.example";
const day = 24 * 60 * 60 * 1000;

async function deviceWith(usernames: string[]) {
  const store = await openStore(createDesktopSqlDriver(":memory:"));
  const accounts = [];
  for (const username of usernames) {
    accounts.push(
      await store.accounts.upsert({
        id: randomUUID(),
        serverOrigin: origin,
        serverName: "The House",
        userId: randomUUID(),
        username,
        displayName: username,
        role: "user",
      }),
    );
  }
  return { store, accounts };
}

/** A Space `owner` holds whose roster also names a User of another Device, so it is shared. */
async function sharedSpace(store: Store, owner: { id: string; userId: string; username: string }) {
  const spaceId = randomUUID();
  await store.spaces.create({ id: spaceId, accountId: owner.id, serverOrigin: origin, name: "Team" });
  await store.members.replace(
    spaceId,
    { id: owner.userId, username: owner.username },
    [{ id: randomUUID(), username: "kim", role: "editor" }],
    1,
  );
  return spaceId;
}

describe("the Lease lock (D7)", () => {
  it("locks a shared Space a Lease after the last sync, never a Personal one, until a sync or Password", async () => {
    const { store, accounts } = await deviceWith(["alex"]);
    const [alex] = accounts;
    if (alex === undefined) throw new Error("Expected an Account");
    let clock = 1_000 * day;
    const passwords: string[] = [];
    const lease = createLeaseGuard({
      store,
      isPassword: async (server, username, password) => {
        passwords.push(`${server} ${username}`);
        return password === "correct horse";
      },
      activeAccountIds: () => new Set([alex.id]),
      now: () => clock,
    });
    try {
      const personal = randomUUID();
      await store.spaces.create({ id: personal, accountId: alex.id, serverOrigin: origin, name: "Personal" });
      const shared = await sharedSpace(store, alex);
      // Never synced: a shared Space opens only once a sync or Password vouches for it.
      expect(await lease.isLockedFor(alex.id, shared)).toBe(true);
      await store.accounts.updateSyncState(alex.id, { lastSyncedAt: clock });
      expect(await lease.isLockedFor(alex.id, shared)).toBe(false);

      clock += LEASE_MS;
      expect(await lease.isLockedFor(alex.id, shared)).toBe(false);
      clock += 1;
      expect(await lease.isLockedFor(alex.id, shared)).toBe(true);
      expect(await lease.isLockedFor(alex.id, personal)).toBe(false);

      expect(await lease.unlock(alex.id, "wrong")).toBe(false);
      expect(await lease.isLockedFor(alex.id, shared)).toBe(true);
      expect(await lease.unlock(alex.id, "correct horse")).toBe(true);
      expect(passwords).toEqual([`${origin} alex`, `${origin} alex`]);
      expect(await lease.isLockedFor(alex.id, shared)).toBe(false);
      expect(await lease.unlock(randomUUID(), "correct horse")).toBe(false);

      // Logging out locks it again, and a sync starts a new Lease.
      lease.forget(alex.id);
      expect(await lease.isLockedFor(alex.id, shared)).toBe(true);
      await store.accounts.updateSyncState(alex.id, { lastSyncedAt: clock });
      expect(await lease.isLockedFor(alex.id, shared)).toBe(false);
      clock += 8 * day;

      // Unlocks live only in memory, so a restart locks the Space again.
      expect(await lease.unlock(alex.id, "correct horse")).toBe(true);
      const restarted = createLeaseGuard({
        store,
        isPassword: async () => true,
        activeAccountIds: () => new Set([alex.id]),
        now: () => clock,
      });
      expect(await restarted.isLockedFor(alex.id, shared)).toBe(true);
    } finally {
      await store.close();
    }
  });

  it("keeps a Space two Accounts share open while either signed-in one is synced or unlocked", async () => {
    const { store, accounts } = await deviceWith(["alex", "sam"]);
    const [alex, sam] = accounts;
    if (alex === undefined || sam === undefined) throw new Error("Expected two Accounts");
    const clock = 1_000 * day;
    const active = new Set([alex.id, sam.id]);
    const lease = createLeaseGuard({
      store,
      isPassword: async () => true,
      activeAccountIds: () => active,
      now: () => clock,
    });
    try {
      const shared = await sharedSpace(store, alex);
      await store.spaces.ensureRemote({ id: shared, accountId: sam.id, serverOrigin: origin });
      await store.accounts.updateSyncState(alex.id, { lastSyncedAt: clock - 10 * day });
      await store.accounts.updateSyncState(sam.id, { lastSyncedAt: clock - day });
      expect(await lease.isLockedFor(alex.id, shared)).toBe(false);

      // A logged-out Account keeps nothing open, however recently it synced.
      active.delete(sam.id);
      expect(await lease.isLockedFor(alex.id, shared)).toBe(true);
      active.add(sam.id);

      // A Space Sam lost does not stay open through Sam, but Sam's own fresh Lease still opens Sam's lost view.
      await store.spaces.setAccess(sam.id, shared, "lost");
      expect(await lease.isLockedFor(alex.id, shared)).toBe(true);
      expect(await lease.isLockedFor(sam.id, shared)).toBe(false);
      await store.accounts.updateSyncState(sam.id, { lastSyncedAt: clock - 10 * day });
      expect(await lease.isLockedFor(sam.id, shared)).toBe(true);
      expect(await lease.unlock(sam.id, "pw")).toBe(true);
      expect(await lease.isLockedFor(sam.id, shared)).toBe(false);
      expect(await lease.isLockedFor(alex.id, shared)).toBe(true);
      lease.forget(sam.id);
      expect(await lease.unlock(alex.id, "pw")).toBe(true);
      expect(await lease.isLockedFor(alex.id, shared)).toBe(false);

      // A lost shared Space held alone still locks once its Account's Lease expires.
      active.delete(alex.id);
      expect(await lease.isLockedFor(sam.id, shared)).toBe(true);
      expect(await lease.unlock(sam.id, "pw")).toBe(true);
      expect(await lease.isLockedFor(sam.id, shared)).toBe(false);

      // A Space no signed-in Account holds has nothing to lock.
      active.clear();
      expect(await lease.isLockedFor(alex.id, shared)).toBe(false);
    } finally {
      await store.close();
    }
  });
});
