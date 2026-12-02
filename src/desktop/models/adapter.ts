/**
 * The models/ folder is the models port in the main process: one module per
 * provider (claude, codex, antigravity, openai) behind `Provider` (provider.ts),
 * put behind the port by this module; how children are started and ended
 * (launcher, executables, jsonrpc, openurl), what is kept on disk (store), how
 * it fails (fault), thoughts and timing, the bridge's side of a reply
 * (replies.ts), and the fakes its tests use. Nothing here is the renderer's.
 *
 * The desktop adapter's models port: the one object main.ts hands to the
 * bridge, which puts the four providers behind the core's `ModelsPort`.
 *
 * Hides: which provider module answers (claude, codex, antigravity, openai
 * behind one `Provider` interface), the settings and key store, the folder
 * the CLIs work in (an empty one of Jukpo's own inside the device folder, which
 * the renderer cannot reach), the last answer each provider gave about how it
 * stands (kept until the next check; a reply that finds a provider signed out
 * updates it), and one deadline per call: a reply, a check and a sign-in each
 * get one `AbortSignal` that both `stop()` and the clock abort, with a `Fault`
 * as the reason, so every provider ends its process the same way.
 *
 * A caller may rely on: nothing here takes a command, a path or a URL from
 * the renderer (an address is validated and kept, then used only by this
 * module); every rejection is a `Fault` ("CODE: message") with no absolute
 * path; the API key is never returned; `shutdown()` ends every process.
 *
 * Shutting down: every piece of provider work (a reply, a check, a sign-in, a
 * usage reading) is admitted through `admit`, which keeps its controller so
 * `shutdown()` aborts it. Once shutdown has begun the controller is made
 * already aborted, so the work is refused (STOPPED: "Jukpo is closing.")
 * before any provider is asked; the launcher, closed by its `killAll`, starts
 * nothing either.
 *
 * Also hides how a reply's liveness is judged: text and any activity a
 * provider reports (thinking, tool calls) restart the idle wait, while the
 * total limit counts from the start whatever happens, and a thought is never
 * the reply. It reports a coarse status (thinking, working, writing, and the
 * seconds so far) and logs one entry per call (task, tier, sizes, the tokens the
 * provider counted, times; no content) to the call log.
 *
 * Plan usage: what each provider in use (the core names them) reports about
 * its plan's limits, read with no prompt (`Provider.usage`) and kept. A reading
 * is used as it is for `USAGE_FRESH`; it is read again once a reply on that
 * provider has ended and the reading is older than `USAGE_AFTER_REPLY`, unless
 * the reply itself carried the limits (Codex says them during a turn), and at
 * once when asked, but never twice within `USAGE_FLOOR`. A read that fails keeps
 * the last good reading and is not tried again for `USAGE_BACKOFF`: a failure
 * is never shown as "not reported". Due readings are awaited so the caller
 * receives the refreshed values. A provider found signed out, not installed,
 * or off is not asked.
 *
 * Thoughts: a provider's thinking text is passed on with the status, as the last few thousand characters, only when the
 * learner allows it (Settings › Model, per device) and the request does (`thoughts`, from the task's row; thoughts.ts).
 * It is read once, as the call begins, never stored or logged, and forgotten when the call ends.
 *
 * The bridge's side of a reply (which window asked for which, and ending a window's replies when it goes) is
 * replies.ts.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  PROVIDER_IDS,
  TIERS,
  isModelId,
  isPlan,
  type CompleteRequest,
  type Completion,
  type ModelChoice,
  type ModelsPort,
  type ModelStatus,
  type PlanId,
  type ProviderId,
  type ProviderPatch,
  type ProviderStatus,
  type ProviderUsage,
  type Tier,
  type Tiers,
  type UsageWindow,
} from "../../core/port";
import type { CallLine } from "../../core/models/call-log";
import { providerName } from "../../core/models/providers";
import { createAntigravity } from "./antigravity";
import { createClaude } from "./claude";
import { createCodex } from "./codex";
import { findExecutable } from "./executables";
import { Fault } from "./fault";
import { createLauncher, type Launcher } from "./launcher";
import { createOpener, type OpenUrl } from "./openurl";
import { createOpenAI } from "./openai";
import type { Environment, PlanReading, Provider, Standing } from "./provider";
import { checkedBaseUrl, createStore, originOf } from "./store";
import { createThoughts, type Thoughts } from "./thoughts";
import { NO_TOKENS, startTiming, type Outcome, type Tokens } from "./timing";

export interface Limits {
  /** One reply, start to end. */
  readonly reply: number;
  /** Asking how a provider stands. */
  readonly check: number;
  /** Signing in, which waits for the person in the browser. */
  readonly signIn: number;
  /** The most text one reply may have, in characters; past it the reply is stopped and fails. */
  readonly maxReply: number;
  /** A reply that has said nothing for this long is stopped; each piece of text starts the wait again. */
  readonly idle: number;
}

