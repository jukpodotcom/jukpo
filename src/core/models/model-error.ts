/**
 * A reply that did not come, as one error type with a code. Its own module so
 * that the prompt modules (which refuse replies) and models.ts (which the task
 * table feeds) do not import each other.
 */
import type { ModelErrorCode } from "../port";

const CODES: readonly ModelErrorCode[] = ["NO_MODEL", "OFF", "NOT_INSTALLED", "SIGNED_OUT", "NEEDS_SETUP", "STOPPED", "TIMEOUT", "INVALID", "FAILED"];

/** A reply that did not come: `code` says what kind, `message` is safe to show the learner. */
export class ModelError extends Error {
  constructor(readonly code: ModelErrorCode, message: string) {
    super(message);
    this.name = "ModelError";
  }
}

/** Any rejection as a `ModelError`: the port names the code first, possibly behind a transport's own prefix. */
export function toModelError(e: unknown): ModelError {
  if (e instanceof ModelError) return e;
  const text = e instanceof Error ? e.message : String(e);
  const found = /(?:^|[\s:'])([A-Z_]+): ([\s\S]*)$/.exec(text);
  const code = CODES.find((c) => c === found?.[1]);
  return code ? new ModelError(code, found?.[2] ?? text) : new ModelError("FAILED", text);
}
