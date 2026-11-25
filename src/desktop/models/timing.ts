/**
 * How long one model call took, as the one entry the main process logs for it
 * (the core's call log says its shape), so a slow lesson can be told apart from
 * a slow model, a long prompt, a long reply or a retry. Measuring only: an
 * entry holds names, sizes, counts and times, never any of the prompt or the
 * reply.
 *
 * Hides: the clock arithmetic (a time is milliseconds from the call's start;
 * null where it never happened, such as no text before a timeout). A caller
 * may rely on: `stop()` is the only thing it must call, once, with the outcome
 * and the tokens the provider reported, if it did.
 */
import type { CallLine, CallOutcome } from "../../core/models/call-log";
import type { ProviderId, Tier } from "../../core/port";

export type Outcome = CallOutcome;

export interface CallFacts {
  readonly task: string;
  /** The tier whose model answers, "own" for a task's own model; null when the request did not say. */
  readonly tier: Tier | "own" | null;
  readonly provider: ProviderId;
  readonly model: string;
  /** The size of everything sent, in characters. */
  readonly promptChars: number;
}

/** What a provider counted for one reply; null where it did not say. */
export interface Tokens {
  /** All of the prompt, cached or not. */
  readonly prompt: number | null;
  /** The part of the prompt read from the provider's cache. */
  readonly cached: number | null;
  readonly output: number | null;
}

export const NO_TOKENS: Tokens = { prompt: null, cached: null, output: null };

export interface CallTimer {
  /** The model showed it was at work (thinking or otherwise). */
  activity(): void;
  /** A piece of the reply arrived, of this many characters. */
  text(chars: number): void;
  /** The call ended; returns its entry. */
  stop(outcome: Outcome, tokens?: Tokens): CallLine;
}

/** One call's clock: `now` is milliseconds from any fixed origin. */
export function startTiming(facts: CallFacts, now: () => number): CallTimer {
  const began = now();
  let firstActivity: number | null = null;
  let firstText: number | null = null;
  let output = 0;
  const since = (at: number | null) => (at === null ? null : Math.round(at - began));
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
    stop(outcome, tokens = NO_TOKENS) {
      return {
        ...facts,
        promptTokens: tokens.prompt,
        cachedTokens: tokens.cached,
        outputTokens: tokens.output,
        outputChars: output,
        firstActivityMs: since(firstActivity),
        firstTextMs: since(firstText),
        totalMs: since(now()) ?? 0,
        outcome,
      };
    },
  };
}
