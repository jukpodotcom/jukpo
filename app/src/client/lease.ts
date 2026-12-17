// The Lease lock (D7): a shared Space locks once no signed-in Account holding it has listed its Spaces for one Lease,
// until a sync or that Account's Password, checked on this Device alone, opens it. Unlocks last until the App quits.
import { LEASE_MS } from "../bridge";
import type { Store } from "./store";

export { LEASE_MS };

export type LeaseGuard = {
  /**
   * Whether `spaceId` is locked for `accountId` by the Lease (D7). A `lost` hold is judged by that Account's own Lease
   * alone, so a lost Account can export its own refused edits without unlocking another Account's Space.
   */
  isLockedFor(accountId: string, spaceId: string): Promise<boolean>;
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
    async isLockedFor(accountId, spaceId) {
      const { shared, holders } = await store.spaces.listHolders(spaceId);
      if (!shared) return false;
      const active = activeAccountIds();
      const activeHolders = holders.filter((holder) => active.has(holder.accountId));
      if (activeHolders.length === 0) return false;
      const isOpen = (holder: (typeof activeHolders)[number]) =>
        unlocked.has(holder.accountId) || (holder.lastSyncedAt !== null && now() - holder.lastSyncedAt <= LEASE_MS);
      const self = activeHolders.find((holder) => holder.accountId === accountId);
      if (self?.access === "lost") return !isOpen(self);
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
