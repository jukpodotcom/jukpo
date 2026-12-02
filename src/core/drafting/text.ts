/**
 * How a model's string is cleaned and a list read from a value that may not be one, shared by every draft.
 *
 * Callers may rely on: nothing here throws, and a cleaned string is trimmed, on one line where asked, and never
 * longer than the limit.
 */
import { isObject } from "../record/schema";

/** One line, trimmed, at most `max` characters; "" for anything that is not a string. */
export function line(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function sentence(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** The objects in `value`: anything else is nothing, and a lone object is a list of one. */
export function objects(value: unknown): Record<string, unknown>[] {
  const list = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
  return list.filter(
    (item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item),
  );
}

/** The strings in `value` (a lone string is a list of one), cleaned, without blanks or repeats. */
export function strings(value: unknown, max: number, limit: number): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const out: string[] = [];
  for (const item of list) {
    const text = sentence(item, max);
    if (text !== "" && !out.includes(text)) out.push(text);
    if (out.length === limit) break;
  }
  return out;
}

export const asObject = (value: unknown): Record<string, unknown> | null => (isObject(value) ? value : null);
