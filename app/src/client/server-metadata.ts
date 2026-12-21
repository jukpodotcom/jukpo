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

type OriginOrder = {
  seq: number;
  serverNameApplied: number;
  displayNameApplied: Map<string, number>;
  roleApplied: Map<string, number>;
};

export function createServerMetadata({ vault, store, onChanged }: ServerMetadataDeps): ServerMetadata {
  const orders = new Map<string, OriginOrder>();
  const orderOf = (origin: string): OriginOrder => {
    let order = orders.get(origin);
    if (order === undefined) {
      order = { seq: 0, serverNameApplied: 0, displayNameApplied: new Map(), roleApplied: new Map() };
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
        const nextDisplayName = person.displayName ?? account.displayName;
        const nextRole = person.role ?? account.role;
        if (account.displayName !== nextDisplayName || account.role !== nextRole) {
          await store.accounts.updateSyncState(account.id, { displayName: nextDisplayName, role: nextRole });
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
        if (user.displayName !== undefined) {
          order.displayNameApplied.set(user.id, Math.max(order.displayNameApplied.get(user.id) ?? 0, seq));
        }
        if (user.role !== undefined) {
          order.roleApplied.set(user.id, Math.max(order.roleApplied.get(user.id) ?? 0, seq));
        }
      }
    }
  }

  function freshFields(
    order: OriginOrder,
    seq: number,
    users: readonly DirectoryPersonMetadata[] | undefined,
    skipDisplayName?: ReadonlySet<string>,
    skipRole?: ReadonlySet<string>,
  ): DirectoryPersonMetadata[] {
    if (users === undefined) return [];
    const result: DirectoryPersonMetadata[] = [];
    for (const user of users) {
      const displayName =
        user.displayName !== undefined &&
        !skipDisplayName?.has(user.id) &&
        seq >= (order.displayNameApplied.get(user.id) ?? 0)
          ? user.displayName
          : undefined;
      const role =
        user.role !== undefined && !skipRole?.has(user.id) && seq >= (order.roleApplied.get(user.id) ?? 0)
          ? user.role
          : undefined;
      if (displayName !== undefined || role !== undefined) {
        result.push({
          id: user.id,
          username: user.username,
          ...(displayName !== undefined ? { displayName } : {}),
          ...(role !== undefined ? { role } : {}),
        });
      }
    }
    return result;
  }

  function mergeUsers(
    primary: readonly DirectoryPersonMetadata[] | undefined,
    secondary: readonly DirectoryPersonMetadata[],
  ): DirectoryPersonMetadata[] | undefined {
    const byId = new Map<string, DirectoryPersonMetadata>();
    for (const user of secondary) byId.set(user.id, user);
    for (const user of primary ?? []) {
      const existing = byId.get(user.id);
      byId.set(user.id, existing === undefined ? user : { ...existing, ...user });
    }
    return byId.size > 0 ? [...byId.values()] : undefined;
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
        const freshUsers = freshFields(order, ticket.seq, snapshot.users);
        const users = freshUsers.length > 0 ? freshUsers : undefined;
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
        const writtenDisplayNames = new Set(
          writtenUsers?.filter((user) => user.displayName !== undefined).map((user) => user.id),
        );
        const writtenRoles = new Set(writtenUsers?.filter((user) => user.role !== undefined).map((user) => user.id));
        const extraServerName =
          writtenServerName === undefined &&
          piggybacked?.snapshot.serverName !== undefined &&
          piggybacked.ticket.seq >= order.serverNameApplied
            ? piggybacked.snapshot.serverName
            : undefined;
        const extraUsers =
          piggybacked === undefined
            ? []
            : freshFields(order, piggybacked.ticket.seq, piggybacked.snapshot.users, writtenDisplayNames, writtenRoles);
        const serverName = writtenServerName ?? extraServerName;
        const users = mergeUsers(writtenUsers, extraUsers);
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
