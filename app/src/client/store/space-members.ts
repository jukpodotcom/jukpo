// The roster each Space's verified membership log reached, kept so member lists and Lease checks need no replay, and
// the role it gives every local Account in it. Only the log's replay writes it; Display names come from `known_users`.
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { nullableStringCol, numberCol, roleCol, stringCol } from "./schema";
import type { LocalSpaceRole } from "./spaces";

/** A Member as the Space's member list shows them (M11). */
export type StoredSpaceMember = { userId: string; username: string; displayName: string; role: LocalSpaceRole };

export type RosterUser = { id: string; username: string };

export type SpaceMembersStore = {
  /**
   * Replaces the Space's roster in log order when `atNumber` is at least the latest stored membership entry, and sets
   * each local Account in it to its logged role, atomically.
   */
  replace(
    spaceId: string,
    owner: RosterUser,
    members: readonly (RosterUser & { role: "editor" | "reader" })[],
    atNumber?: number,
  ): Promise<void>;
  /** Sets each local Account's role in `spaceId` from its current stored roster. */
  syncRoles(spaceId: string): Promise<void>;
  /** The Owner first, then Members longest-standing first, each named by their current Display name when set. */
  list(spaceId: string): Promise<StoredSpaceMember[]>;
};

/** Names the Account's User as the only Member of a Space it just made on this Device. */
export async function seedOwnerTx(tx: SqlConnection, spaceId: string, accountId: string): Promise<void> {
  await tx.execute(
    `insert or ignore into space_members (space_id, user_id, username, role, position)
     select ?, user_id, username, 'owner', 0 from accounts where id = ?`,
    [spaceId, accountId],
  );
}

export function createSpaceMembersStore(driver: SqlDriver): SpaceMembersStore {
  return {
    async replace(spaceId, owner, members, atNumber) {
      const roster = [{ ...owner, role: "owner" as const }, ...members];
      await driver.transaction(async (tx) => {
        const [latestRow] = await tx.query(
          `select coalesce(max(number), 0) as latest from membership where space_id = ?`,
          [spaceId],
        );
        const latest = latestRow === undefined ? 0 : numberCol(latestRow, "latest");
        if (atNumber === undefined || atNumber >= latest) {
          await tx.execute(`delete from space_members where space_id = ?`, [spaceId]);
          for (const [position, member] of roster.entries()) {
            await tx.execute(
              `insert into space_members (space_id, user_id, username, role, position) values (?, ?, ?, ?, ?)`,
              [spaceId, member.id, member.username, member.role, position],
            );
          }
        }
        await syncRolesTx(tx, spaceId);
      });
    },

    async syncRoles(spaceId) {
      await driver.transaction((tx) => syncRolesTx(tx, spaceId));
    },

    async list(spaceId) {
      const rows = await driver.query(
        `select m.user_id, m.username, m.role,
                coalesce(nullif(trim(ku.display_name), ''), nullif(trim(a.display_name), '')) as display_name
         from space_members m
         join spaces s on s.id = m.space_id
         left join known_users ku on ku.server_origin = s.server_origin and ku.user_id = m.user_id
         left join accounts a on a.server_origin = s.server_origin and a.user_id = m.user_id
         where m.space_id = ?
         order by m.position asc`,
        [spaceId],
      );
      return rows.map(toStoredMember);
    },
  };
}

function toStoredMember(row: SqlRow): StoredSpaceMember {
  const username = stringCol(row, "username");
  return {
    userId: stringCol(row, "user_id"),
    username,
    displayName: nullableStringCol(row, "display_name") ?? username,
    role: roleCol(row, "role"),
  };
}

async function syncRolesTx(tx: SqlConnection, spaceId: string): Promise<void> {
  const rows = await tx.query(
    `select a.account_id, m.role
     from account_spaces a
     join accounts acc on acc.id = a.account_id
     join spaces s on s.id = a.space_id and s.server_origin = acc.server_origin
     join space_members m on m.space_id = a.space_id and m.user_id = acc.user_id
     where a.space_id = ?`,
    [spaceId],
  );
  for (const row of rows) {
    await tx.execute(`update account_spaces set role = ? where account_id = ? and space_id = ?`, [
      roleCol(row, "role"),
      stringCol(row, "account_id"),
      spaceId,
    ]);
  }
}