export interface AdapterOptions {
  /** The device folder (absolute). */
  readonly device: string;
  readonly home: string;
  readonly platform: string;
  readonly version: string;
  /** The process environment: PATH, and OPENAI_API_KEY. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly limits?: Partial<Limits>;
  /** Seams for tests. */
  readonly launcher?: Launcher;
  readonly fetch?: typeof fetch;
  readonly openUrl?: OpenUrl;
  readonly providers?: Partial<Record<ProviderId, Provider>>;
  /** Where each call's entry goes (the device's call log); nowhere if absent. */
  readonly log?: (call: CallLine) => void;
  /** Milliseconds from a fixed origin, for timing. */
  readonly now?: () => number;
  /** Milliseconds since the Unix epoch, for when a usage reading was made. */
  readonly epoch?: () => number;
}

export interface ModelsAdapter extends ModelsPort {
  /**
   * Ends every reply and process still running; resolves when they have gone (or after a short cap, having insisted).
   */
  shutdown(): Promise<void>;
}

const MINUTE = 60_000;
/** How long thought text waits to be sent, so a burst of chunks is one message. */
const THOUGHT_DELAY = 150;
/** How long a usage reading is used as it is. */
export const USAGE_FRESH = 10 * MINUTE;
/** After a reply on a provider, its usage is read again if the reading is older than this. */
export const USAGE_AFTER_REPLY = 5 * MINUTE;
/** The least time between two reads of one provider, however often Refresh is pressed. */
export const USAGE_FLOOR = 30_000;
/** After a read that failed, the time before that provider is read again. */
export const USAGE_BACKOFF = MINUTE;
const DEFAULT_LIMITS: Limits = {
  reply: 6 * MINUTE,
  check: 30_000,
  signIn: 5 * MINUTE,
  maxReply: 2_000_000,
  idle: 90_000,
};

/**
 * A reading's windows with those a reply reported put in place of the same window (length and scope), the rest kept.
 */
export function mergeWindows(kept: readonly UsageWindow[] | null, said: readonly UsageWindow[]): UsageWindow[] {
  const key = (w: UsageWindow) => `${w.minutes}|${w.scope}`;
  const fresh = new Map(said.map((w) => [key(w), w]));
  const merged = (kept ?? []).map((w) => fresh.get(key(w)) ?? w);
  for (const w of said) if (!(kept ?? []).some((k) => key(k) === key(w))) merged.push(w);
  return merged;
}

/** How a call that rejected with `e` is told in the log. */
function outcomeOf(e: unknown): Outcome {
  const code = e instanceof Fault ? e.code : null;
  return code === "STOPPED" ? "stopped" : code === "TIMEOUT" ? "timeout" : code === "INVALID" ? "invalid" : "error";
}

/** An `AbortController` that aborts itself with `timeout` after `ms`. */
function deadline(ms: number, timeout: Fault): { controller: AbortController; done(): void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(timeout), ms);
  return { controller, done: () => clearTimeout(timer) };
}

const seconds = (ms: number) => (ms >= 1000 ? `${Math.round(ms / 1000)} seconds` : `${ms} ms`);

