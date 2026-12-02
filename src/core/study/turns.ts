/**
 * The question on screen in a study session, as one turn: what may change it,
 * and when. One answer at a time is given to it: a second press while the
 * first is being written would write a second attempt. An answer's later
 * steps (its write, the draft's clearing, the record read again, the model's
 * late grade) can finish after the screen has moved on, to another question,
 * another step or another idea; they must then change nothing on screen.
 *
 * Hides: that the screen's moves are counted, which count a ticket was taken
 * at, and which stages of the showing are answered or under way.
 *
 * What a caller may rely on:
 * - a `Ticket` is taken for what is on screen now; after the next `moved()` it
 *   is stale for good (a move is never undone, so a ticket cannot come alive
 *   again when the same question is shown once more);
 * - `answer` runs at most one answer per showing and stage (a typed answer is
 *   sent, then marked: two stages): a press while one is under way does
 *   nothing and resolves at once. Once the run says it `wrote`, that stage of
 *   the showing stays claimed for good, even if what follows fails: what the
 *   record holds is never given twice. An answer that failed before it was
 *   written can be given again. A move to another showing frees its question
 *   for an answer at once;
 * - the session says `moved()` whenever it puts another step on screen or ends,
 *   and changes a question on screen only through a live ticket.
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
