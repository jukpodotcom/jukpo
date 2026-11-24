/**
 * Models: what the rest of the core uses to get a reply from a language
 * model. A section says what it is doing (`task`), how demanding it is
 * (`tier`), and the conversation; it gets text back, whole or piece by piece.
 *
 * Hides: that a tier with no model of its own uses Standard's (the one place
 * that rule lives), that the reply may come from a CLI or a server, and the
 * shape of a failure: every rejection is a `ModelError` with a code, whatever
 * crossed the bridge (the port's errors name their code first: "SIGNED_OUT: ...").
 *
 * A caller may rely on: `ask` never throws, it returns a reply whose `result`
 * rejects; `stop()` is safe at any moment, including before the reply has
 * started; and no provider, key or address is visible here.
 */
import type { ModelRef } from "./types";
import type { ChatMessage, Completion, ModelChoice, ModelErrorCode, ModelsPort, ModelStatus, ProviderId, ProviderPatch, ProviderStatus, Tier, Tiers } from "./port";
import { TIERS } from "./port";

const CODES: readonly ModelErrorCode[] = ["NO_MODEL", "OFF", "NOT_INSTALLED", "SIGNED_OUT", "NEEDS_SETUP", "STOPPED", "TIMEOUT", "INVALID", "FAILED"];

/** A reply that did not come: `code` says what kind, `message` is safe to show the learner. */
export class ModelError extends Error {
  constructor(readonly code: ModelErrorCode, message: string) {
    super(message);
    this.name = "ModelError";
  }
}

/** Any rejection as a `ModelError`: the port names the code first, possibly behind a transport's own prefix. */
export function toModelError(e: unknown): ModelError {
  if (e instanceof ModelError) return e;
  const text = e instanceof Error ? e.message : String(e);
  const found = /(?:^|[\s:'])([A-Z_]+): ([\s\S]*)$/.exec(text);
  const code = CODES.find((c) => c === found?.[1]);
  return code ? new ModelError(code, found?.[2] ?? text) : new ModelError("FAILED", text);
}

export interface AskOptions {
  /** Ask for one JSON value and nothing else. The text comes back as written; parsing it is the caller's. */
  readonly json?: boolean;
  /** Each piece of the reply as it is written. */
  readonly onText?: (text: string) => void;
  /** What the model is doing before and while it writes (thinking, writing, and the seconds so far); no content. */
  readonly onStatus?: (status: ModelStatus) => void;
}

/** A reply from a model on another provider than the one named, if any tier has one. */
export interface ElsewhereReply {
  readonly result: Promise<{ readonly text: string; readonly independent: boolean; readonly by: ModelRef }>;
  stop(): void;
}

export interface Models {
  /** One reply from the model of `tier` (Standard's if that tier has none). */
  ask(task: string, tier: Tier, system: string, messages: readonly ChatMessage[], options?: AskOptions): Completion;
  /** The model that answers `tier` (Standard's if that tier has none), as the record names a model; null if none is chosen. */
  modelOf(tier: Tier): Promise<ModelRef | null>;
  /**
   * One reply from a tier whose model is on a different provider than `notProvider` (`tier` itself first, then the others), so a
   * check is not made by the one that wrote. If no tier has one, Standard answers and `independent` is false.
   */
  askElsewhere(task: string, tier: Tier, notProvider: ModelRef["provider"], system: string, messages: readonly ChatMessage[], options?: AskOptions): ElsewhereReply;
  providers(check?: boolean): Promise<ProviderStatus[]>;
  setProvider(id: ProviderId, patch: ProviderPatch): Promise<void>;
  signIn(id: Exclude<ProviderId, "openai">): Promise<void>;
  tiers(): Promise<Tiers>;
  setTier(tier: Tier, choice: ModelChoice | null): Promise<void>;
}

const guard = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (e) {
    throw toModelError(e);
  }
};

/** How the record names a provider (the port's `claude` is the record's `claude-code`). */
const refOf = (choice: ModelChoice): ModelRef => ({ provider: choice.provider === "claude" ? "claude-code" : choice.provider, model: choice.model });

export function createModels(port: ModelsPort): Models {
  const modelOf = (tiers: Tiers, tier: Tier): ModelRef | null => {
    const choice = tiers[tier] ?? tiers.standard;
    return choice ? refOf(choice) : null;
  };
  const ask: Models["ask"] = (task, tier, system, messages, options = {}) => {
    let stopped = false;
    let inner: Completion | null = null;
    const result = guard(async () => {
      const tiers = await port.tiers();
      const use: Tier = tiers[tier] ? tier : "standard";
      if (!tiers[use]) throw new ModelError("NO_MODEL", "No model is chosen yet: pick one for the Standard tier.");
      if (stopped) throw new ModelError("STOPPED", "Stopped.");
      inner = port.complete({ tier: use, system, messages, task, ...(options.json ? { json: true } : {}) }, (text) => options.onText?.(text), (status) => options.onStatus?.(status));
      return inner.result;
    });
    // A reply nobody awaits (stopped, then forgotten) must not be an unhandled rejection.
    result.catch(() => undefined);
    return {
      result,
      stop() {
        stopped = true;
        inner?.stop();
      },
    };
  };
  return {
    ask,
    askElsewhere(task, tier, notProvider, system, messages, options) {
      let stopped = false;
      let inner: Completion | null = null;
      const result = guard(async () => {
        const tiers = await port.tiers();
        const elsewhere = [tier, ...TIERS.filter((t) => t !== tier)].find((t) => {
          const choice = tiers[t];
          return choice !== null && refOf(choice).provider !== notProvider;
        });
        const use: Tier = elsewhere ?? "standard";
        const by = modelOf(tiers, use);
        if (!by) throw new ModelError("NO_MODEL", "No model is chosen yet: pick one for the Standard tier.");
        if (stopped) throw new ModelError("STOPPED", "Stopped.");
        inner = ask(task, use, system, messages, options);
        return { text: await inner.result, independent: elsewhere !== undefined, by };
      });
      result.catch(() => undefined);
      return {
        result,
        stop() {
          stopped = true;
          inner?.stop();
        },
      };
    },
    providers: (check) => guard(() => port.providers(check)),
    setProvider: (id, patch) => guard(() => port.setProvider(id, patch)),
    signIn: (id) => guard(() => port.signIn(id)),
    modelOf: (tier) => guard(async () => modelOf(await port.tiers(), tier)),
    tiers: () => guard(() => port.tiers()),
    setTier: (tier, choice) => guard(() => port.setTier(tier, choice)),
  };
}
