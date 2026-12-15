// Materialized Page property index (`note_properties`) synced inside each Note write transaction, writing only
// changed keys so offline Space-wide property queries stay fast without decoding every NoteDoc.
import { NoteDoc, type NoteProperty, type PropertyType, type PropertyValue } from "@jukpo/core/note-doc";
import type { PropertyKeySuggestion } from "../../bridge";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { bytesCol, nullableNumberCol, nullableStringCol, numberCol, stringCol } from "./schema";

export type StoredNoteProperty = { noteId: string } & NoteProperty;

type EncodedRow = {
  type: NoteProperty["type"];
  textValue: string | null;
  numberValue: number | null;
  boolValue: number | null;
  jsonValue: string | null;
};

function encodeProperty(prop: NoteProperty): EncodedRow {
  switch (prop.type) {
    case "text":
    case "date":
    case "page":
      return { type: prop.type, textValue: prop.value, numberValue: null, boolValue: null, jsonValue: null };
    case "number":
      return { type: prop.type, textValue: null, numberValue: prop.value, boolValue: null, jsonValue: null };
    case "checkbox":
      return { type: prop.type, textValue: null, numberValue: null, boolValue: prop.value ? 1 : 0, jsonValue: null };
    case "list":
    case "tags":
      return {
        type: prop.type,
        textValue: null,
        numberValue: null,
        boolValue: null,
        jsonValue: JSON.stringify(prop.value),
      };
  }
}

function sameEncoded(a: EncodedRow, b: EncodedRow): boolean {
  return (
    a.type === b.type &&
    a.textValue === b.textValue &&
    a.numberValue === b.numberValue &&
    a.boolValue === b.boolValue &&
    a.jsonValue === b.jsonValue
  );
}

function decodeStoredRow(row: SqlRow): StoredNoteProperty | undefined {
  const noteId = stringCol(row, "note_id");
  const key = stringCol(row, "key");
  const type = stringCol(row, "type");
  const decoded = decodeValue(type, row);
  if (decoded === undefined) return undefined;
  return { noteId, key, ...decoded };
}

function decodeValue(type: string, row: SqlRow): PropertyValue | undefined {
  switch (type) {
    case "text":
      return { type: "text", value: nullableStringCol(row, "text_value") ?? "" };
    case "date":
      return { type: "date", value: nullableStringCol(row, "text_value") };
    case "page":
      return { type: "page", value: nullableStringCol(row, "text_value") };
    case "number":
      return { type: "number", value: nullableNumberCol(row, "number_value") };
    case "checkbox":
      return { type: "checkbox", value: (nullableNumberCol(row, "bool_value") ?? 0) !== 0 };
    case "list":
    case "tags": {
      const raw = nullableStringCol(row, "json_value");
      if (raw === null) return { type, value: [] };
      try {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.every((item): item is string => typeof item === "string")) {
          return { type, value: parsed };
        }
      } catch {
        // Ignore malformed JSON.
      }
      return { type, value: [] };
    }
    default:
      return undefined;
  }
}

/** Diffs and updates `note_properties` for one Note inside an active transaction, writing only changed keys. */
export async function storeNotePropertiesTx(
  tx: SqlConnection,
  spaceId: string,
  noteId: string,
  doc: NoteDoc,
): Promise<void> {
  const existingRows = await tx.query(
    `select key, type, text_value, number_value, bool_value, json_value
     from note_properties where space_id = ? and note_id = ?`,
    [spaceId, noteId],
  );
  const current = new Map<string, EncodedRow>();
  for (const row of existingRows) {
    const type = stringCol(row, "type");
    if (
      type === "text" ||
      type === "number" ||
      type === "checkbox" ||
      type === "date" ||
      type === "list" ||
      type === "tags" ||
      type === "page"
    ) {
      current.set(stringCol(row, "key"), {
        type,
        textValue: nullableStringCol(row, "text_value"),
        numberValue: nullableNumberCol(row, "number_value"),
        boolValue: nullableNumberCol(row, "bool_value"),
        jsonValue: nullableStringCol(row, "json_value"),
      });
    }
  }

  const next = new Map<string, EncodedRow>();
  for (const prop of doc.properties) {
    next.set(prop.key, encodeProperty(prop));
  }

  for (const key of current.keys()) {
    if (!next.has(key)) {
      await tx.execute(`delete from note_properties where space_id = ? and note_id = ? and key = ?`, [
        spaceId,
        noteId,
        key,
      ]);
    }
  }

  for (const [key, encoded] of next) {
    const prev = current.get(key);
    if (prev !== undefined && sameEncoded(prev, encoded)) continue;
    await tx.execute(
      `insert into note_properties (space_id, note_id, key, type, text_value, number_value, bool_value, json_value)
       values (?, ?, ?, ?, ?, ?, ?, ?)
       on conflict (space_id, note_id, key) do update set
         type = excluded.type,
         text_value = excluded.text_value,
         number_value = excluded.number_value,
         bool_value = excluded.bool_value,
         json_value = excluded.json_value`,
      [
        spaceId,
        noteId,
        key,
        encoded.type,
        encoded.textValue,
        encoded.numberValue,
        encoded.boolValue,
        encoded.jsonValue,
      ],
    );
  }
}

