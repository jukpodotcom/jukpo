// The Lease lock (D7): a shared Space locks once no signed-in Account holding it has listed its Spaces for one Lease,
// until a sync or that Account's Password, checked on this Device alone, opens it. Unlocks last until the App quits.
import type { Store } from "./store";

export const LEASE_MS = 7 * 24 * 60 * 60 * 1000;

export type LeaseGuard = {
  /**
   * Whether `spaceId` is locked by the Lease (D7). When `forAccountId` is given and that Account's hold is `lost`,
   * only that Account's own Lease decides, so a lost Account can export its own refused edits without unlocking
   * another Account's Space.
   */
  isSpaceLocked(spaceId: string, forAccountId?: string): Promise<boolean>;
  /** Opens every Space the Account holds when `password` unlocks its stored keys; needs no Server. */
  unlock(accountId: string, password: string): Promise<boolean>;
  /** Locks the Account's Spaces again, as when it logs out. */
  forget(accountId: string): void;
};

export type LeaseGuardDeps = {
  store: Store;
  isPassword(origin: string, username: string, password: string): Promise<boolean>;
  /** The Accounts signed in on this Device; only they can keep a Space open. */
  activeAccountIds(): ReadonlySet<string>;
  now?: () => number;
};

export function createLeaseGuard({ store, isPassword, activeAccountIds, now = Date.now }: LeaseGuardDeps): LeaseGuard {
  const unlocked = new Set<string>();
  return {
    async isSpaceLocked(spaceId, forAccountId) {
      const { shared, holders } = await store.spaces.listHolders(spaceId);
      if (!shared) return false;
      const active = activeAccountIds();
      const activeHolders = holders.filter((holder) => active.has(holder.accountId));
      if (activeHolders.length === 0) return false;
      const isOpen = (holder: (typeof activeHolders)[number]) =>
        unlocked.has(holder.accountId) || (holder.lastSyncedAt !== null && now() - holder.lastSyncedAt <= LEASE_MS);
      if (forAccountId !== undefined) {
        const self = activeHolders.find((holder) => holder.accountId === forAccountId);
        if (self?.access === "lost") return !isOpen(self);
      }
      const nonLost = activeHolders.filter((holder) => holder.access !== "lost");
      const keeping = nonLost.length > 0 ? nonLost : activeHolders;
      return !keeping.some(isOpen);
    },

    async unlock(accountId, password) {
      const account = await store.accounts.get(accountId);
      if (account === undefined) return false;
      if (!(await isPassword(account.serverOrigin, account.username, password))) return false;
      unlocked.add(accountId);
      return true;
    },

    forget(accountId) {
      unlocked.delete(accountId);
    },
  };
}