export function createModelsAdapter(options: AdapterOptions): ModelsAdapter {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const launcher =
    options.launcher ??
    createLauncher(undefined, {
      platform: options.platform,
      env: options.env,
      home: options.home,
    });
  const store = createStore(options.device, options.env);
  const folder = (name: string) => async () => {
    const path = join(options.device, name);
    await mkdir(path, { recursive: true });
    return path;
  };
  const env: Environment = {
    launcher,
    find: (cli) =>
      findExecutable(cli, { path: options.env["PATH"] ?? "", home: options.home, platform: options.platform }),
    workFolder: folder("models-work"),
    scratchFolder: folder("models-scratch"),
    openUrl: options.openUrl ?? createOpener(options.platform),
    fetch: options.fetch ?? globalThis.fetch,
    version: options.version,
  };
  const providers: Record<ProviderId, Provider> = {
    claude: createClaude(env),
    codex: createCodex(env),
    antigravity: createAntigravity(env),
    openai: createOpenAI(env, async () => {
      const { baseUrl } = await store.settings();
      return { baseUrl, key: await store.key(originOf(baseUrl)) };
    }),
    ...options.providers,
  };

  /** What each provider last said about how it stands; absent means not asked yet. */
  const found = new Map<ProviderId, Standing | "checking">();
  /**
   * Each provider's settings generation: a check that began under an earlier one is not kept, as what it found no
   * longer holds.
   */
  const generation = new Map<ProviderId, number>();
  const forget = (id: ProviderId) => {
    generation.set(id, (generation.get(id) ?? 0) + 1);
    found.delete(id);
  };
  let checking: Promise<void> | null = null;
  /** The controllers of the provider work under way, all aborted by `shutdown`, after which no work is admitted. */
  const active = new Set<AbortController>();
  let closing = false;

  /**
   * A deadline of `ms` for one piece of provider work, kept in `active` until `done`. Once shutdown has begun it is
   * aborted from the start, so a caller that checks its signal before asking a provider is refused, having asked
   * nothing.
   */
  function admit(ms: number, timeout: Fault): { controller: AbortController; done(): void } {
    const { controller, done } = deadline(ms, timeout);
    if (closing) controller.abort(new Fault("STOPPED", "Jukpo is closing."));
    active.add(controller);
    return {
      controller,
      done: () => {
        done();
        active.delete(controller);
      },
    };
  }
  /** Sign-ins under way: a second call for the same provider gets the one running, not a second browser flow. */
  const signingIn = new Map<PlanId, Promise<void>>();
  const epoch = options.epoch ?? (() => Date.now());
  /** The last good usage reading of each provider, and those a reply has ended on since. */
  const readings = new Map<ProviderId, { reading: PlanReading | null; at: number }>();
  const repliedSince = new Set<ProviderId>();
  const readingUsage = new Map<ProviderId, Promise<void>>();
  /** When each provider was last asked, and when one whose read failed may be asked again. */
  const lastTried = new Map<ProviderId, number>();
  const retryAt = new Map<ProviderId, number>();

  /** Reads one provider's usage; a failure keeps the last good reading and waits `USAGE_BACKOFF`. */
  function readUsage(id: ProviderId, read: (signal: AbortSignal) => Promise<PlanReading | null>): Promise<void> {
    const running = readingUsage.get(id);
    if (running) return running;
    const { controller, done } = admit(
      limits.check,
      new Fault("TIMEOUT", `${providerName(id)} did not say its usage in time.`),
    );
    lastTried.set(id, epoch());
    const run = (async () => {
      controller.signal.throwIfAborted();
      return read(controller.signal);
    })()
      .then(
        (reading) => {
          readings.set(id, { reading, at: epoch() });
          repliedSince.delete(id);
          retryAt.delete(id);
        },
        () => void retryAt.set(id, epoch() + USAGE_BACKOFF),
      )
      .finally(() => {
        done();
        readingUsage.delete(id);
      });
    readingUsage.set(id, run);
    return run;
  }

  async function askOne(id: ProviderId): Promise<void> {
    const { controller, done } = admit(
      limits.check,
      new Fault("TIMEOUT", `${providerName(id)} did not answer within ${seconds(limits.check)}.`),
    );
    if (controller.signal.aborted) {
      done();
      throw controller.signal.reason;
    }
    const began = generation.get(id) ?? 0;
    const keep = (standing: Standing | "checking") => {
      if ((generation.get(id) ?? 0) === began) found.set(id, standing);
    };
    keep("checking");
    try {
      keep(await providers[id].status(controller.signal));
    } catch (e) {
      keep({
        state: "error",
        models: [],
        account: null,
        detail: e instanceof Fault ? e.detail : `${providerName(id)} did not answer.`,
      });
    } finally {
      done();
    }
  }

  async function listing(): Promise<ProviderStatus[]> {
    const settings = await store.settings();
    const hasKey = await store.hasKey(originOf(settings.baseUrl));
    return PROVIDER_IDS.map((id): ProviderStatus => {
      const enabled = settings.enabled[id];
      const standing = found.get(id);
      const state = !enabled ? "off" : standing === undefined || standing === "checking" ? "checking" : standing.state;
      const asked = enabled && standing !== undefined && standing !== "checking" ? standing : null;
      return {
        id,
        name: providerName(id),
        enabled,
        state,
        models: state === "available" && asked ? asked.models : [],
        detail: asked?.detail ?? null,
        account: state === "available" && asked ? asked.account : null,
        baseUrl: id === "openai" ? settings.baseUrl : null,
        hasKey: id === "openai" ? hasKey : null,
      };
    });
  }

  const invalid = (why: string) => new Fault("INVALID", why);

  return {
    async providers(check) {
      if (check === true) {
        // A check already under way is joined, not repeated; but it asked only the providers that were on when it
        // began, so one switched on since is asked by another round.
        for (;;) {
          checking ??= (async () => {
            const settings = await store.settings();
            await Promise.all(PROVIDER_IDS.filter((id) => settings.enabled[id]).map(askOne));
          })().finally(() => {
            checking = null;
          });
          await checking;
          const settings = await store.settings();
          if (PROVIDER_IDS.every((id) => !settings.enabled[id] || found.has(id))) break;
        }
      }
      return listing();
    },

    async setProvider(id: ProviderId, patch: ProviderPatch) {
      if (!PROVIDER_IDS.includes(id)) throw invalid("There is no such provider.");
      if (id !== "openai" && (patch.baseUrl !== undefined || patch.apiKey !== undefined))
        throw invalid(`${providerName(id)} has no address or key.`);
      const baseUrl = patch.baseUrl === undefined ? undefined : checkedBaseUrl(patch.baseUrl);
      if (baseUrl === null)
        throw invalid("The address must be an http or https address, such as https://api.openai.com/v1.");
      // A key is for one origin: a new address elsewhere forgets it unless a new key comes with it.
      const before = (await store.settings()).baseUrl;
      const moved = baseUrl !== undefined && originOf(baseUrl) !== originOf(before);
      if (patch.apiKey !== undefined) await store.setKey(patch.apiKey, originOf(baseUrl ?? before));
      else if (moved) await store.setKey("", originOf(before));
      await store.change((s) => ({
        ...s,
        enabled: { ...s.enabled, [id]: patch.enabled ?? s.enabled[id] },
        baseUrl: baseUrl ?? s.baseUrl,
      }));
      forget(id); // what was found no longer holds
    },

    signIn(id) {
      if (!isPlan(id)) return Promise.reject(invalid("Only a plan signs in; give an API a key instead."));
      const running = signingIn.get(id);
      if (running) return running;
      const { controller, done } = admit(
        limits.signIn,
        new Fault("TIMEOUT", `Signing in with ${providerName(id)} was not finished in time. Try again.`),
      );
      const run = (async () => {
        try {
          controller.signal.throwIfAborted();
          await providers[id].signIn(controller.signal);
          forget(id);
        } catch (e) {
          controller.signal.throwIfAborted();
          throw e instanceof Fault ? e : new Fault("FAILED", `Signing in with ${providerName(id)} did not finish.`);
        } finally {
          done();
          signingIn.delete(id);
        }
      })();
      signingIn.set(id, run);
      return run;
    },

    async usage(inUse: readonly ProviderId[], refresh?: ProviderId): Promise<ProviderUsage[]> {
      const settings = await store.settings();
      const waits: Promise<void>[] = [];
      for (const id of PROVIDER_IDS) {
        const read = providers[id].usage?.bind(providers[id]);
        const standing = found.get(id);
        const unavailable = standing !== undefined && standing !== "checking" && standing.state !== "available";
        if (!read || !settings.enabled[id] || unavailable) {
          readings.delete(id);
          continue;
        }
        if (!inUse.includes(id)) continue;
        const now = epoch();
        const last = readings.get(id);
        const age = last ? now - last.at : Infinity;
        const sinceTried = now - (lastTried.get(id) ?? -Infinity);
        const backingOff = now < (retryAt.get(id) ?? -Infinity);
        const asked = id === refresh && sinceTried >= USAGE_FLOOR;
        const due = !backingOff && (age > USAGE_FRESH || (repliedSince.has(id) && age > USAGE_AFTER_REPLY));
        if (!asked && !due) continue;
        waits.push(readUsage(id, read));
      }
      await Promise.all(waits);
      return PROVIDER_IDS.map((id) => {
        const kept = readings.get(id);
        return {
          id,
          plan: kept?.reading?.plan ?? null,
          windows: kept?.reading?.windows ?? null,
          facts: kept?.reading?.facts ?? [],
          at: kept?.at ?? null,
        };
      });
    },

    async showThinking() {
      return (await store.settings()).showThinking;
    },

    async setShowThinking(on: boolean) {
      if (typeof on !== "boolean") throw invalid("Showing the thinking is on or off.");
      await store.change((s) => ({ ...s, showThinking: on }));
    },

    async tiers(): Promise<Tiers> {
      return (await store.settings()).tiers;
    },

    async setTier(tier: Tier, choice: ModelChoice | null) {
      if (!TIERS.includes(tier)) throw invalid("There is no such tier.");
      if (choice !== null && (!PROVIDER_IDS.includes(choice.provider) || !isModelId(choice.model.trim())))
        throw invalid("A tier's model needs a provider and a model's id.");
      const kept = choice && { provider: choice.provider, model: choice.model.trim() };
      await store.change((s) => ({ ...s, tiers: { ...s.tiers, [tier]: kept } }));
    },

    complete(request: CompleteRequest, onText, onStatus): Completion {
      const stopped = new Fault("STOPPED", "Stopped.");
      const { controller, done } = admit(
        limits.reply,
        new Fault("TIMEOUT", `The model took longer than ${seconds(limits.reply)} to answer.`),
      );
      // The total above is the most a reply may take; this is the most it may be silent.
      let silence: ReturnType<typeof setTimeout>;
      const wait = () => {
        clearTimeout(silence);
        silence = setTimeout(
          () => controller.abort(new Fault("TIMEOUT", `The model said nothing for ${seconds(limits.idle)}.`)),
          limits.idle,
        );
      };
      wait();
      const clock = options.now ?? (() => performance.now());
      const began = clock();
      // What the model is doing, said about once a second until the text begins, so the seconds count on while it
      // thinks.
      let phase: ModelStatus["phase"] | null = null;
      let ticker: ReturnType<typeof setInterval> | undefined;
      /** Set once the settings are read; until then (and when not allowed) a thought is nothing. */
      let thoughts: Thoughts = createThoughts(false);
      let soon: ReturnType<typeof setTimeout> | undefined;
      const report = () => {
        clearTimeout(soon);
        soon = undefined;
        if (phase === null) return;
        const thought = thoughts.text();
        onStatus?.({
          phase,
          seconds: Math.floor((clock() - began) / 1000),
          ...(thought !== "" ? { thoughts: thought } : {}),
        });
      };
      /**
       * A thought is said soon, not at once: a model streams them in dozens a second and the window need not hear each.
       */
      const reportSoon = () => {
        soon ??= setTimeout(report, THOUGHT_DELAY);
      };
      const show = (next: ModelStatus["phase"]) => {
        if (phase === next || phase === "writing") return;
        phase = next;
        report();
        if (next === "writing") clearInterval(ticker);
        else ticker ??= setInterval(report, 1000);
      };
      const result = (async () => {
        const settings = await store.settings();
        const choice = request.model;
        thoughts = createThoughts(request.thoughts === true && settings.showThinking);
        if (!PROVIDER_IDS.includes(choice.provider) || !isModelId(choice.model))
          throw invalid("A reply needs a provider and a model's id.");
        if (!settings.enabled[choice.provider])
          throw new Fault("OFF", `${providerName(choice.provider)} is turned off.`);
        controller.signal.throwIfAborted();
        let text = "";
        const timer = startTiming(
          {
            task: request.task,
            tier: request.tier ?? null,
            provider: choice.provider,
            model: choice.model,
            promptChars: request.system.length + request.messages.reduce((n, m) => n + m.content.length, 0),
          },
          clock,
        );
        let outcome: Outcome = "error";
        let tokens: Tokens = NO_TOKENS;
        let planSaid = false;
        try {
          try {
            tokens =
              (await providers[choice.provider].stream(
                {
                  model: choice.model,
                  system: request.system,
                  messages: request.messages,
                  json: request.json === true,
                },
                (piece) => {
                  text += piece;
                  timer.text(piece.length);
                  wait();
                  show("writing");
                  if (text.length > limits.maxReply)
                    controller.abort(
                      new Fault(
                        "FAILED",
                        `The reply was longer than ${limits.maxReply} characters, so it was stopped.`,
                      ),
                    );
                  else onText(piece);
                },
                controller.signal,
                (kind, thought) => {
                  // A thought restarts the idle wait and is counted; the total limit is not touched. Its text is held
                  // only if allowed.
                  wait();
                  timer.activity();
                  show(kind);
                  if (thought !== undefined && phase !== "writing" && thoughts.add(thought)) reportSoon();
                },
                (windows) => {
                  // The limits the reply itself reported: a reading as good as one asked for, so none is needed after
                  // it.
                  const kept = readings.get(choice.provider)?.reading;
                  readings.set(choice.provider, {
                    reading: {
                      plan: kept?.plan ?? null,
                      facts: kept?.facts ?? [],
                      windows: mergeWindows(kept?.windows ?? null, windows),
                    },
                    at: epoch(),
                  });
                  planSaid = true;
                },
              )) ?? NO_TOKENS;
          } catch (e) {
            controller.signal.throwIfAborted();
            if (e instanceof Fault && e.code === "SIGNED_OUT")
              found.set(choice.provider, { state: "signed-out", models: [], account: null, detail: null });
            throw e instanceof Fault ? e : new Fault("FAILED", `${providerName(choice.provider)} did not answer.`);
          }
          controller.signal.throwIfAborted();
          if (text === "") throw new Fault("FAILED", `${providerName(choice.provider)} sent no text.`);
          outcome = "ok";
          return text;
        } catch (e) {
          outcome = outcomeOf(e);
          throw e;
        } finally {
          options.log?.(timer.stop(outcome, tokens));
          if (planSaid) repliedSince.delete(choice.provider);
          else repliedSince.add(choice.provider);
        }
      })().finally(() => {
        clearInterval(ticker);
        clearTimeout(soon);
        thoughts.clear();
        done();
        clearTimeout(silence);
      });
      result.catch(() => undefined);
      return { result, stop: () => controller.abort(stopped) };
    },

    async shutdown() {
      closing = true;
      for (const controller of [...active]) controller.abort(new Fault("STOPPED", "Jukpo is closing."));
      await launcher.killAll();
    },
  };
}
