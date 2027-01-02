// Local SQLite query runner and view-model serializer for Obsidian Bases over projected Page tables.
// Runs five flat indexed queries without decoding NoteDoc Yjs blobs, delegating evaluation to `@jukpo/core/bases`.

import {
  evalSummaryExpr,
  evaluateBase,
  parseBase,
  propertyToBaseValue,
  valueToString,
  type BaseDefinition,
  type BaseQueryResult,
  type BaseRecord,
  type BaseRow,
  type BaseValue,
} from "@jukpo/core/bases";
import type { NoteProperty, PropertyType } from "@jukpo/core/note-doc";
import type {
  BaseCellValue,
  BaseColumnSpec,
  BaseQueryRequestOptions,
  BaseQueryResponse,
  BaseResultRow,
} from "../../bridge";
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
  /** Loads all live Pages (`kind = 'page'`) in a Space as BaseRecords using projected SQLite tables only. */
  loadRecords(spaceId: string): Promise<BaseRecord[]>;
  /** Evaluates a parsed BaseDefinition against all live Pages in a Space. */
  query(spaceId: string, definition: BaseDefinition, options?: SpaceBaseQueryOptions): Promise<BaseQueryResult>;
  /** Parses a `.base` YAML string and evaluates it against all live Pages in a Space. */
  queryYaml(spaceId: string, source: string, options?: SpaceBaseQueryOptions): Promise<SpaceBaseYamlResult>;
  /** Parses, evaluates, and serializes a `.base` YAML query into the IPC-safe BaseQueryResponse view model. */
  queryBase(spaceId: string, source: string, options?: BaseQueryRequestOptions): Promise<BaseQueryResponse>;
};

