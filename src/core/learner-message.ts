/**
 * What a learner reads from an error, decided in one place. Hides how error text arrives (a code as the first word,
 * the record's words apart from its code, a thrown value that is not an Error). Neither function returns a code in its
 * words, a stack, or an empty string.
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
 * Why work in progress stopped, as its state keeps it: the model's code (so the UI can link NO_MODEL to Settings), or
 * "RECORD".
 */
export interface WorkError {
  readonly code: ModelErrorCode | "RECORD";
  readonly message: string;
}

/** The caller's words for each reason the record may refuse its write. */
export type Refusals = Partial<Record<RecordError["code"], string>>;

/**
 * Any failure of work in progress: a model's as it came; a refusal in `refused`, in those words; anything else as one
 * sentence, never a record message (it names ids) or a system one (it names paths).
 */
export function workError(e: unknown, refused: Refusals = {}): WorkError {
  if (e instanceof ModelError) return { code: e.code, message: e.message };
  const words = e instanceof RecordError ? refused[e.code] : undefined;
  return { code: "RECORD", message: words ?? "Something went wrong while saving, so nothing was changed. Try again." };
}