/** Removes all projected property rows for an erased Note. */
export async function dropNotePropertiesTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  await tx.execute(`delete from note_properties where space_id = ? and note_id = ?`, [spaceId, noteId]);
}

/** Backfills `note_properties` for all non-erased Notes during the v7 -> v8 schema migration. */
export async function indexAllNotePropertiesTx(tx: SqlConnection): Promise<void> {
  const rows = await tx.query(`select space_id, id, state from notes where erased = 0 and state is not null`);
  for (const row of rows) {
    const doc = new NoteDoc(bytesCol(row, "state"));
    try {
      await storeNotePropertiesTx(tx, stringCol(row, "space_id"), stringCol(row, "id"), doc);
    } finally {
      doc.destroy();
    }
  }
}

/** Lists projected properties across all non-deleted, non-erased Pages in a Space. */
export async function listSpaceProperties(driver: SqlDriver, spaceId: string): Promise<StoredNoteProperty[]> {
  const rows = await driver.query(
    `select p.note_id, p.key, p.type, p.text_value, p.number_value, p.bool_value, p.json_value
     from note_properties p
     join notes n on n.space_id = p.space_id and n.id = p.note_id
     where p.space_id = ? and n.deleted_at is null and n.erased = 0
     order by n.updated_at desc, p.note_id asc, p.key collate nocase asc`,
    [spaceId],
  );
  const out: StoredNoteProperty[] = [];
  for (const row of rows) {
    const decoded = decodeStoredRow(row);
    if (decoded !== undefined) out.push(decoded);
  }
  return out;
}

const propertyTypeOrder: readonly PropertyType[] = ["text", "number", "checkbox", "date", "list", "tags", "page"];

function isPropertyType(value: string): value is PropertyType {
  return propertyTypeOrder.some((candidate) => candidate === value);
}

/** Lists distinct property keys used across live Pages in a Space, ordered by total uses with each key's top type. */
export async function listSpacePropertyKeys(driver: SqlDriver, spaceId: string): Promise<PropertyKeySuggestion[]> {
  const rows = await driver.query(
    `select p.key as key, p.type as type, count(*) as uses
     from note_properties p
     join notes n on n.space_id = p.space_id and n.id = p.note_id
     where p.space_id = ? and n.deleted_at is null and n.erased = 0
     group by p.key, p.type`,
    [spaceId],
  );
  const buckets = new Map<
    string,
    { total: number; keyUses: Map<string, number>; typeUses: Map<PropertyType, number> }
  >();
  for (const row of rows) {
    const key = stringCol(row, "key");
    const type = stringCol(row, "type");
    const uses = numberCol(row, "uses");
    if (!isPropertyType(type)) continue;
    const lower = key.toLowerCase();
    let bucket = buckets.get(lower);
    if (bucket === undefined) {
      bucket = { total: 0, keyUses: new Map(), typeUses: new Map() };
      buckets.set(lower, bucket);
    }
    bucket.total += uses;
    bucket.keyUses.set(key, (bucket.keyUses.get(key) ?? 0) + uses);
    bucket.typeUses.set(type, (bucket.typeUses.get(type) ?? 0) + uses);
  }
  const ranked: { lower: string; total: number; key: string; type: PropertyType }[] = [];
  for (const [lower, bucket] of buckets) {
    const bestKey = [...bucket.keyUses.entries()].sort((a, b) =>
      b[1] !== a[1] ? b[1] - a[1] : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
    )[0]?.[0];
    const bestType = [...bucket.typeUses.entries()].sort((a, b) =>
      b[1] !== a[1] ? b[1] - a[1] : propertyTypeOrder.indexOf(a[0]) - propertyTypeOrder.indexOf(b[0]),
    )[0]?.[0];
    if (bestKey !== undefined && bestType !== undefined) {
      ranked.push({ lower, total: bucket.total, key: bestKey, type: bestType });
    }
  }
  ranked.sort((a, b) => (b.total !== a.total ? b.total - a.total : a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : 0));
  return ranked.map(({ key, type }) => ({ key, type }));
}
