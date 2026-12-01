/**
 * When the words in a note box are written, and whether what is in the box is saved: the box calls `flush` on its
 * pause, on blur and on close, and draws `state()`.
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
  /** Writes the words now with `save` (which says whether it wrote), if they are not saved; resolves when this and every save before it are done. */
  flush(save: (text: string) => Promise<boolean>): Promise<void>;
  state(): SaveState;
}

/** `changed` is called whenever `state()` may have moved. */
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
