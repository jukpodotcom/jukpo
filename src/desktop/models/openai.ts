/**
 * Any server speaking OpenAI's chat completions API (OpenAI, the Gemini API,
 * OpenRouter, Anthropic's compatible endpoint, a local server), at an address
 * and with a key the learner gave. The one provider that is HTTP, not a CLI.
 *
 * Hides: the two requests (GET {base}/models, POST {base}/chat/completions
 * streamed as server-sent events), the Authorization header (no key, no
 * header: a local server needs none), JSON mode, and how a failing server
 * explains itself (its own message, else the status). The key and address are
 * read per call, so a change in settings applies to the next reply.
 *
 * A caller may rely on: a failure never contains the key, nor any part of it
 * (a server or a network error that echoes it says "<key>"); a 401 or 403 is
 * NEEDS_SETUP (the key is wrong or missing), not an unexplained failure.
 *
 * What must stay true: every failure leaves through `leaving`, and a `Fault`
 * made here holds the outside's words whole, so the key is hidden in one place
 * before they are cut to an excerpt (a cut first could leave the key's start).
 */
import { isObject } from "../../core/record/schema";
import { excerpt, Fault } from "./fault";
import {
  systemPrompt,
  tokenCount,
  whileLive,
  type Activity,
  type Environment,
  type Job,
  type Provider,
} from "./provider";
import { NO_TOKENS, type Tokens } from "./timing";

export interface ApiConfig {
  readonly baseUrl: string;
  readonly key: string | null;
}

const headers = (key: string | null, extra: Record<string, string> = {}): Record<string, string> => ({
  ...(key ? { authorization: `Bearer ${key}` } : {}),
  ...extra,
});
/** `text` with every copy of `key` put as "<key>". */
const hide = (text: string, key: string | null): string => (key ? text.split(key).join("<key>") : text);
const endpoint = (base: string, path: string) => `${base.replace(/\/+$/, "")}/${path}`;
const hostOf = (base: string): string => {
  try {
    return new URL(base).host;
  } catch {
    return "the API";
  }
};

type Json = Record<string, unknown>;
const obj = (x: unknown): Json => (isObject(x) ? x : {});

/** The most one event line, an error body and a model list may be: a server that sends more is failing or hostile. */
const MAX_LINE = 256 * 1024;
const MAX_ERROR = 64 * 1024;
const MAX_LIST = 4 * 1024 * 1024;

