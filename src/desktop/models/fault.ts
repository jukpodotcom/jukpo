/**
 * How the models adapter fails. A `Fault` is the one error that leaves this
 * folder on purpose: its message names a `ModelErrorCode` first ("SIGNED_OUT:
 * ...") so it survives the bridge, and says nothing the renderer must not
 * see: `excerpt` is how a CLI's own words (its stderr) become part of one,
 * with every absolute path in them reduced to "<path>".
 */
import type { ModelErrorCode } from "../../core/port";

export class Fault extends Error {
  constructor(
    readonly code: ModelErrorCode,
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = "Fault";
  }
}

/** The code behind any rejection: a `Fault`'s own, else FAILED. */
export const codeOf = (e: unknown): ModelErrorCode => (e instanceof Fault ? e.code : "FAILED");

/** What a node error says it is ("ENOENT"), never its message (which names a path). */
export const errnoOf = (e: unknown): string =>
  typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : "EIO";

// An absolute path (posix or Windows) not part of a URL or a longer word.
const ABSOLUTE = /(?<![\w:/.~-])(?:[A-Za-z]:[\\/]|\/)(?:[^\s"'`<>|:*?,;]+)/g;

/** `text` on one line, at most `limit` characters, with absolute paths hidden. */
export function excerpt(text: string, limit = 300): string {
  const flat = text.replace(ABSOLUTE, "<path>").replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}
