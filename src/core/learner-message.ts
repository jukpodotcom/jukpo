/**
 * What a learner reads from an error, decided in one place.
 *
 * Hides: that most errors arrive with their code as the first word
 * ("SIGNED_OUT: ..."), possibly behind a transport's own prefix, while the
 * record's carry their words apart from their code, and that a thrown value
 * need not be an Error at all. A caller shows `learnerMessage(e)` and nothing
 * else about a caught error; no other place formats error text.
 * It never returns a code, a stack, or an empty string.
 */
import { toModelError } from "./models/model-error";
import { RecordError } from "./record/context";

const FALLBACK = "Something went wrong.";

/** Any thrown value as plain words: the code (a port's too, such as NOT_FOUND) is dropped. */
export function learnerMessage(e: unknown): string {
  if (e === undefined || e === null) return FALLBACK;
  const text = e instanceof RecordError ? e.words : toModelError(e).message.replace(/^[A-Z][A-Z_]+: /, "");
  return text.trim() || FALLBACK;
}
