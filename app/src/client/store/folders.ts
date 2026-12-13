// Folder CRUD backed by SpaceTree CRDT mutations, atomic SQL projections, and outbox enqueueing.
import type { SqlDriver, SqlRow } from "../ports";
import { nullableNumberCol, nullableStringCol, stringCol } from "./schema";
import { applyTreeEditTx } from "./tree-projection";

export type StoredFolder = {
  spaceId: string;
  id: string;
  parentId: string | null;
  name: string;
  icon: string | null;
  createdAt: number | null;
  deletedAt: number | null;
};

export type FoldersStore = {
  create(
    accountId: string,
    spaceId: string,
    input: { id?: string; parentId?: string | null; name: string; now?: number },
  ): Promise<StoredFolder>;
  rename(accountId: string, spaceId: string, folderId: string, name: string, now?: number): Promise<boolean>;
  move(accountId: string, spaceId: string, folderId: string, parentId: string | null, now?: number): Promise<boolean>;
  setIcon(accountId: string, spaceId: string, folderId: string, icon: string | null, now?: number): Promise<boolean>;
  delete(accountId: string, spaceId: string, folderId: string, now?: number): Promise<boolean>;
  restore(accountId: string, spaceId: string, folderId: string, now?: number): Promise<boolean>;
  list(spaceId: string, options?: { includeDeleted?: boolean }): Promise<StoredFolder[]>;
};

export function createFoldersStore(driver: SqlDriver): FoldersStore {
  return {
    async create(accountId, spaceId, input) {
      const id = input.id ?? crypto.randomUUID();
      const now = input.now ?? Date.now();
      return driver.transaction(async (tx) => {
        await applyTreeEditTx(
          tx,
          accountId,
          spaceId,
          { type: "addFolder", id, parent: input.parentId ?? null, name: input.name, at: now },
          now,
        );
        const rows = await tx.query(
          `select space_id, id, parent_id, name, icon, created_at, deleted_at from folders where space_id = ? and id = ?`,
          [spaceId, id],
        );
        const folder = rows[0];
        if (!folder) throw new Error(`Folder missing after create: ${id}`);
        return toStoredFolder(folder);
      });
    },

    async rename(accountId, spaceId, folderId, name, now = Date.now()) {
      const { delta } = await driver.transaction((tx) =>
        applyTreeEditTx(tx, accountId, spaceId, { type: "rename", folder: folderId, name }, now),
      );
      return delta !== undefined;
    },

    async move(accountId, spaceId, folderId, parentId, now = Date.now()) {
      const { delta } = await driver.transaction((tx) =>
        applyTreeEditTx(
          tx,
          accountId,
          spaceId,
          { type: "move", item: { kind: "folder", id: folderId }, parent: parentId },
          now,
        ),
      );
      return delta !== undefined;
    },

    async setIcon(accountId, spaceId, folderId, icon, now = Date.now()) {
      const { delta } = await driver.transaction((tx) =>
        applyTreeEditTx(tx, accountId, spaceId, { type: "setIcon", item: { kind: "folder", id: folderId }, icon }, now),
      );
      return delta !== undefined;
    },

    async delete(accountId, spaceId, folderId, now = Date.now()) {
      const { delta } = await driver.transaction((tx) =>
        applyTreeEditTx(
          tx,
          accountId,
          spaceId,
          { type: "delete", item: { kind: "folder", id: folderId }, at: now },
          now,
        ),
      );
      return delta !== undefined;
    },

    async restore(accountId, spaceId, folderId, now = Date.now()) {
      const { delta } = await driver.transaction((tx) =>
        applyTreeEditTx(tx, accountId, spaceId, { type: "restore", item: { kind: "folder", id: folderId } }, now),
      );
      return delta !== undefined;
    },

    async list(spaceId, options = {}) {
      const where = options.includeDeleted ? `where space_id = ?` : `where space_id = ? and deleted_at is null`;
      const rows = await driver.query(
        `select space_id, id, parent_id, name, icon, created_at, deleted_at
         from folders ${where}
         order by created_at asc, id asc`,
        [spaceId],
      );
      return rows.map(toStoredFolder);
    },
  };
}

function toStoredFolder(row: SqlRow): StoredFolder {
  return {
    spaceId: stringCol(row, "space_id"),
    id: stringCol(row, "id"),
    parentId: nullableStringCol(row, "parent_id"),
    name: stringCol(row, "name"),
    icon: nullableStringCol(row, "icon"),
    createdAt: nullableNumberCol(row, "created_at"),
    deletedAt: nullableNumberCol(row, "deleted_at"),
  };
}
