/**
 * The words of one highlight's note box and whether they are saved; the box calls `flush` on its pause, on blur and
 * on close.
 *
 * "saved" means a save of exactly the words in the box succeeded. A failed or thrown save leaves them unsaved, and the
 * next `flush` tries again. Saves run one at a time, in order, so a slow one cannot land after a newer one.
 */
export type SaveState = "saved" | "pending" | "failed";

export interface NoteSaver {
  /** The box's words now. */
  type(text: string): void;
  /** The words last typed (at first, those it was made with). */
  text(): string;
  /**
   * Writes the words now with `save` (which says whether it wrote), if they are not saved; resolves when this and every
   * save before it are done.
   */
  flush(save: (text: string) => Promise<boolean>): Promise<void>;
  state(): SaveState;
}

/** `initial`: the words the note holds now. `changed` is called whenever `text()` or `state()` may have moved. */
export function noteSaver(initial: string, changed: () => void): NoteSaver {
  let latest = initial;
  let written = initial;
  let failed: string | null = null;
  let underWay = 0;
  let queue = Promise.resolve();
  return {
    type(text) {
      latest = text;
      changed();
    },
    text: () => latest,
    flush(save) {
      underWay++;
      changed();
      queue = queue.then(async () => {
        const now = latest;
        const ok = now === written || (await save(now).catch(() => false));
        if (ok) {
          written = now;
          failed = null;
        } else failed = now;
        underWay--;
        changed();
      });
      return queue;
    },
    state: () => (latest === written && underWay === 0 ? "saved" : latest === failed ? "failed" : "pending"),
  };
}
