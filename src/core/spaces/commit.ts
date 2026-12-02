/**
 * What a write of the learner's work in Spaces came to, told apart in one place for every workflow here: refused,
 * with nothing written and why in the learner's words, or written, with anything missing said beside it.
 *
 * Hides: that the record rejects a write only when nothing was written (record/space.ts), so a rejection is a
 * refusal and nothing that comes after the write is; that what follows a written change (what only adds to it, then
 * the record read again so the window shows it) can fail without undoing it, and is then a sentence beside the
 * change, never a failure with Try again (that would write it twice); and the words for both.
 *
 * What a caller may rely on: `commit` never throws; `follow` runs once the change is written and before the record
 * is read again, so what it shows appears with the change.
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
/**
 * Why a write did not happen, in the learner's words: a name the Space has now as the record words it (naming the
 * other), else as `words` says.
 */
export const refusal = (e: unknown, words: Refusals = REFUSED): WorkError =>
  e instanceof RecordError && e.code === "taken" ? { code: "RECORD", message: learnerMessage(e) } : workError(e, words);

/**
 * What a write came to: refused (nothing was written), or written, with a sentence for the learner on what is missing
 * (null: nothing is).
 */
export type Committed<T> = { readonly refused: WorkError } | { readonly written: T; readonly warning: string | null };

const UNREAD = "The record could not be read again just now, so the change may not show yet.";
const FOLLOW_LOST = "Something that goes with it could not be saved.";

/**
 * Writes `write` (one record change) and, once it is written, runs `follow` (what only adds to it: it answers a
 * sentence saying what it could not do, or null) and reads the record again (`changed`). `words` are the refusals in
 * this workflow's words.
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
