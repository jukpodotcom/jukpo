// Single owner for ordering and persisting Server metadata (Server name, Display name, role) to the SessionVault and
// SQLite store so concurrent syncs and admin calls never clobber newer state or drift apart.
import type { DirectoryPersonMetadata, SessionVault } from "./sessions";
import type { Store } from "./store";

export type MetadataReadTicket = { readonly origin: string; readonly seq: number };

export type ServerMetadataSnapshot = {
  readonly serverName?: string;
  /** Every User read from `GET /people` or an admin answer; omitted when only `GET /spaces` answered (deleted User). */
  readonly users?: readonly DirectoryPersonMetadata[];
};

export type ServerMetadata = {
  beginRead(origin: string): MetadataReadTicket;
  applyRead(ticket: MetadataReadTicket, snapshot: ServerMetadataSnapshot): Promise<void>;
  applyWrite(
    origin: string,
    snapshot: ServerMetadataSnapshot,
    piggybacked?: { readonly ticket: MetadataReadTicket; readonly snapshot: ServerMetadataSnapshot },
  ): Promise<void>;
};

export type ServerMetadataDeps = {
  vault?: Pick<SessionVault, "syncServerMetadata">;
  store?: Pick<Store, "accounts">;
  onChanged?: () => void;
};

type OriginOrder = { seq: number; serverNameApplied: number; userApplied: Map<string, number> };

export function createServerMetadata({ vault, store, onChanged }: ServerMetadataDeps): ServerMetadata {
  const orders = new Map<string, OriginOrder>();
  const orderOf = (origin: string): OriginOrder => {
    let order = orders.get(origin);
    if (order === undefined) {
      order = { seq: 0, serverNameApplied: 0, userApplied: new Map() };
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
      const byUserId = new Map(users.map((user) => [user.id, user]));
      for (const account of accounts) {
        const person = byUserId.get(account.userId);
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

  function advance(
    order: OriginOrder,
    seq: number,
    serverName: string | undefined,
    users: readonly DirectoryPersonMetadata[] | undefined,
  ): void {
    if (serverName !== undefined) order.serverNameApplied = Math.max(order.serverNameApplied, seq);
    if (users !== undefined) {
      for (const user of users) {
        order.userApplied.set(user.id, Math.max(order.userApplied.get(user.id) ?? 0, seq));
      }
    }
  }

  return {
    beginRead(origin) {
      return { origin, seq: ++orderOf(origin).seq };
    },

    applyRead(ticket, snapshot) {
      return serialized(async () => {
        const order = orderOf(ticket.origin);
        const serverName =
          snapshot.serverName !== undefined && ticket.seq >= order.serverNameApplied ? snapshot.serverName : undefined;
        const freshUsers = snapshot.users?.filter((user) => ticket.seq >= (order.userApplied.get(user.id) ?? 0));
        const users = freshUsers !== undefined && freshUsers.length > 0 ? freshUsers : undefined;
        if (serverName === undefined && users === undefined) return;
        const changed = await persist(ticket.origin, serverName, users);
        advance(order, ticket.seq, serverName, users);
        if (changed) onChanged?.();
      });
    },

    applyWrite(origin, snapshot, piggybacked) {
      const order = orderOf(origin);
      const seq = ++order.seq;
      return serialized(async () => {
        const writtenServerName = snapshot.serverName;
        const writtenUsers = snapshot.users;
        const writtenUserIds = new Set(writtenUsers?.map((user) => user.id));
        const extraServerName =
          writtenServerName === undefined &&
          piggybacked?.snapshot.serverName !== undefined &&
          piggybacked.ticket.seq >= order.serverNameApplied
            ? piggybacked.snapshot.serverName
            : undefined;
        const extraUsers = piggybacked?.snapshot.users?.filter(
          (user) => !writtenUserIds.has(user.id) && piggybacked.ticket.seq >= (order.userApplied.get(user.id) ?? 0),
        );
        const serverName = writtenServerName ?? extraServerName;
        const combinedUsers = [...(writtenUsers ?? []), ...(extraUsers ?? [])];
        const users = combinedUsers.length > 0 ? combinedUsers : undefined;
        if (serverName === undefined && users === undefined) return;
        const changed = await persist(origin, serverName, users);
        advance(order, seq, writtenServerName, writtenUsers);
        if (piggybacked !== undefined) {
          advance(order, piggybacked.ticket.seq, extraServerName, extraUsers);
        }
        if (changed) onChanged?.();
      });
    },
  };
}
