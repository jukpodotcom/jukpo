/**
 * What a write of the learner's work in Spaces came to: refused, or written with anything missing said beside it.
 *
 * Hides that the record rejects a write only when nothing was written (record/space.ts), so what fails after the write
 * is a sentence beside the change, never a failure with Try again (that would write it twice).
 *
 * Callers may rely on: `commit` never throws, and `follow` runs after the write and before the record is read again.
 */
import { learnerMessage, workError, type Refusals, type WorkError } from "../learner-message";
import { RecordError } from "../record/context";

export const GONE = "That Space or area is no longer there, so nothing was saved.";
/** The record's refusals, in the learner's words. */
const REFUSED: Refusals = {
  "not-found": GONE,
  "read-only":
    "This Space cannot be changed now (it may have been deleted, split or merged away, or made by a newer Jukpo), " +
    "so nothing was saved.",
};
/** Why a write did not happen, in the learner's words: a taken name as the record words it, else as `words` says. */
export const refusal = (e: unknown, words: Refusals = REFUSED): WorkError =>
  e instanceof RecordError && e.code === "taken" ? { code: "RECORD", message: learnerMessage(e) } : workError(e, words);

/** Refused (nothing written), or written, with a sentence on what is missing (null: nothing). */
export type Committed<T> = { readonly refused: WorkError } | { readonly written: T; readonly warning: string | null };

const UNREAD = "The record could not be read again just now, so the change may not show yet.";
const FOLLOW_LOST = "Something that goes with it could not be saved.";

/**
 * Writes `write`, then runs `follow` (extras that only add to it; it answers what it could not do, or null) and reads
 * the record again. `words` are the refusals in this workflow's words.
 */
export async function commit<T>(
  write: () => Promise<T>,
  changed: () => Promise<void>,
  options: { follow?: (written: T) => Promise<string | null> | string | null; words?: Refusals } = {},
): Promise<Committed<T>> {
  let written: T;
  try {
    written = await write();
  } catch (e) {
    return { refused: refusal(e, options.words) };
  }
  const missing: string[] = [];
  const lost = await Promise.resolve()
    .then(() => options.follow?.(written) ?? null)
    .catch(() => FOLLOW_LOST);
  if (lost !== null) missing.push(lost);
  await changed().catch(() => void missing.push(UNREAD));
  return { written, warning: missing.length > 0 ? missing.join(" ") : null };
}
