/**
 * The words of one highlight's note box and whether they are saved: highlighting.ts keeps one for each box whose words
 * are not all written, and the box calls `flush` on its pause, on blur and on close, and draws `text()` and `state()`.
 *
 * What a caller may rely on: "saved" only once a save of exactly the words in the box said it succeeded. A save that
 * fails (or throws) leaves them unsaved ("failed" until they are typed over), and the next `flush` tries again. Saves
 * run one at a time, in order, so a slow one cannot land after a newer one. While a save is under way nothing is
 * "saved": it may still change what the note holds (words typed back to the last written ones are written again).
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