/** The response's body as text, read only up to `max` bytes (the rest is dropped and the connection closed). */
async function readCapped(res: Response, max: number): Promise<{ text: string; truncated: boolean }> {
  if (!res.body) return { text: "", truncated: false };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text: text + decoder.decode(), truncated: false };
      bytes += value.length;
      if (bytes > max) {
        await reader.cancel().catch(() => undefined);
        return { text, truncated: true };
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * What a failing response said: the server's own message, else its status; whole, for `leaving` to hide the key in and
 * cut.
 */
async function explain(res: Response, host: string): Promise<Fault> {
  const body = (await readCapped(res, MAX_ERROR).catch(() => ({ text: "" }))).text;
  let said: string | null = null;
  try {
    const json = obj(JSON.parse(body));
    const candidates = [obj(json["error"])["message"], json["error"], json["message"]];
    said = candidates.find((c): c is string => typeof c === "string" && c !== "") ?? null;
  } catch {
    // not JSON
  }
  const why = said ?? (body.trim() || "no explanation given");
  if (res.status === 401 || res.status === 403)
    return new Fault("NEEDS_SETUP", `${host} did not accept the key (HTTP ${res.status}): ${why}`);
  return new Fault("FAILED", `${host} answered HTTP ${res.status}: ${why}`);
}

/**
 * What a streamed delta with no reply text says the model is doing. Servers that stream reasoning put it beside
 * `content` under `reasoning_content` (DeepSeek, vLLM, llama.cpp), `reasoning` (OpenRouter, Ollama) or
 * `reasoning_details`; a tool call is "working". (`thoughtOf` reads the reasoning's text.) Null for a delta that proves
 * nothing (the role).
 */
export function activityOf(delta: Json): Activity | null {
  if (
    ["reasoning_content", "reasoning", "thinking"].some((k) => typeof delta[k] === "string" && delta[k] !== "") ||
    (Array.isArray(delta["reasoning_details"]) && delta["reasoning_details"].length > 0)
  )
    return "thinking";
  return Array.isArray(delta["tool_calls"]) && delta["tool_calls"].length > 0 ? "working" : null;
}

/** The reasoning text a delta carries, if it is plain text (`reasoning_details` is structured, so not read). */
export function thoughtOf(delta: Json): string | null {
  for (const key of ["reasoning_content", "reasoning", "thinking"]) {
    const piece = delta[key];
    if (typeof piece === "string" && piece !== "") return piece;
  }
  return null;
}

/** What a chunk's `usage` counted: the prompt, the part of it the server had cached (where it says), and the reply. */
export function tokensOf(usage: unknown): Tokens {
  const u = obj(usage);
  return {
    prompt: tokenCount(u["prompt_tokens"]),
    cached: tokenCount(obj(u["prompt_tokens_details"])["cached_tokens"]),
    output: tokenCount(u["completion_tokens"]),
  };
}

export function createOpenAI(env: Environment, config: () => Promise<ApiConfig>): Provider {
  /** A request that failed before any answer, as a fixed sentence naming at most the cause's code. */
  const unreachable = (host: string, e: unknown): Fault => {
    const why = obj(obj(e)["cause"]);
    if (typeof why["message"] === "string" && /redirect/i.test(why["message"]))
      return new Fault(
        "FAILED",
        `${host} redirected the request, which Jukpo does not follow (the key would ` +
          `go with it). Use the address it redirects to.`,
      );
    const first = Array.isArray(why["errors"]) ? obj(why["errors"][0]) : {};
    const cause = why["code"] ?? first["code"];
    return new Fault("FAILED", `Cannot reach ${host}${typeof cause === "string" ? ` (${cause})` : ""}.`);
  };

  /**
   * The one way a failure leaves this provider: the signal's reason if it was stopped, else a `Fault` with the key
   * hidden, then cut to an excerpt.
   */
  const leaving = (host: string, key: string | null, signal: AbortSignal, e: unknown): Fault => {
    signal.throwIfAborted();
    const fault = e instanceof Fault ? e : unreachable(host, e);
    return new Fault(fault.code, excerpt(hide(fault.detail, key)));
  };

  return {
    async status(signal) {
      const { baseUrl, key } = await config();
      if (baseUrl === "")
        return { state: "needs-setup", models: [], account: null, detail: "Give the API's base URL." };
      const host = hostOf(baseUrl);
      try {
        const res = await env.fetch(endpoint(baseUrl, "models"), { headers: headers(key), signal, redirect: "error" });
        if (!res.ok) throw await explain(res, host);
        const { text, truncated } = await readCapped(res, MAX_LIST);
        if (truncated) throw new Fault("FAILED", `${host} sent a list of models that is too long to read.`);
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          // reported below as having no list
        }
        const listed = obj(parsed)["data"];
        if (!Array.isArray(listed))
          throw new Fault("FAILED", `Jukpo cannot read the reply from ${host}: it has no list of models.`);
        const models = listed
          .map((m) => obj(m)["id"])
          .filter((id): id is string => typeof id === "string")
          .map((id) => ({ id, name: id }));
        return { state: "available", models, account: null, detail: null };
      } catch (e) {
        const fault = leaving(host, key, signal, e);
        return {
          state: fault.code === "NEEDS_SETUP" ? "needs-setup" : "error",
          models: [],
          account: null,
          detail: fault.detail,
        };
      }
    },

    signIn: () => Promise.reject(new Fault("INVALID", "An API has no sign-in; give it a key instead.")),

    async stream(job: Job, onText, signal, onActivity) {
      const { baseUrl, key } = await config();
      const host = hostOf(baseUrl);
      const system = systemPrompt(job.system, { json: job.json, textOnly: false });
      const body = {
        model: job.model,
        stream: true,
        messages: [
          ...(system ? [{ role: "system", content: system }] : []),
          ...job.messages.map((m) => ({ role: m.role, content: m.content })),
        ],
        ...(job.json ? { response_format: { type: "json_object" } } : {}),
      };
      try {
        const res = await env.fetch(endpoint(baseUrl, "chat/completions"), {
          method: "POST",
          headers: headers(key, { "content-type": "application/json" }),
          body: JSON.stringify(body),
          signal,
          redirect: "error",
        });
        if (!res.ok) throw await explain(res, host);
        const stream = res.body;
        if (!stream) throw new Fault("FAILED", `Jukpo cannot read the reply from ${host}: it has no body.`);
        const decoder = new TextDecoder();
        let pending = "";
        // A server that counts tokens says so in a chunk's `usage` (often only the last); not asked for, as not every
        // server knows how.
        let tokens: Tokens = NO_TOKENS;
        const handle = (line: string): boolean => {
          const data = line.startsWith("data:") ? line.slice(5).trim() : null;
          if (data === null) return false;
          if (data === "[DONE]") return true;
          let event: Json;
          try {
            event = obj(JSON.parse(data));
          } catch {
            throw new Fault("FAILED", `Jukpo cannot read the reply from ${host}: a piece of its stream is not JSON.`);
          }
          const error = [obj(event["error"])["message"], event["error"]].find(
            (c): c is string => typeof c === "string",
          );
          if (error !== undefined) throw new Fault("FAILED", `${host} stopped the reply: ${error}`);
          if (event["usage"] !== undefined && event["usage"] !== null) tokens = tokensOf(event["usage"]);
          const choice = obj(Array.isArray(event["choices"]) ? event["choices"][0] : null);
          const delta = obj(choice["delta"]);
          const piece = delta["content"];
          if (typeof piece === "string" && piece !== "") onText(piece);
          else {
            const activity = activityOf(delta);
            if (activity) onActivity?.(activity, thoughtOf(delta) ?? undefined);
          }
          return false;
        };
        // One bound for every line, whether its end came in the same chunk as the rest or later.
        const bounded = (line: string): string => {
          if (line.length > MAX_LINE) throw new Fault("FAILED", `${host} sent a line that is too long to read.`);
          return line;
        };
        const read = async () => {
          for await (const chunk of stream) {
            pending += decoder.decode(chunk, { stream: true });
            let newline: number;
            while ((newline = pending.indexOf("\n")) !== -1) {
              const line = bounded(pending.slice(0, newline).replace(/\r$/, ""));
              pending = pending.slice(newline + 1);
              if (handle(line)) return;
            }
            bounded(pending);
          }
          // A server that closes the stream without saying it ended has still sent everything it will send.
          if (pending.trim() !== "") handle(pending.trim());
        };
        await whileLive(signal, read());
        return tokens;
      } catch (e) {
        throw leaving(host, key, signal, e);
      }
    },
  };
}
