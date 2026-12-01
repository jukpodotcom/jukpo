/**
 * The record's own marker file, `jukpo-record.json` at its root: what makes a folder a record, its id, and the format it was
 * written in. Its readers (the record, the erasure rule every files adapter applies, the desktop's choice of folder) ask
 * here, so a record one of them opens or freezes is the record each of them opens or freezes.
 */
import { isId, type RecordId } from "../ids";

/** The record's own marker file, at its root: a folder without one is not a record (the desktop's choice of folder checks it too). */
export const RECORD_MARKER = "jukpo-record.json";
/** The format this Jukpo writes; a marker that says a later one freezes the record. */
export const FORMAT = 1;

/** A marker's text as the record reads it: its format and the record's id, or null if it does not parse. The desktop's choice of folder asks this too, so a folder it uses is one the record opens. */
export function parseMarker(text: string): { readonly format: number; readonly id: RecordId } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const o = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
  return o && typeof o["format"] === "number" && isId("r", o["id"]) ? { format: o["format"], id: o["id"] } : null;
}

/** Whether a marker's text says the record was made by a newer Jukpo: frozen, nothing in it changed or erased. */
export const isFrozen = (text: string | null): boolean => (text === null ? false : (parseMarker(text)?.format ?? 0) > FORMAT);
