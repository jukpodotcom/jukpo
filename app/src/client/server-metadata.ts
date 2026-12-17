// Single owner for ordering and persisting Server metadata (Server name, Display name, role) to the SessionVault and
// SQLite store so concurrent syncs and admin calls never clobber newer state or drift apart.
import type { DirectoryPersonMetadata, SessionVault } from "./sessions";
import type { Store } from "./store";

export type MetadataReadTicket = { readonly origin: string; readonly seq: number };

export type ServerMetadataSnapshot = {
  readonly serverName: string;
  /** Every User read from `GET /people` or an admin answer; omitted when only `GET /spaces` answered (deleted User). */
  readonly users?: readonly DirectoryPersonMetadata[];
};

export type ServerMetadata = {
  beginRead(origin: string): MetadataReadTicket;
  applyRead(ticket: MetadataReadTicket, snapshot: ServerMetadataSnapshot): Promise<void>;
  applyWrite(origin: string, snapshot: ServerMetadataSnapshot): Promise<void>;
};

export type ServerMetadataDeps = {
  vault?: Pick<SessionVault, "syncServerMetadata">;
  store?: Pick<Store, "accounts">;
  onChanged?: () => void;
};

type OriginOrder = { seq: number; serverNameApplied: number; usersApplied: number };

export function createServerMetadata({ vault, store, onChanged }: ServerMetadataDeps): ServerMetadata {
  const orders = new Map<string, OriginOrder>();
  const orderOf = (origin: string): OriginOrder => {
    let order = orders.get(origin);
    if (order === undefined) {
      order = { seq: 0, serverNameApplied: 0, usersApplied: 0 };
      orders.set(origin, order);
    }
    return order;
  };

  let queue: Promise<void> = Promise.resolve();
  const serialized = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  async function reconcileStore(
    origin: string,
    serverName: string | undefined,
    users: readonly DirectoryPersonMetadata[] | undefined,
  ): Promise<boolean> {
    if (store === undefined) return false;
    const accounts = (await store.accounts.list()).filter((account) => account.serverOrigin === origin);
    if (accounts.length === 0) return false;
    let changed = false;
    if (serverName !== undefined && accounts.some((account) => account.serverName !== serverName)) {
      await store.accounts.updateServerName(origin, serverName);
      changed = true;
    }
    if (users !== undefined) {
      const byUsername = new Map(users.map((user) => [user.username, user]));
      for (const account of accounts) {
        const person = byUsername.get(account.username);
        if (person === undefined) continue;
        if (account.displayName !== person.displayName || account.role !== person.role) {
          await store.accounts.updateSyncState(account.id, { displayName: person.displayName, role: person.role });
          changed = true;
        }
      }
    }
    return changed;
  }

  async function persist(
    origin: string,
    serverName: string | undefined,
    users: readonly DirectoryPersonMetadata[] | undefined,
  ): Promise<boolean> {
    if (serverName === undefined && users === undefined) return false;
    const vaultChanged = vault === undefined ? false : await vault.syncServerMetadata(origin, { serverName, users });
    const storeChanged = await reconcileStore(origin, serverName, users);
    return vaultChanged || storeChanged;
  }

  return {
    beginRead(origin) {
      return { origin, seq: ++orderOf(origin).seq };
    },

    applyRead(ticket, snapshot) {
      return serialized(async () => {
        const order = orderOf(ticket.origin);
        const serverName = ticket.seq >= order.serverNameApplied ? snapshot.serverName : undefined;
        const users = snapshot.users !== undefined && ticket.seq >= order.usersApplied ? snapshot.users : undefined;
        if (serverName === undefined && users === undefined) return;
        const changed = await persist(ticket.origin, serverName, users);
        if (serverName !== undefined) order.serverNameApplied = ticket.seq;
        if (users !== undefined) order.usersApplied = ticket.seq;
        if (changed) onChanged?.();
      });
    },

    applyWrite(origin, snapshot) {
      const order = orderOf(origin);
      const seq = ++order.seq;
      order.serverNameApplied = seq;
      if (snapshot.users !== undefined) order.usersApplied = seq;
      return serialized(async () => {
        const changed = await persist(origin, snapshot.serverName, snapshot.users);
        if (changed) onChanged?.();
      });
    },
  };
}
