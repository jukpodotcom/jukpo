/**
 * What a learner reads from an error, decided in one place.
 *
 * Hides: that most errors arrive with their code as the first word
 * ("SIGNED_OUT: ..."), possibly behind a transport's own prefix, while the
 * record's carry their words apart from their code, and that a thrown value
 * need not be an Error at all. A caller shows `learnerMessage(e)` and nothing
 * else about a caught error, or, for work in progress that keeps its failure
 * in its state, `workError(e, …)`; no other place formats error text.
 * Neither returns a code in its words, a stack, or an empty string.
 */
import { ModelError, toModelError } from "./models/model-error";
import type { ModelErrorCode } from "./port";
import { RecordError } from "./record/context";

const FALLBACK = "Something went wrong.";

/** Any thrown value as plain words: the code (a port's too, such as NOT_FOUND) is dropped. */
export function learnerMessage(e: unknown): string {
  if (e === undefined || e === null) return FALLBACK;
  const text = e instanceof RecordError ? e.words : toModelError(e).message.replace(/^[A-Z][A-Z_]+: /, "");
  return text.trim() || FALLBACK;
}

/**
 * Why work in progress (a draft, a split, a lesson) stopped, as its state keeps it: the model's code, so the UI can
 * link NO_MODEL to Settings › Model, or "RECORD" for a write that did not happen.
 */
export interface WorkError {
  readonly code: ModelErrorCode | "RECORD";
  readonly message: string;
}

/**
 * What the record says when it refuses a write, in the caller's words for what it was writing (by the refusal's code).
 */
export type Refusals = Partial<Record<RecordError["code"], string>>;

/**
 * Any failure of work in progress: a model's as it came (its code and its message, which is the learner's to read); a
 * write the record refused for a reason in `refused`, in those words; anything else (another refusal, a disk that is
 * full) as one sentence, never a record message (it names ids) or a system one (it names paths).
 */
export function workError(e: unknown, refused: Refusals = {}): WorkError {
  if (e instanceof ModelError) return { code: e.code, message: e.message };
  const words = e instanceof RecordError ? refused[e.code] : undefined;
  return { code: "RECORD", message: words ?? "Something went wrong while saving, so nothing was changed. Try again." };
}
