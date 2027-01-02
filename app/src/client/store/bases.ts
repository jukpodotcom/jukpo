// Local SQLite query runner for Obsidian Bases over projected `notes`, `folders`, `note_properties`, `note_tags`,
// and `note_links` tables. Runs five flat indexed queries without decoding NoteDoc Yjs blobs.

import { evaluateBase, parseBase, type BaseDefinition, type BaseQueryResult, type BaseRecord } from "@jukpo/core/bases";
import type { NoteProperty } from "@jukpo/core/note-doc";
import type { SqlDriver } from "../ports";
import { listSpaceProperties } from "./note-properties";
import { nullableNumberCol, nullableStringCol, numberCol, stringCol } from "./schema";

export type SpaceBaseQueryOptions = {
  readonly viewName?: string;
  readonly hostNoteId?: string;
  readonly nowMs?: number;
};

export type SpaceBaseYamlResult =
  { readonly ok: true; readonly result: BaseQueryResult } | { readonly ok: false; readonly errors: readonly string[] };

export type BasesStore = {
  /** Loads all live Pages in a Space as BaseRecords using projected SQLite tables only. */
  loadRecords(spaceId: string): Promise<BaseRecord[]>;
  /** Evaluates a parsed BaseDefinition against all live Pages in a Space. */
  query(spaceId: string, definition: BaseDefinition, options?: SpaceBaseQueryOptions): Promise<BaseQueryResult>;
  /** Parses a `.base` YAML string and evaluates it against all live Pages in a Space. */
  queryYaml(spaceId: string, source: string, options?: SpaceBaseQueryOptions): Promise<SpaceBaseYamlResult>;
};

export function createBasesStore(driver: SqlDriver): BasesStore {
  async function loadRecords(spaceId: string): Promise<BaseRecord[]> {
    const [noteRows, folderRows, propertyRows, tagRows, linkRows] = await Promise.all([
      driver.query(
        `select id, title, parent_id, created_at, updated_at
         from notes
         where space_id = ? and deleted_at is null and erased = 0 and kind = 'page'
         order by updated_at desc, id asc`,
        [spaceId],
      ),
      driver.query(
        `select id, parent_id, name
         from folders
         where space_id = ? and deleted_at is null`,
        [spaceId],
      ),
      listSpaceProperties(driver, spaceId),
      driver.query(
        `select t.note_id, t.tag
         from note_tags t
         join notes n on n.space_id = t.space_id and n.id = t.note_id
         where t.space_id = ? and n.deleted_at is null and n.erased = 0`,
        [spaceId],
      ),
      driver.query(
        `select l.from_note_id, l.to_note_id
         from note_links l
         join notes n on n.space_id = l.space_id and n.id = l.from_note_id
         where l.space_id = ? and n.deleted_at is null and n.erased = 0`,
        [spaceId],
      ),
    ]);

    const folderMap = new Map<string, { parentId: string | null; name: string }>();
    for (const row of folderRows) {
      folderMap.set(stringCol(row, "id"), {
        parentId: nullableStringCol(row, "parent_id"),
        name: stringCol(row, "name"),
      });
    }

    const folderPathCache = new Map<string, string>();
    const resolveFolderPath = (folderId: string | null): string => {
      if (folderId === null) return "";
      const cached = folderPathCache.get(folderId);
      if (cached !== undefined) return cached;
      const segments: string[] = [];
      const seen = new Set<string>();
      let cursor: string | null = folderId;
      while (cursor !== null && !seen.has(cursor)) {
        seen.add(cursor);
        const folder = folderMap.get(cursor);
        if (folder === undefined) break;
        segments.push(folder.name);
        cursor = folder.parentId;
      }
      const path = segments.reverse().join("/");
      folderPathCache.set(folderId, path);
      return path;
    };

    const propsByNote = new Map<string, Record<string, NoteProperty>>();
    for (const stored of propertyRows) {
      let bucket = propsByNote.get(stored.noteId);
      if (bucket === undefined) {
        bucket = Object.create(null);
        if (bucket !== undefined) propsByNote.set(stored.noteId, bucket);
      }
      if (bucket !== undefined) {
        bucket[stored.key] = stored;
      }
    }

    const tagsByNote = new Map<string, string[]>();
    for (const row of tagRows) {
      const noteId = stringCol(row, "note_id");
      const tag = stringCol(row, "tag");
      let list = tagsByNote.get(noteId);
      if (list === undefined) {
        list = [];
        tagsByNote.set(noteId, list);
      }
      list.push(tag);
    }

    const linksByNote = new Map<string, string[]>();
    const backlinksByNote = new Map<string, string[]>();
    for (const row of linkRows) {
      const fromId = stringCol(row, "from_note_id");
      const toId = stringCol(row, "to_note_id");
      let outgoing = linksByNote.get(fromId);
      if (outgoing === undefined) {
        outgoing = [];
        linksByNote.set(fromId, outgoing);
      }
      outgoing.push(toId);
      let incoming = backlinksByNote.get(toId);
      if (incoming === undefined) {
        incoming = [];
        backlinksByNote.set(toId, incoming);
      }
      incoming.push(fromId);
    }

    const records: BaseRecord[] = [];
    for (const row of noteRows) {
      const id = stringCol(row, "id");
      const title = stringCol(row, "title");
      const name = title === "" ? "Untitled" : title;
      const folder = resolveFolderPath(nullableStringCol(row, "parent_id"));
      const path = folder === "" ? `${name}.md` : `${folder}/${name}.md`;
      records.push({
        id,
        name,
        folder,
        path,
        createdAt: nullableNumberCol(row, "created_at"),
        updatedAt: numberCol(row, "updated_at"),
        tags: tagsByNote.get(id) ?? [],
        links: linksByNote.get(id) ?? [],
        backlinks: backlinksByNote.get(id) ?? [],
        properties: propsByNote.get(id) ?? {},
      });
    }
    return records;
  }

  async function query(
    spaceId: string,
    definition: BaseDefinition,
    options: SpaceBaseQueryOptions = {},
  ): Promise<BaseQueryResult> {
    const records = await loadRecords(spaceId);
    const host =
      options.hostNoteId !== undefined ? records.find((record) => record.id === options.hostNoteId) : undefined;
    return evaluateBase(definition, records, {
      ...(options.viewName !== undefined ? { viewName: options.viewName } : {}),
      ...(host !== undefined ? { host } : {}),
      ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
    });
  }

  async function queryYaml(
    spaceId: string,
    source: string,
    options: SpaceBaseQueryOptions = {},
  ): Promise<SpaceBaseYamlResult> {
    const parsed = parseBase(source);
    if (!parsed.ok) return { ok: false, errors: parsed.errors };
    const result = await query(spaceId, parsed.definition, options);
    return { ok: true, result };
  }

  return { loadRecords, query, queryYaml };
}
