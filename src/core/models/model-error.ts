/**
 * A reply that did not come, as one error type with a code. Its own module so the prompt modules and models.ts do not
 * import each other.
 */
import { MODEL_ERROR_CODES, type ModelErrorCode } from "../port";

/**
 * A reply a task's checks refused (`AskOptions.read`): `why` is the sentence for the learner, `reason` the stable name
 * its caller recovers by. Its own type, so no value a reply is read as can be taken for a refusal.
 */
export class Refusal {
  constructor(
    readonly why: string,
    readonly reason: string | null = null,
  ) {}
}

/**
 * A reply that did not come: `code` says what kind, `message` is safe to show the learner. `reason` is a `Refusal`'s,
 * never shown.
 */
export class ModelError extends Error {
  constructor(
    readonly code: ModelErrorCode,
    message: string,
    readonly reason: string | null = null,
  ) {
    super(message);
    this.name = "ModelError";
  }
}

/** Any rejection as a `ModelError`: the port names the code first, possibly behind a transport's own prefix. */
export function toModelError(e: unknown): ModelError {
  if (e instanceof ModelError) return e;
  const text = e instanceof Error ? e.message : String(e);
  const found = /(?:^|[\s:'])([A-Z_]+): ([\s\S]*)$/.exec(text);
  const code = MODEL_ERROR_CODES.find((c) => c === found?.[1]);
  return code ? new ModelError(code, found?.[2] ?? text) : new ModelError("FAILED", text);
}

/** What `run` brings, with any rejection as a `ModelError`: what every models/ operation rejects with. */
export async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw toModelError(e);
  }
}

/** Whether a code means no model will answer until the learner changes Settings › Model. Every code is decided here. */
const IN_SETTINGS: Readonly<Record<ModelErrorCode, boolean>> = {
  NO_MODEL: true,
  OFF: true,
  NOT_INSTALLED: true,
  SIGNED_OUT: true,
  NEEDS_SETUP: true,
  STOPPED: false,
  TIMEOUT: false,
  INVALID: false,
  FAILED: false,
};

/** Whether a work error's code (a model's, or the record's own) is one Settings › Model can fix. */
export const fixedInSettings = (code: string): boolean => {
  const known = MODEL_ERROR_CODES.find((c) => c === code);
  return known !== undefined && IN_SETTINGS[known];
};
