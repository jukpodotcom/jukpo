/**
 * Claude through the person's own Claude Code, so a Claude plan can teach.
 * Jukpo never handles a Claude credential: signing in runs Claude Code's own
 * `claude auth login`, and each reply runs `claude -p` with Jukpo's system
 * prompt in place of Claude Code's, no tools, no MCP servers, no skills, no
 * settings files and no saved session, in an empty folder of Jukpo's own.
 * Usage counts against whatever Claude Code is signed in with.
 *
 * Hides: the command lines, the `stream-json` output, that the system prompt
 * goes in a file (a long one would not fit a Windows command line), and that
 * Claude Code has no command listing its models: they are offered by alias
 * (Sonnet, Opus, Haiku; Claude Code picks the latest of each), because naming
 * the model behind an alias would take a prompt, and a status check never
 * sends one.
 *
 * Also hides how the plan's limits are read without a prompt: Claude Code
 * started with stream-json input and the same nothing-loaded flags is sent one
 * `get_usage` control request (with `skip_behaviors`, so it does not scan the
 * person's transcripts), its input left open until the answer's line comes,
 * then closed and the process ended; no message is ever written, so no turn starts. The answer's `rate_limits` give each window's utilization (0-100)
 * and reset time; it is null for a sign-in that has no plan limits.
 */
import { randomBytes } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { ModelInfo, UsageFact, UsageWindow } from "../../core/port";
import { excerpt, Fault } from "./fault";
import { killOnAbort, runToEnd } from "./launcher";
import {
  cleanWindow,
  cleanWord,
  notInstalled,
  systemPrompt,
  tokenCount,
  transcript,
  type Activity,
  type Environment,
  type Job,
  type PlanReading,
  type Provider,
  type Standing,
} from "./provider";
import { NO_TOKENS, type Tokens } from "./timing";

/** The models Claude Code takes by alias; it picks the latest of each. */
const ALIASES = ["sonnet", "opus", "haiku"] as const;

const NOT_INSTALLED = notInstalled("claude");

/** A model id as a person reads it: "claude-opus-5-5" is "Opus 5.5" (a release date is left out); an alias is capitalised. */
export function displayName(id: string): string {
  const [family = id, ...rest] = id.replace(/^claude-/, "").split("-");
  const version = rest.filter((part) => /^\d{1,7}$/.test(part));
  const name = family.charAt(0).toUpperCase() + family.slice(1);
  return version.length > 0 ? `${name} ${version.join(".")}` : name;
}

/** The command line for one reply: print mode streaming JSON, nothing loaded but Jukpo's system prompt, no session kept. */
export function replyArguments(model: string, systemPromptFile: string): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--tools",
    "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--setting-sources",
    "",
    "--model",
    model,
    "--system-prompt-file",
    systemPromptFile,
  ];
}

/** The command line that answers control requests on its input and sends no prompt: nothing loaded, no session kept. */
export const USAGE_ARGUMENTS: readonly string[] = [
  "-p",
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--verbose",
  "--tools",
  "",
  "--strict-mcp-config",
  "--disable-slash-commands",
  "--no-session-persistence",
  "--setting-sources",
  "",
];

/** The one control request sent: the plan's usage, without the scan of local transcripts. */
export const USAGE_REQUEST = `${JSON.stringify({ type: "control_request", request_id: "jukpo-usage", request: { subtype: "get_usage", skip_behaviors: true } })}\n`;

/** The weekly windows `rate_limits` may name, beside the five-hour one, and the scope each is limited to. */
const WEEKLY: readonly (readonly [string, string | null])[] = [
  ["seven_day", null],
  ["seven_day_opus", "Opus"],
  ["seven_day_sonnet", "Sonnet"],
];

/** One window of `rate_limits`: its utilization (0-100) and its reset time (ISO 8601), either of which may be null. */
function windowOf(raw: unknown, minutes: number, scope: string | null): UsageWindow | null {
  const w = (typeof raw === "object" && raw !== null ? raw : {}) as { utilization?: unknown; resets_at?: unknown };
  if (typeof w.utilization !== "number" || !Number.isFinite(w.utilization)) return null;
  const resets = typeof w.resets_at === "string" ? Date.parse(w.resets_at) : NaN;
  return cleanWindow({ minutes, scope, usedPercent: w.utilization, resetsAt: Number.isFinite(resets) ? resets : null });
}

/**
 * What one `extra_usage` says: whether it is on. What was spent is left out: the CLI does not say in what unit it counts
 * (it may be cents), and a figure in the wrong unit would be a guess.
 */
