/**
 * The question on screen in a study session, as one turn: what may change it,
 * and when. One answer at a time is given to it: a second press while the
 * first is being written would write a second attempt. An answer's later
 * steps (its write, the draft's clearing, the record read again, the model's
 * late grade) can finish after the screen has moved on, to another question,
 * another step or another idea; they must then change nothing on screen.
 *
 * Hides: that the screen's moves are counted, which count a ticket was taken
 * at, and which showing has an answer under way.
 *
 * What a caller may rely on:
 * - a `Ticket` is taken for what is on screen now; after the next `moved()` it
 *   is stale for good (a move is never undone, so a ticket cannot come alive
 *   again when the same question is shown once more);
 * - `answer` runs at most one answer per showing: a press while one is under
 *   way does nothing and resolves at once; the claim ends when the run does,
 *   however it ends (a failed answer can be given again), and a move to
 *   another showing frees its question for an answer at once;
 * - the session says `moved()` whenever it puts another step on screen or ends,
 *   and changes a question on screen only through a live ticket.
 */

/** Taken for the question on screen; `live` while it is still that showing. */
export interface Ticket {
  live(): boolean;
}

export interface Turns {
  /** Another step is on screen, or the session ended: every ticket taken before is stale. */
  moved(): void;
  /** A ticket for what is on screen now, to change it after an await only if it is still there. */
  here(): Ticket;
  /** Gives an answer to the question on screen, unless one is under way to it: `run` writes it and shows what came of it through its ticket. */
  answer(run: (t: Ticket) => Promise<void>): Promise<void>;
}

export function createTurns(): Turns {
  let showing = 0;
  /** The showing an answer is under way to, if one is. */
  let claimed: number | null = null;
  const ticket = (mine: number): Ticket => ({ live: () => showing === mine });
  return {
    moved() {
      showing++;
    },
    here: () => ticket(showing),
    async answer(run) {
      const mine = showing;
      if (claimed === mine) return;
      claimed = mine;
      try {
        await run(ticket(mine));
      } finally {
        if (claimed === mine) claimed = null;
      }
    },
  };
}
