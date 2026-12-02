/**
 * How a sitting ends with its close: what was on screen ends, and what the sitting did is read (learning/sitting.ts
 * `closeOf`) and shown, then read again once the model has graded the typed answers that waited.
 *
 * Callers may rely on: `finish` never throws; a close that could not be read is the page's error, and a second call
 * reads it again; a call while it is being read, or once shown, does nothing.
 */
import { learnerMessage } from "../learner-message";
import { closeOf, type Close } from "../learning/sitting";
import type { Grader } from "./grader";
import type { Study } from "./study";
import type { Running, SittingScreen } from "./sitting-screen";

export interface CloseDeps {
  now(): number;
  study: Pick<Study, "leave">;
  grading: Pick<Grader, "flush">;
}

/** Stop, for the sitting of generation `g`. */
export function createFinish(screen: SittingScreen, deps: CloseDeps): (g: number) => Promise<void> {
  const { live, publish } = screen;
  const closeNow = async (r: Running): Promise<Close> => {
    const got = await screen.read(r);
    if (!got) return { stuck: null, pending: null, moved: [], next: null, practice: [], answered: 0 };
    return closeOf({
      id: r.id,
      state: got.state,
      before: r.before,
      after: got.learning,
      now: deps.now(),
      away: r.away,
    });
  };

  return async (g) => {
    const r = screen.current();
    if (!r || !live(g) || r.closing === "reading" || r.closing === "shown") return;
    const first = r.closing === null;
    r.closing = "reading";
    try {
      if (first) {
        r.item = null;
        publish({ step: { kind: "closing" }, error: null, plan: screen.begun(null) });
        // What was on screen ends; the model's reading starts, and the learner does not wait for it.
        await deps.study.leave();
        if (!live(g)) return;
      } else publish({ error: null });
      const close = await closeNow(r);
      if (!live(g)) return;
      r.closing = "shown";
      publish({ step: { kind: "close", close }, error: null });
    } catch (e) {
      if (!live(g)) return;
      r.closing = "failed";
      publish({ error: learnerMessage(e) });
      return;
    }
    void deps.grading
      .flush(r.space)
      .then(async () => {
        if (!live(g)) return;
        const later = await closeNow(r);
        if (live(g)) publish({ step: { kind: "close", close: later } });
      })
      .catch(() => undefined);
  };
}
