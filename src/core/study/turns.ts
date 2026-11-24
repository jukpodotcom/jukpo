/**
 * The question on screen in a study session, as one turn: what may change it,
 * and when. An answer's later steps (its write, the draft's clearing, the
 * record read again, the model's late grade) can finish after the screen has
 * moved on, to another question, another step or another idea; they must then
 * change nothing on screen.
 *
 * Hides: that the screen's moves are counted, and which count a ticket was
 * taken at.
 *
 * What a caller may rely on:
 * - a `Ticket` is taken for what is on screen now; after the next `moved()` it
 *   is stale for good (a move is never undone, so a ticket cannot come alive
 *   again when the same question is shown once more);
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
}

export function createTurns(): Turns {
  let showing = 0;
  const ticket = (mine: number): Ticket => ({ live: () => showing === mine });
  return {
    moved() {
      showing++;
    },
    here: () => ticket(showing),
  };
}
