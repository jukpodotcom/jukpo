/**
 * Google Antigravity through the person's own Antigravity CLI (`agy`), so a
 * Google AI plan can teach. Jukpo never handles a Google credential: `agy`
 * keeps the sign-in. Each call runs `agy acp` (its Agent Client Protocol
 * server, protocol version 1, JSON-RPC over stdio) in an empty folder of
 * Jukpo's own, appends Jukpo's system prompt to the agent's behind a rule to
 * answer in text alone, and offers it nothing: no client capability (no file
 * access, no terminal), every permission refused, any other request from it
 * answered "method not found". The session is closed afterwards.
 *
 * What this does not contain. The refusals cover what the agent asks of its
 * client (files, terminals, permissions). `agy` is a coding agent with tools
 * of its own, and no setting was found that turns them off; an action it
 * takes without asking permission is not stopped by Jukpo. Its working
 * folder is empty, but nothing confines reads to it: the agent may be able to
 * read any file the person can, and what finally keeps it to text is the
 * rule it is given. Needs a deliberate live test (never run for this
 * package): ask it to read a file outside the folder and to run a command, and
 * see what happens.
 *
 * Hides: the ACP calls and their order (initialize, session/new, set_model,
 * prompt, cancel, close, authenticate), how the models and the sign-in are
 * read (a new session lists the models; with nobody signed in it fails with
 * -32000), that `agy` writes a model's thinking level in its name ("Gemini 3
 * Pro (High)"), and how a conversation becomes one prompt.
 */
import { isObject } from "../../core/record/schema";
import type { ModelInfo } from "../../core/port";
import { excerpt, Fault } from "./fault";
import { killOnAbort } from "./launcher";
import { RpcError, RpcPeer } from "./jsonrpc";
import {
  notInstalled,
  systemPrompt,
  tokenCount,
  transcript,
  whileLive,
  type Activity,
  type Environment,
  type Job,
  type Provider,
} from "./provider";
import type { Tokens } from "./timing";

const NOT_INSTALLED = notInstalled("antigravity");
const SIGNED_OUT = new Fault("SIGNED_OUT", "Antigravity is not signed in. Sign in from Settings, then try again.");

/** The error code `agy` answers a session with when nobody is signed in. */
const AUTH_REQUIRED = -32000;

type Json = Record<string, unknown>;
const obj = (x: unknown): Json => (isObject(x) ? x : {});

/** What a `session/update` kind that is not reply text says the agent is doing; null for one that proves nothing. */
export function activityOf(kind: unknown): Activity | null {
  if (kind === "agent_thought_chunk") return "thinking";
  return kind === "tool_call" || kind === "tool_call_update" || kind === "plan" ? "working" : null;
}

/** The text of an `agent_thought_chunk` update, or null. */
export function thoughtOf(update: Record<string, unknown>): string | null {
  const piece = update["sessionUpdate"] === "agent_thought_chunk" ? obj(update["content"])["text"] : null;
  return typeof piece === "string" && piece !== "" ? piece : null;
}

/** What a `session/prompt` result's `usage` counted, where the agent says it (the protocol leaves it optional). */
export function tokensOf(usage: unknown): Tokens {
  const u = obj(usage);
  return {
    prompt: tokenCount(u["inputTokens"]),
    cached: tokenCount(u["cachedReadTokens"]),
    output: tokenCount(u["outputTokens"]),
  };
}

/**
 * The thinking levels `agy` writes after a model's name, lowest first: "Gemini 4 Neon (XHigh)" is Gemini 4 Neon at
 * XHigh.
 */
const LEVELS = ["Low", "Medium", "High", "XHigh", "Max"];

/**
 * The models a `session/new` result offers: each model's levels together, where `agy` lists the first of them, and
 * lowest first.
 */
export function modelsOf(session: unknown): ModelInfo[] {
  const list = obj(obj(session)["models"])["availableModels"];
  const models = new Map<string, ModelInfo[]>();
  for (const entry of Array.isArray(list) ? list : []) {
    const model = obj(entry);
    const id = model["modelId"];
    if (typeof id !== "string" || id === "") continue;
    const name = typeof model["name"] === "string" && model["name"] !== "" ? model["name"] : id;
    // "Claude Sonnet (Thinking)" is a model of its own: only a level `agy` uses makes an entry a level of a model.
    const found = /^(.*\S)\s*\(([^()]+)\)$/.exec(name);
    const [, family, level] = found ?? [];
    const info: ModelInfo =
      family !== undefined && level !== undefined && LEVELS.includes(level)
        ? { id, name, thinking: { model: family, level } }
        : { id, name };
    const key = info.thinking?.model ?? `\u0000${id}`;
    models.set(key, [...(models.get(key) ?? []), info]);
  }
  return [...models.values()].flatMap((levels) =>
    levels.sort((a, b) => LEVELS.indexOf(a.thinking?.level ?? "") - LEVELS.indexOf(b.thinking?.level ?? "")),
  );
}

/**
 * The `session/new` parameters: the empty folder, no MCP servers, and Jukpo's system prompt after the rule to only
 * write.
 */
export function newSession(folder: string, system: string, json = false) {
  return {
    cwd: folder,
    mcpServers: [],
    _meta: { antigravity: { systemPrompt: { append: systemPrompt(system, { json, textOnly: true }) } } },
  };
}

