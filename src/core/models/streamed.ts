/**
 * One streamed reply for a task, as the work that asks for it (drafting/, teaching/) uses it: what the reply shows so
 * far, its status while it comes, and the value the task's checks read from it, with the model that wrote it.
 *
 * Hides: that the pieces are gathered into the text so far, that a preview is told only when it changed (compared as
 * JSON), and that nothing is told once the result has settled. Whether one JSON value is asked for is the task row's
 * (models.ts).
 *
 * What a caller may rely on: `result` resolves with the value `read` accepted and `by`, the model that answered this
 * very call, or rejects with a `ModelError` (INVALID with the `Refusal`'s sentence and reason, when `read` refuses the
 * reply); `stop()` is safe at any moment.
 */
import type { ChatMessage, ModelStatus } from "../port";
import type { ModelRef } from "../types";
import type { AskOptions, Asking, Refusal } from "./models";
import type { About, SystemPrompt, TaskId } from "./tasks";

/** A reply under way, with the model that wrote it. */
export interface Streamed<T> {
  readonly result: Promise<{ readonly value: T; readonly by: ModelRef }>;
  stop(): void;
}

export interface StreamedOptions<T, P> {
  /** What the call is for, for the model work feed. */
  readonly about: About;
  /** The task's checks on the whole reply: the value, or a `Refusal` saying why it was refused (`AskOptions.read`). */
  readonly read: (text: string, by: ModelRef) => T | Refusal;
  /** What the text so far shows (`of`), and who is told it (`show`): only when it changed. */
  readonly preview?: { readonly of: (soFar: string) => P; readonly show: (partial: P) => void };
  readonly onStatus?: (status: ModelStatus) => void;
  readonly work?: AskOptions["work"];
  readonly progress?: AskOptions["progress"];
}

export function streamed<T, P = never>(
  models: Asking,
  task: TaskId,
  request: { readonly system: SystemPrompt; readonly messages: readonly ChatMessage[] },
  options: StreamedOptions<T, P>,
): Streamed<T> {
  const { preview, onStatus, work, progress } = options;
  let text = "";
  let last = "";
  let settled = false;
  const reply = models.ask(task, request.system, request.messages, {
    about: options.about,
    read: options.read,
    ...(work ? { work } : {}),
    ...(progress ? { progress } : {}),
    ...(onStatus ? { onStatus: (status: ModelStatus) => !settled && onStatus(status) } : {}),
    onText: (piece) => {
      text += piece;
      if (!preview || settled) return;
      const partial = preview.of(text);
      const key = JSON.stringify(partial);
      if (key === last) return;
      last = key;
      preview.show(partial);
    },
  });
  void reply.result.then(
    () => (settled = true),
    () => (settled = true),
  );
  return reply;
}
