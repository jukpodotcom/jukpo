/**
 * What every provider module (claude, codex, antigravity, openai) offers the
 * adapter, so the adapter treats them alike: how it stands, how to sign in,
 * and one reply. Stopping and the deadline are one `AbortSignal` per call,
 * whose `reason` is the `Fault` to reject with; a provider that sees it abort
 * ends its process or connection and rejects with that reason.
 *
 * Also here, because two or more providers share them: how a conversation
 * becomes the one prompt a CLI takes, the rules added to a system prompt, and
 * what a plan's provider says when its CLI is not on this computer.
 */
import { GUIDES } from "../../core/models/providers";
import type { ChatMessage, ModelInfo, PlanId, UsageFact, UsageWindow } from "../../core/port";
import { Fault } from "./fault";

/** A plan's CLI is not on this computer: its name and install guide, as Settings shows them. */
export function notInstalled(plan: PlanId): Fault {
  const cli = GUIDES[plan].cli;
  return new Fault("NOT_INSTALLED", `${cli.name} is not installed. Install it from ${cli.guide}, then check again.`);
}

/**
 * A word a provider reports about its plan, made safe to lay out: trimmed, no control characters, at most `max`
 * characters; null if nothing is left.
 */
export function cleanWord(x: unknown, max = 40): string | null {
  if (typeof x !== "string") return null;
  const kept = x
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
  return kept === "" ? null : kept;
}

/** The longest a reset may lie ahead and be believed (a month); a later one is not shown. */
const RESET_HORIZON = 31 * 86_400_000;

/**
 * A window as a provider gave it, made safe: whole minutes, a percent within 0–100, a reset within a month of `now`, a
 * short scope.
 */
export function cleanWindow(
  w: { minutes: unknown; scope: unknown; usedPercent: number; resetsAt: number | null },
  now = Date.now(),
): UsageWindow {
  const minutes =
    typeof w.minutes === "number" && Number.isFinite(w.minutes) && w.minutes >= 1 ? Math.round(w.minutes) : null;
  const resetsAt =
    w.resetsAt !== null &&
    Number.isFinite(w.resetsAt) &&
    w.resetsAt - now <= RESET_HORIZON &&
    w.resetsAt > now - RESET_HORIZON
      ? w.resetsAt
      : null;
  return { minutes, scope: cleanWord(w.scope), usedPercent: Math.min(100, Math.max(0, w.usedPercent)), resetsAt };
}

/** What a provider says about its plan: its name, its limits (null if none), and other facts. */
export interface PlanReading {
  readonly plan: string | null;
  readonly windows: readonly UsageWindow[] | null;
  readonly facts: readonly UsageFact[];
}
import type { Launcher } from "./launcher";
import type { OpenUrl } from "./openurl";
import type { Tokens } from "./timing";

/** What asking a provider how it stands found; the adapter maps it to the port's state. */
export interface Standing {
  readonly state: "available" | "not-installed" | "signed-out" | "needs-setup" | "error";
  readonly models: readonly ModelInfo[];
  readonly account: string | null;
  readonly detail: string | null;
}

export interface Job {
  readonly model: string;
  readonly system: string;
  readonly messages: readonly ChatMessage[];
  readonly json: boolean;
}

/**
 * Proof that a reply is still coming though no text has: the model is "thinking" (reasoning, in whatever words the
 * provider reports it) or "working" (anything else it does before and between pieces of the reply). It carries no
 * content: thought text is never the reply and is never kept. A thinking chunk may come with its own text
 * (`onActivity`'s second argument) for the adapter to show if the learner allows it; no provider decides that.
 */
export type Activity = "thinking" | "working";

export interface Provider {
  /** How it stands now; never rejects for a provider's own trouble (that is `error`), only for the signal. */
  status(signal: AbortSignal): Promise<Standing>;
  /** Runs the provider's own sign-in; resolves when signed in. */
  signIn(signal: AbortSignal): Promise<void>;
  /**
   * One reply, each piece to `onText`. Rejects with a `Fault`. `onActivity` is called for each sign of progress that is
   * not reply text (a thinking chunk, with its text if it has any; a tool call, a plan), so a model that thinks for
   * minutes before it writes is not taken for dead. Resolves with the tokens the provider counted for the reply where
   * it says them (for the call log; never shown to the learner).
   */
  stream(
    job: Job,
    onText: (text: string) => void,
    signal: AbortSignal,
    onActivity?: (kind: Activity, thought?: string) => void,
    onPlan?: (windows: readonly UsageWindow[]) => void,
  ): Promise<Tokens | void>;
  /**
   * The plan's limits as the provider reports them, read without sending a prompt; null when it says there are none
   * (signed out, an API key, no such plan, a CLI that does not know the request). Absent for a provider that has no way
   * to say. Rejects when it could not be read (no answer, a process that died, the signal): that is not "none".
   *
   * (`stream`'s `onPlan` hears the limits a provider reports during a reply, where it does: a reading for free.)
   */
  usage?(signal: AbortSignal): Promise<PlanReading | null>;
}

/** What the provider modules are given. */
export interface Environment {
  readonly launcher: Launcher;
  /** The CLI's executable, or null. */
  find(cli: "claude" | "codex" | "agy"): string | null;
  /** An empty folder of Jukpo's own, for a CLI to work in. */
  workFolder(): Promise<string>;
  /** A folder for short-lived files (a system prompt), created fresh. */
  scratchFolder(): Promise<string>;
  openUrl: OpenUrl;
  fetch: typeof fetch;
  /** The app's version, for a protocol's hello. */
  readonly version: string;
}

/**
 * The conversation as one prompt: a single message as it is, an exchange as a transcript ending with the latest
 * message.
 */
export function transcript(messages: readonly ChatMessage[]): string {
  const [only] = messages;
  if (messages.length === 1 && only) return only.content;
  return messages.map((m) => `${m.role === "user" ? "User" : "Assistant"}:\n${m.content}`).join("\n\n");
}

/** Said before Jukpo's own system prompt to a coding agent that must here only write. */
const TEXT_ONLY =
  "You are answering inside Jukpo, a learning app, as its language model. " +
  "Reply with text only: never call a tool, never write a file, a plan or an " +
  "artifact, never run a command, never ask for review. Follow the " +
  "instructions below exactly.";

const JSON_ONLY = "Reply with one JSON value and nothing else: no prose before or after it and no code fence.";

/**
 * The system prompt a provider is given: `system`, with the JSON rule when asked, and for a coding agent the text-only
 * rule before it.
 */
export function systemPrompt(system: string, options: { json: boolean; textOnly: boolean }): string {
  return [options.textOnly ? TEXT_ONLY : "", system.trim(), options.json ? JSON_ONLY : ""]
    .filter((part) => part !== "")
    .join("\n\n");
}

/** `work`, but rejecting with the signal's reason the moment it aborts. */
export function whileLive<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  if (signal.aborted) {
    work.catch(() => undefined); // its outcome no longer matters
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/** A count a provider reported: a whole number of tokens, or null for anything else. */
export const tokenCount = (x: unknown): number | null =>
  typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : null;
