/**
 * Small helpers every draft shares: how a model's string is cleaned, and how a
 * list is read from a value that may not be one. Kept apart so each draft's
 * file is about its own shape.
 *
 * What a caller may rely on: nothing here throws, and a cleaned string is
 * trimmed, on one line where asked, and never longer than the limit.
 */

/** A string cleaned for a title: one line, trimmed, at most `max` characters; "" for anything that is not a string. */
export function line(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** A string cleaned for a sentence or two: trimmed, at most `max` characters. */
export function sentence(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** The items of `value` if it is a list of objects (anything else is nothing, and a lone object is a list of one). */
export function objects(value: unknown): Record<string, unknown>[] {
  const list = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
  return list.filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item));
}

/** The strings of `value` if it is a list (a lone string is a list of one), cleaned, without blanks or repeats. */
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

/** The key a title is compared by: case and spacing do not make a second one. */
export const sameKey = (title: string): string => title.toLowerCase().replace(/\s+/g, " ").trim();

/** `value` as an object, or null. */
export const asObject = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