function extraFacts(raw: unknown): UsageFact[] {
  if (typeof raw !== "object" || raw === null) return [];
  const e = raw as { is_enabled?: unknown };
  return typeof e.is_enabled === "boolean" ? [{ label: "Extra usage", value: e.is_enabled ? "On" : "Off" }] : [];
}

/**
 * What Claude Code's answer to `get_usage` reports (its output, line by line): the plan (`subscription_type`), the five-hour
 * window, the weekly one, the weekly ones for a model family, the per-model weekly windows the server lists, and whether extra
 * usage is on. Null when there is no answer, or it says plan limits do not apply (an API key, signed out).
 */
export function readingOf(output: string): PlanReading | null {
  for (const line of output.split("\n")) {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const e = event as {
      type?: unknown;
      response?: {
        subtype?: unknown;
        request_id?: unknown;
        response?: { rate_limits_available?: unknown; rate_limits?: unknown; subscription_type?: unknown };
      };
    };
    if (e.type !== "control_response" || e.response?.request_id !== "jukpo-usage") continue;
    const answer = e.response.subtype === "success" ? e.response.response : undefined;
    const limits =
      answer?.rate_limits_available === true && typeof answer.rate_limits === "object" && answer.rate_limits !== null
        ? (answer.rate_limits as Record<string, unknown>)
        : null;
    if (!limits) return null;
    const scoped = Array.isArray(limits["model_scoped"]) ? (limits["model_scoped"] as unknown[]) : [];
    const windows = [
      windowOf(limits["five_hour"], 300, null),
      ...WEEKLY.map(([key, scope]) => windowOf(limits[key], 10_080, scope)),
      ...scoped.map((m) => {
        const name = cleanWord((m as { display_name?: unknown } | null)?.display_name);
        return name ? windowOf(m, 10_080, name) : null;
      }),
    ].filter((w): w is UsageWindow => w !== null);
    const plan = cleanWord(answer?.subscription_type, 24);
    return { plan, windows: windows.length > 0 ? windows : null, facts: extraFacts(limits["extra_usage"]) };
  }
  return null;
}

/** The limits alone (`readingOf`'s windows). */
export const usageOf = (output: string): UsageWindow[] | null =>
  (readingOf(output)?.windows as UsageWindow[] | undefined) ?? null;

type Line =
  | { text: string }
  | { activity: Activity; thought?: string }
  | { end: true; tokens: Tokens }
  | { error: string }
  | null;

/** What a result's `usage` counted: the prompt is its three parts (sent fresh, written to the cache, read from it). */
export function tokensOf(usage: unknown): Tokens {
  const u = typeof usage === "object" && usage !== null ? (usage as Record<string, unknown>) : {};
  const fresh = tokenCount(u["input_tokens"]);
  const written = tokenCount(u["cache_creation_input_tokens"]) ?? 0;
  const cached = tokenCount(u["cache_read_input_tokens"]);
  return {
    prompt: fresh === null ? null : fresh + written + (cached ?? 0),
    cached,
    output: tokenCount(u["output_tokens"]),
  };
}

/**
 * One line of `--output-format stream-json`: a piece of text, a sign of life that is not text (a thinking delta or the start of
 * a thinking or tool block), the end, an error result, or nothing worth passing on.
 */
export function parseLine(line: string): Line {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  const e = event as {
    type?: string;
    event?: {
      type?: string;
      delta?: { type?: string; text?: unknown; thinking?: unknown };
      content_block?: { type?: string };
    };
    is_error?: boolean;
    result?: unknown;
    usage?: unknown;
  };
  if (e.type === "stream_event" && e.event?.type === "content_block_delta") {
    const delta = e.event.delta;
    if (delta?.type === "thinking_delta")
      return typeof delta.thinking === "string" && delta.thinking !== ""
        ? { activity: "thinking", thought: delta.thinking }
        : { activity: "thinking" };
    if (delta?.type === "signature_delta") return { activity: "thinking" };
    if (delta?.type === "input_json_delta") return { activity: "working" };
    const text = delta?.text;
    return typeof text === "string" && text !== "" ? { text } : null;
  }
  if (e.type === "stream_event" && e.event?.type === "content_block_start") {
    const block = e.event.content_block?.type;
    if (block === "thinking" || block === "redacted_thinking") return { activity: "thinking" };
    return block === "tool_use" || block === "server_tool_use" ? { activity: "working" } : null;
  }
  if (e.type === "result") {
    if (e.is_error !== true) return { end: true, tokens: tokensOf(e.usage) };
    return { error: typeof e.result === "string" && e.result !== "" ? e.result : "it gave no reason" };
  }
  return null;
}