export function createBasesStore(driver: SqlDriver): BasesStore {
  async function loadRecords(spaceId: string): Promise<BaseRecord[]> {
    const [noteRows, folderRows, propertyRows, tagRows, linkRows, attachmentRows] = await Promise.all([
      driver.query(
        `select id, title, parent_id, created_at, updated_at, coalesce(length(state), 0) as size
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
      driver.query(
        `select a.note_id, a.attachment_id
         from note_attachments a
         join notes n on n.space_id = a.space_id and n.id = a.note_id
         where a.space_id = ? and n.deleted_at is null and n.erased = 0`,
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

    const embedsByNote = new Map<string, string[]>();
    for (const row of attachmentRows) {
      const noteId = stringCol(row, "note_id");
      const attId = stringCol(row, "attachment_id");
      let list = embedsByNote.get(noteId);
      if (list === undefined) {
        list = [];
        embedsByNote.set(noteId, list);
      }
      list.push(attId);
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
        embeds: embedsByNote.get(id) ?? [],
        size: nullableNumberCol(row, "size") ?? 0,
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

  async function queryBase(
    spaceId: string,
    source: string,
    options?: BaseQueryRequestOptions,
  ): Promise<BaseQueryResponse> {
    const parsed = parseBase(source);
    if (!parsed.ok) return { ok: false, errors: parsed.errors };
    const records = await loadRecords(spaceId);
    return formatBaseQueryResponse(parsed.definition, records, options);
  }

  return { loadRecords, query, queryYaml, queryBase };
}

function formatBaseQueryResponse(
  definition: BaseDefinition,
  records: readonly BaseRecord[],
  options?: BaseQueryRequestOptions,
): BaseQueryResponse {
  const host =
    options?.hostNoteId !== undefined ? records.find((record) => record.id === options.hostNoteId) : undefined;
  const evaluated = evaluateBase(definition, records, {
    ...(options?.viewName !== undefined ? { viewName: options.viewName } : {}),
    ...(host !== undefined ? { host } : {}),
  });

  const recordNameById = new Map<string, string>();
  const recordIdByName = new Map<string, string>();
  for (const record of records) {
    recordNameById.set(record.id, record.name);
    const lower = record.name.toLowerCase();
    if (!recordIdByName.has(lower)) recordIdByName.set(lower, record.id);
  }

  const columns: BaseColumnSpec[] = evaluated.columns.map((id) => ({
    id,
    label: columnLabel(definition, id),
    editableKey: editablePropertyKey(id),
  }));

  const availableIds: string[] = [];
  const seenAvailable = new Set<string>();
  const addAvailable = (id: string): void => {
    if (seenAvailable.has(id)) return;
    seenAvailable.add(id);
    availableIds.push(id);
  };
  for (const id of evaluated.columns) addAvailable(id);
  const discoveredProps = new Set<string>();
  for (const row of evaluated.rows) {
    for (const key of Object.keys(row.record.properties)) discoveredProps.add(key);
  }
  for (const key of [...discoveredProps].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))) {
    addAvailable(key);
  }
  for (const key of Object.keys(definition.formulas)) addAvailable(`formula.${key}`);
  for (const builtin of ["file.folder", "file.tags", "file.ctime", "file.mtime"]) addAvailable(builtin);

  const availableColumns: BaseColumnSpec[] = availableIds.map((id) => ({
    id,
    label: columnLabel(definition, id),
    editableKey: editablePropertyKey(id),
  }));

  const serializeRow = (row: BaseRow): BaseResultRow => {
    const cells: Record<string, BaseCellValue> = {};
    for (const col of availableIds) {
      const err = row.errors[col];
      if (err !== undefined) {
        cells[col] = { kind: "error", message: err };
      } else if (col in row.values) {
        cells[col] = serializeBaseValue(row.values[col] ?? null, recordNameById, recordIdByName);
      } else {
        cells[col] = serializeBaseValue(resolveExtraColumnValue(row.record, col), recordNameById, recordIdByName);
      }
    }
    const propertyTypes: Record<string, PropertyType> = {};
    for (const [key, prop] of Object.entries(row.record.properties)) {
      propertyTypes[key] = prop.type;
    }
    return {
      noteId: row.record.id,
      name: row.record.name,
      folder: row.record.folder,
      cells,
      propertyTypes,
    };
  };

  const rows = evaluated.rows.map(serializeRow);
  const groups = evaluated.groups?.map((group) => ({
    label: group.label,
    rows: group.rows.map(serializeRow),
  }));

  const cardOptions =
    evaluated.view.image !== undefined ||
    evaluated.view.imageFit !== undefined ||
    evaluated.view.imageAspectRatio !== undefined ||
    evaluated.view.cardSize !== undefined
      ? {
          ...(evaluated.view.image !== undefined ? { image: evaluated.view.image } : {}),
          ...(evaluated.view.imageFit !== undefined ? { imageFit: evaluated.view.imageFit } : {}),
          ...(evaluated.view.imageAspectRatio !== undefined
            ? { imageAspectRatio: evaluated.view.imageAspectRatio }
            : {}),
          ...(evaluated.view.cardSize !== undefined ? { cardSize: evaluated.view.cardSize } : {}),
        }
      : undefined;

  const tableOptions =
    evaluated.view.columnSize !== undefined || evaluated.view.rowHeight !== undefined
      ? {
          ...(evaluated.view.columnSize !== undefined ? { columnSize: evaluated.view.columnSize } : {}),
          ...(evaluated.view.rowHeight !== undefined ? { rowHeight: evaluated.view.rowHeight } : {}),
        }
      : undefined;

  const customSummaryValues: Record<string, string> = {};
  if (evaluated.view.summaries !== undefined) {
    for (const [colId, summaryName] of Object.entries(evaluated.view.summaries)) {
      const expr = definition.summaries[summaryName];
      if (expr === undefined) continue;
      const colVals = evaluated.rows.map((row) =>
        colId in row.values ? (row.values[colId] ?? null) : resolveExtraColumnValue(row.record, colId),
      );
      const res = evalSummaryExpr(expr, colVals);
      customSummaryValues[colId] = res.ok ? `${summaryName} ${valueToString(res.value)}` : res.error;
    }
  }

  return {
    ok: true,
    views: definition.views.map((view) => ({ name: view.name, type: view.type })),
    activeView: { name: evaluated.view.name, type: evaluated.view.type },
    columns,
    availableColumns,
    formulas: definition.formulaSources,
    ...(evaluated.view.summaries !== undefined ? { summaries: evaluated.view.summaries } : {}),
    ...(Object.keys(customSummaryValues).length > 0 ? { customSummaryValues } : {}),
    ...(cardOptions !== undefined ? { cardOptions } : {}),
    ...(tableOptions !== undefined ? { tableOptions } : {}),
    rows,
    ...(groups !== undefined ? { groups } : {}),
    groupByProperty: evaluated.view.groupBy?.property ?? null,
    totalMatched: evaluated.totalMatched,
  };
}

function resolveExtraColumnValue(record: BaseRecord, colId: string): BaseValue {
  if (colId === "file.name") return record.name;
  if (colId === "file.folder") return record.folder;
  if (colId === "file.tags") return record.tags;
  if (colId === "file.ctime") {
    return record.createdAt === null ? null : { kind: "date", ms: record.createdAt, hasTime: true };
  }
  if (colId === "file.mtime") return { kind: "date", ms: record.updatedAt, hasTime: true };
  const key = colId.startsWith("note.") ? colId.slice("note.".length) : colId;
  const prop = record.properties[key];
  return prop !== undefined ? propertyToBaseValue(prop) : null;
}

function columnLabel(definition: BaseDefinition, id: string): string {
  const custom = definition.properties[id]?.displayName;
  if (custom !== undefined && custom.trim() !== "") return custom;
  if (id === "file.name") return "Page";
  if (id === "file.folder") return "Folder";
  if (id === "file.tags") return "Tags";
  if (id === "file.ctime") return "Created";
  if (id === "file.mtime") return "Updated";
  if (id.startsWith("note.")) return id.slice("note.".length);
  if (id.startsWith("formula.")) return id.slice("formula.".length);
  if (id.startsWith("file.")) return id.slice("file.".length);
  return id;
}

function editablePropertyKey(columnId: string): string | null {
  if (columnId.startsWith("file.") || columnId.startsWith("formula.") || columnId.startsWith("this.")) return null;
  return columnId.startsWith("note.") ? columnId.slice("note.".length) : columnId;
}

function serializeBaseValue(
  value: BaseValue,
  recordNameById: ReadonlyMap<string, string>,
  recordIdByName: ReadonlyMap<string, string>,
): BaseCellValue {
  if (value === null) return { kind: "empty" };
  if (typeof value === "boolean") return { kind: "boolean", value };
  if (typeof value === "number") return { kind: "number", value };
  if (typeof value === "string") return { kind: "string", value };
  if (Array.isArray(value)) {
    return {
      kind: "list",
      items: value.map((item) => {
        if (typeof item === "object" && item !== null && "kind" in item && item.kind === "link") {
          return item.label ?? recordNameById.get(item.target) ?? item.target;
        }
        return valueToString(item);
      }),
    };
  }
  if (typeof value === "object" && "kind" in value) {
    if (value.kind === "date") {
      const display = valueToString(value);
      return { kind: "date", iso: display.slice(0, 10), display };
    }
    if (value.kind === "link") {
      const resolvedId = recordNameById.has(value.target)
        ? value.target
        : (recordIdByName.get(value.target.toLowerCase()) ?? null);
      const label =
        value.label ?? (resolvedId !== null ? (recordNameById.get(resolvedId) ?? value.target) : value.target);
      return { kind: "link", target: value.target, label, noteId: resolvedId };
    }
    if (value.kind === "file") {
      return { kind: "link", target: value.record.id, label: value.record.name, noteId: value.record.id };
    }
    return { kind: "string", value: valueToString(value) };
  }
  return { kind: "empty" };
}
