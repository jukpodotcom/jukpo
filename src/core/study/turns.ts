/**
 * The question on screen in a study session, as one turn, so late steps of an answer (write, draft clearing, late
 * grade) change nothing once the screen has moved on. A `Ticket` is stale for good after the next `moved()`; `answer`
 * runs at most one answer per showing and stage, and once it `wrote`, that stage stays claimed even if what follows
 * fails. The session says `moved()` whenever it puts another step on screen or ends.
 */

/** Taken for the question on screen; `live` while it is still that showing. */
export interface Ticket {
  live(): boolean;
}

/** An answer's ticket, which also says when the answer is in the record. */
interface Claim extends Ticket {
  /** The answer (or the marks) is written: this showing is never answered again. */
  wrote(): void;
}

export interface Turns {
  /** Another step is on screen, or the session ended: every ticket taken before is stale. */
  moved(): void;
  /** A ticket for what is on screen now, to change it after an await only if it is still there. */
  here(): Ticket;
  /**
   * Gives an answer to `stage` of the question on screen, unless one is under way or written: `run` writes it and shows
   * what came of it through its claim.
   */
  answer(stage: "asking" | "marking", run: (t: Claim) => Promise<void>): Promise<void>;
}

export function createTurns(): Turns {
  let showing = 0;
  /** The stages of the showing on screen with an answer under way or written. */
  let claimed = new Set<string>();
  const ticket = (mine: number): Ticket => ({ live: () => showing === mine });
  return {
    moved() {
      showing++;
      claimed = new Set();
    },
    here: () => ticket(showing),
    async answer(stage, run) {
      if (claimed.has(stage)) return;
      const mine = claimed;
      mine.add(stage);
      let written = false;
      try {
        await run({ ...ticket(showing), wrote: () => void (written = true) });
      } finally {
        if (!written) mine.delete(stage);
      }
    },
  };
}