export function createClaude(env: Environment): Provider {
  async function withPrompt<T>(system: string, run: (file: string) => Promise<T>): Promise<T> {
    const file = join(await env.scratchFolder(), `system-${randomBytes(6).toString("hex")}.txt`);
    await writeFile(file, system, { mode: 0o600 });
    try {
      return await run(file);
    } finally {
      await rm(file, { force: true });
    }
  }

  const provider: Provider = {
    async status(signal) {
      const claude = env.find("claude");
      if (!claude) return { state: "not-installed", models: [], account: null, detail: null };
      const { stdout } = await runToEnd(
        env.launcher,
        claude,
        ["auth", "status", "--json"],
        await env.workFolder(),
        signal,
      ).catch((e: unknown) => {
        signal.throwIfAborted();
        throw e;
      });
      let status: { loggedIn?: unknown; email?: unknown; subscriptionType?: unknown } = {};
      try {
        status = JSON.parse(stdout) as typeof status;
      } catch {
        // An answer that cannot be read reads as signed out.
      }
      if (status.loggedIn !== true)
        return { state: "signed-out", models: [], account: null, detail: null } satisfies Standing;
      const who = [status.email, status.subscriptionType]
        .filter((x): x is string => typeof x === "string" && x !== "")
        .join(" · ");
      return {
        state: "available",
        models: ALIASES.map((alias): ModelInfo => ({ id: alias, name: displayName(alias) })),
        account: who || null,
        detail: null,
      };
    },

    async usage(signal) {
      const claude = env.find("claude");
      if (!claude) return null;
      // Its input stays open while it answers (the answer needs a fetch), as an SDK host drives it; once the answer
      // is read, or the deadline comes, its input is closed and it is ended.
      const proc = await env.launcher.start(claude, USAGE_ARGUMENTS, await env.workFolder());
      const stop = killOnAbort(proc, signal);
      let seen = "";
      try {
        proc.stdin.write(USAGE_REQUEST);
        for await (const line of createInterface({ input: proc.stdout })) {
          if (!line.includes("jukpo-usage")) continue;
          seen = line;
          break;
        }
        signal.throwIfAborted();
        if (seen === "") throw new Fault("FAILED", "Claude Code ended without saying its usage.");
        return readingOf(seen);
      } finally {
        stop();
        proc.stdin.end();
        proc.kill();
      }
    },

    async signIn(signal) {
      const claude = env.find("claude");
      if (!claude) throw NOT_INSTALLED;
      // Its input stays open, as in a terminal, so the browser can complete the sign-in.
      const proc = await env.launcher.start(claude, ["auth", "login", "--claudeai"], await env.workFolder());
      const stop = killOnAbort(proc, signal);
      let said = "";
      for (const pipe of [proc.stdout, proc.stderr])
        pipe.on("data", (c: Buffer) => (said = (said + c.toString()).slice(-4000)));
      try {
        const code = await proc.exited;
        signal.throwIfAborted();
        if (code === 0 && (await provider.status(signal)).state === "available") return;
        const url = /https:\/\/\S+/.exec(said)?.[0];
        throw new Fault(
          "FAILED",
          `Signing in with Claude did not finish.${url ? ` If the browser did not open, sign in at ${url}` : ""}`,
        );
      } finally {
        stop();
        proc.kill();
      }
    },

    async stream(job: Job, onText, signal, onActivity) {
      const claude = env.find("claude");
      if (!claude) throw NOT_INSTALLED;
      const tokens = await withPrompt(systemPrompt(job.system, { json: job.json, textOnly: false }), async (file) => {
        const proc = await env.launcher.start(claude, replyArguments(job.model, file), await env.workFolder());
        const stop = killOnAbort(proc, signal);
        let said = "";
        proc.stderr.on("data", (c: Buffer) => (said = (said + c.toString()).slice(-4000)));
        try {
          // Closing its input tells Claude Code the prompt is complete.
          proc.stdin.end(transcript(job.messages));
          let ended: Tokens | null = null;
          for await (const line of createInterface({ input: proc.stdout })) {
            const parsed = parseLine(line);
            if (parsed === null) continue;
            if ("text" in parsed) onText(parsed.text);
            else if ("activity" in parsed) onActivity?.(parsed.activity, parsed.thought);
            else if ("end" in parsed) ended = parsed.tokens;
            else throw new Fault("FAILED", `Claude Code could not answer: ${excerpt(parsed.error)}`);
          }
          signal.throwIfAborted();
          const code = await proc.exited;
          if (!ended && code !== 0)
            throw new Fault(
              "FAILED",
              said.trim()
                ? `Claude Code stopped without a reply: ${excerpt(said)}`
                : "Claude Code stopped without a reply.",
            );
          return ended ?? NO_TOKENS;
        } finally {
          stop();
          proc.kill();
        }
      });
      signal.throwIfAborted();
      return tokens;
    },
  };
  return provider;
}