export function createAntigravity(env: Environment): Provider {
  /** Runs `use` against a started, greeted agent, which is gone afterwards. */
  async function withAgent<T>(
    signal: AbortSignal,
    use: (rpc: RpcPeer, folder: string, hello: unknown) => Promise<T>,
  ): Promise<T> {
    const agy = env.find("agy");
    if (!agy) throw NOT_INSTALLED;
    const folder = await env.workFolder();
    const proc = await env.launcher.start(agy, ["acp", "--disable-telemetry"], folder);
    const stop = killOnAbort(proc, signal);
    const rpc = new RpcPeer(proc, "Antigravity");
    // A permission is refused, as the person dismissing the prompt would; anything else was never offered.
    rpc.onRequest = (method) => {
      if (method === "session/request_permission") return { outcome: { outcome: "cancelled" } };
      throw new RpcError(-32601, `${method} is not offered`);
    };
    try {
      const hello = await rpc
        .request(
          "initialize",
          {
            protocolVersion: 1,
            clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
            clientInfo: { name: "jukpo", version: env.version },
          },
          signal,
        )
        .catch((e: unknown) => {
          throw e instanceof RpcError ? new Fault("FAILED", `Antigravity would not start: ${excerpt(e.message)}`) : e;
        });
      return await use(rpc, folder, hello);
    } finally {
      stop();
      proc.kill();
    }
  }

  /** Closes a session so it does not linger in the agent's list; a failure to close changes nothing. */
  const close = (rpc: RpcPeer, session: unknown, signal: AbortSignal) =>
    rpc.request("session/close", { sessionId: obj(session)["sessionId"] }, signal).catch(() => undefined);

  return {
    async status(signal) {
      if (!env.find("agy")) return { state: "not-installed", models: [], account: null, detail: null };
      try {
        return await withAgent(signal, async (rpc, folder) => {
          try {
            const session = await rpc.request("session/new", newSession(folder, ""), signal);
            await close(rpc, session, signal);
            return { state: "available" as const, models: modelsOf(session), account: null, detail: null };
          } catch (e) {
            if (e instanceof RpcError && e.code === AUTH_REQUIRED)
              return { state: "signed-out" as const, models: [], account: null, detail: null };
            throw e;
          }
        });
      } catch (e) {
        signal.throwIfAborted();
        const detail =
          e instanceof Fault
            ? e.detail
            : e instanceof RpcError
              ? `Antigravity did not answer: ${excerpt(e.message)}`
              : "Antigravity did not answer.";
        return { state: "error", models: [], account: null, detail };
      }
    },

    signIn(signal) {
      return withAgent(signal, async (rpc, _folder, hello) => {
        // The agent says which ways it signs in; Google's browser flow is preferred, and an agent that lists none is
        // assumed to have it.
        const methods = obj(hello)["authMethods"];
        const ids = (Array.isArray(methods) ? methods : [])
          .map((m) => obj(m)["id"])
          .filter((id): id is string => typeof id === "string");
        if (Array.isArray(methods) && ids.length === 0)
          throw new Fault("FAILED", "Antigravity offers no way to sign in from here.");
        const methodId = ids.includes("oauth-personal") ? "oauth-personal" : (ids[0] ?? "oauth-personal");
        await rpc.request("authenticate", { methodId }, signal).catch((e: unknown) => {
          throw e instanceof RpcError
            ? new Fault("FAILED", `Signing in with Google did not finish: ${excerpt(e.message)}`)
            : e;
        });
      });
    },

    stream(job: Job, onText, signal, onActivity) {
      return withAgent(signal, async (rpc, folder) => {
        let session: unknown;
        try {
          session = await rpc.request("session/new", newSession(folder, job.system, job.json), signal);
        } catch (e) {
          if (e instanceof RpcError)
            throw e.code === AUTH_REQUIRED
              ? SIGNED_OUT
              : new Fault("FAILED", `Antigravity could not start: ${excerpt(e.message)}`);
          throw e;
        }
        const sessionId = obj(session)["sessionId"];
        if (job.model !== "") {
          await rpc
            .request("session/set_model", { sessionId, modelId: job.model }, signal)
            .catch(async (e: unknown) => {
              if (!(e instanceof RpcError)) throw e;
              await close(rpc, session, signal);
              throw new Fault("FAILED", `Antigravity has no model "${excerpt(job.model, 80)}": ${excerpt(e.message)}`);
            });
        }
        rpc.onNotification = (method, params) => {
          if (method !== "session/update") return;
          const update = obj(obj(params)["update"]);
          const kind = update["sessionUpdate"];
          if (kind === "agent_message_chunk") {
            const piece = obj(update["content"])["text"];
            if (typeof piece === "string" && piece !== "") onText(piece);
            return;
          }
          // Its thinking, tool calls and plan are not the reply, but they show it is alive.
          const activity = activityOf(kind);
          if (activity) onActivity?.(activity, thoughtOf(update) ?? undefined);
        };
        const answer = rpc
          .request("session/prompt", { sessionId, prompt: [{ type: "text", text: transcript(job.messages) }] }, signal)
          .catch((e: unknown) => {
            throw e instanceof RpcError
              ? new Fault("FAILED", `Antigravity could not answer: ${excerpt(e.message)}`)
              : e;
          });
        let result: unknown;
        try {
          result = await whileLive(signal, Promise.race([answer, rpc.dies()]));
        } catch (e) {
          // Stopped: tell the agent so, then the process is ended.
          if (signal.aborted) rpc.notify("session/cancel", { sessionId });
          throw e;
        }
        await close(rpc, session, signal);
        if (obj(result)["stopReason"] === "refusal") throw new Fault("FAILED", "Antigravity refused to answer.");
        return tokensOf(obj(result)["usage"]);
      });
    },
  };
}
