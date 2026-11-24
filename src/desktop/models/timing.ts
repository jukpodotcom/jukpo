/**
 * How long one model call took, as the one line the main process logs for it,
 * so a slow lesson can be told apart from a slow model, a long prompt or a
 * retry. Measuring only: a line holds names, sizes and times, never any of the
 * prompt or the reply.
 *
 * Hides: the line's shape and the clock arithmetic (a time is milliseconds
 * from the call's start; "-" where it never happened, such as no text before a
 * timeout). A caller may rely on: `stop()` is the only thing it must call, once,
 * with the outcome.
 */
import type { ProviderId, Tier } from "../../core/port";

export type Outcome = "ok" | "invalid" | "timeout" | "stopped" | "error";

export interface CallFacts {
  readonly task: string;
  readonly provider: ProviderId;
  readonly model: string;
  readonly tier: Tier;
  /** The size of everything sent, in characters. */
  readonly promptChars: number;
}

export interface CallTimer {
  /** The model showed it was at work (thinking or otherwise). */
  activity(): void;
  /** A piece of the reply arrived, of this many characters. */
  text(chars: number): void;
  /** The call ended; returns its line. */
  stop(outcome: Outcome): string;
}

/** One call's clock: `now` is milliseconds from any fixed origin. */
export function startTiming(facts: CallFacts, now: () => number): CallTimer {
  const began = now();
  let firstActivity: number | null = null;
  let firstText: number | null = null;
  let output = 0;
  const since = (at: number | null) => (at === null ? "-" : String(Math.round(at - began)));
  return {
    activity() {
      firstActivity ??= now();
    },
    text(chars) {
      const at = now();
      firstActivity ??= at; // text is activity too
      firstText ??= at;
      output += chars;
    },
    stop(outcome) {
      const parts = [
        `task=${facts.task}`, `provider=${facts.provider}`, `model=${facts.model}`, `tier=${facts.tier}`, `prompt=${facts.promptChars}`,
        `first-activity-ms=${since(firstActivity)}`, `first-text-ms=${since(firstText)}`, `total-ms=${since(now())}`, `output=${output}`, `outcome=${outcome}`,
      ];
      return `model call ${parts.join(" ")}`;
    },
  };
}
