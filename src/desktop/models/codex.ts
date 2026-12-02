/**
 * ChatGPT through the person's own Codex CLI, so a ChatGPT plan can teach.
 * Jukpo never handles an OpenAI credential: `codex` keeps the sign-in. Each
 * call runs `codex app-server` (its JSON-RPC server) in an empty folder of
 * Jukpo's own; a reply opens a thread whose instructions are Jukpo's system
 * prompt behind a rule to answer in text alone (they replace Codex's own),
 * read-only, approvals set to never, not saved as a session.
 *
 * What keeps it to text, and what does not. The server starts with web search
 * off and the shell and unified-exec tools, multi-agent, apps, plugins, hooks,
 * memories, skill search and skill dependency installs, image generation and
 * image viewing disabled, and every MCP server in the person's config turned
 * off by name (`codex mcp list --json` names them, `-c
 * mcp_servers.<name>.enabled=false` disables each; checked against a scratch
 * CODEX_HOME, since `mcp_servers={}` removes nothing). Its working folder is
 * empty, so no project instructions are found. Not turned off, because no
 * setting for it was found: skills the person installed (their text can still
 * be read by the model) and their personal instructions file. The read-only
 * sandbox would still let a command read files, so what finally keeps the
 * model to text is the rule it is given. Needs a deliberate live test: that a
 * configured MCP server really is not started and that no tool call happens. Should the server ask for
 * an approval anyway, it is cancelled; any other request from it is answered
 * "method not found". The server still writes its own state to Codex's home.
 *
 * Hides: the app-server's calls and their order, how the sign-in, the plan,
 * the plan's limits (`account/rateLimits/read`: each limit's used percent,
 * window length and reset time, as the server reports them) and the models are read, and that Codex has a thinking
 * effort apart from the model: a model offered at several efforts is several entries here,
 * `<model>@<effort>` named "<Name> (<Level>)" with the level in `thinking`, and
 * which efforts it offers as which levels; `stream` splits the id again.
 */
import { isObject } from "../../core/record/schema";
import type { ModelInfo, UsageFact, UsageWindow } from "../../core/port";
import { excerpt, Fault } from "./fault";
import { killOnAbort, runToEnd } from "./launcher";
import { RpcError, RpcPeer } from "./jsonrpc";
import {
  cleanWindow,
  cleanWord,
  notInstalled,
  systemPrompt,
  tokenCount,
  transcript,
  whileLive,
  type Activity,
  type Environment,
  type Job,
  type PlanReading,
  type Provider,
} from "./provider";
import { NO_TOKENS, type Tokens } from "./timing";

const NOT_INSTALLED = notInstalled("codex");
const SIGNED_OUT = new Fault("SIGNED_OUT", "Codex is not signed in. Sign in from Settings, then try again.");

/**
 * The server's own arguments, minus what a text-only reply must not reach. `--disable <feature>` is `-c
 * features.<name>=false`.
 */
export const SERVER_ARGS: readonly string[] = [
  "app-server",
  "-c",
  "web_search=disabled",
  ...[
    "shell_tool",
    "unified_exec",
    "multi_agent",
    "apps",
    "plugins",
    "hooks",
    "memories",
    "skill_search",
    "skill_mcp_dependency_install",
    "image_generation",
    "view_image",
  ].flatMap((feature) => ["--disable", feature]),
];

/**
 * The `-c` that turns one configured MCP server off (`mcp_servers={}` would not: tables are merged, so it removes
 * nothing).
 */
export const disableMcp = (name: string): string[] => [
  "-c",
  `mcp_servers.${/^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name)}.enabled=false`,
];

/**
 * The thinking levels offered, by the effort Codex calls each. An effort not here ("ultra", "minimal", "none") is not
 * offered.
 */
const LEVELS: readonly (readonly [string, string])[] = [
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["xhigh", "XHigh"],
  ["max", "Max"],
];

type Json = Record<string, unknown>;
const obj = (x: unknown): Json => (isObject(x) ? x : {});
const text = (x: unknown): string | null => (typeof x === "string" && x !== "" ? x : null);

/**
 * What a server notification that is not the answer says the model is doing: reasoning (its items, summaries and
 * deltas) is thinking; any other item starting, finishing or reporting progress, or a plan or token count, is working;
 * null otherwise. An agent message's own deltas are the answer (or its commentary, which `stream` keeps out of it), not
 * activity.
 */
export function activityOf(method: string, params: unknown): Activity | null {
  if (method.startsWith("item/reasoning/")) return "thinking";
  if (method === "item/started" || method === "item/completed") {
    const type = obj(obj(params)["item"])["type"];
    return type === "reasoning" ? "thinking" : type === "agentMessage" ? null : "working";
  }
  if (method === "item/agentMessage/delta") return null;
  return method.startsWith("item/") || method === "turn/plan/updated" || method === "thread/tokenUsage/updated"
    ? "working"
    : null;
}

/** The reasoning text a server notification carries (a reasoning text or summary delta), or null. */
export function thoughtOf(method: string, params: unknown): string | null {
  return method === "item/reasoning/textDelta" || method === "item/reasoning/summaryTextDelta"
    ? text(obj(params)["delta"])
    : null;
}

/** The entries a `model/list` page offers: each visible model at each effort that has a level. */
export function modelsOf(page: unknown): ModelInfo[] {
  const listed = obj(page)["data"];
  const out: ModelInfo[] = [];
  for (const entry of Array.isArray(listed) ? listed : []) {
    const model = obj(entry);
    if (model["hidden"] === true) continue;
    const id = text(model["model"]) ?? text(model["id"]);
    if (!id) continue;
    const name = text(model["displayName"]) ?? id;
    const efforts = Array.isArray(model["supportedReasoningEfforts"])
      ? model["supportedReasoningEfforts"].map((e: unknown) => obj(e)["reasoningEffort"])
      : [];
    for (const [effort, level] of LEVELS)
      if (efforts.includes(effort))
        out.push({ id: `${id}@${effort}`, name: `${name} (${level})`, thinking: { model: name, level } });
  }
  return out;
}

/** An id as `modelsOf` makes it, taken apart: the model and its effort. */
export function splitModel(id: string): { model: string; effort: string | null } {
  const at = id.lastIndexOf("@");
  return at === -1 ? { model: id, effort: null } : { model: id.slice(0, at), effort: id.slice(at + 1) };
}

/**
 * The limits an `account/rateLimits/read` answer reports: each bucket's primary and secondary window (the used percent,
 * the window's length in minutes, the reset time in Unix seconds). The buckets by limit id are read when the server
 * gives them, else the single one; a bucket other than Codex's own is named by its `limitName`. Null when it reports no
 * window.
 */
export function usageOf(answer: unknown): UsageWindow[] | null {
  const byId = obj(answer)["rateLimitsByLimitId"];
  const buckets: [string | null, Json][] =
    isObject(byId) && Object.keys(byId).length > 0
      ? Object.entries(byId).map(([id, snapshot]) => [id, obj(snapshot)])
      : [[null, obj(obj(answer)["rateLimits"])]];
  const out: UsageWindow[] = [];
  for (const [id, snapshot] of buckets) {
    const scope = id === null || id === "codex" ? null : (cleanWord(snapshot["limitName"]) ?? cleanWord(id));
    for (const key of ["primary", "secondary"]) {
      const window = obj(snapshot[key]);
      const used = window["usedPercent"];
      if (typeof used !== "number" || !Number.isFinite(used)) continue;
      const minutes = window["windowDurationMins"];
      const resets = window["resetsAt"];
      out.push(
        cleanWindow({
          minutes,
          scope,
          usedPercent: used,
          resetsAt: typeof resets === "number" && resets > 0 ? resets * 1000 : null,
        }),
      );
    }
  }
  return out.length > 0 ? out : null;
}

/**
 * The whole of an `account/rateLimits/read` answer as a reading: its plan type, its windows (`usageOf`), and the facts
 * it reports beside them: the credits (unlimited, a balance, or none) and how many limit resets are available.
 */
export function readingOf(answer: unknown): PlanReading {
  const a = obj(answer);
  const snapshot = obj(a["rateLimits"]);
  const facts: UsageFact[] = [];
  const credits = snapshot["credits"];
  if (typeof credits === "object" && credits !== null) {
    const c = obj(credits);
    facts.push({
      label: "Credits",
      value:
        c["unlimited"] === true
          ? "Unlimited"
          : (cleanWord(c["balance"], 24) ?? (c["hasCredits"] === true ? "Some left" : "None")),
    });
  }
  const resets = obj(a["rateLimitResetCredits"])["availableCount"];
  if (typeof resets === "number" && resets > 0) facts.push({ label: "Limit resets available", value: String(resets) });
  if (snapshot["spendControlReached"] === true) facts.push({ label: "Spend limit", value: "Reached" });
  return { plan: cleanWord(snapshot["planType"], 24), windows: usageOf(answer), facts };
}

/**
 * Whether a turn's error says nobody is signed in (or the sign-in has gone stale), by the server's own classification.
 */
const isUnauthorized = (error: unknown): boolean => obj(error)["codexErrorInfo"] === "unauthorized";

/** The account line of what `account/read` said, or null for a sign-in that is not an account. */
function accountOf(account: Json): string | null {
  const [email, plan] = ((): [string | null, string | null] => {
    switch (account["type"]) {
      case "chatgpt":
        return [text(account["email"]), text(account["planType"])];
      case "apiKey":
        return [null, "API key"];
      case "amazonBedrock":
        return [null, "Amazon Bedrock"];
      case "gcp":
        return [null, "Google Cloud"];
      default:
        return [null, null];
    }
  })();
  return [email, plan].filter((x): x is string => x !== null).join(" · ") || null;
}

/** What a `thread/tokenUsage/updated` counted: the last turn's (the thread has only one), else the thread's whole. */
export function tokensOf(usage: unknown): Tokens {
  const u = obj(usage);
  const turn = obj(u["last"] ?? u["total"]);
  return {
    prompt: tokenCount(turn["inputTokens"]),
    cached: tokenCount(turn["cachedInputTokens"]),
    output: tokenCount(turn["outputTokens"]),
  };
}

export function createCodex(env: Environment): Provider {
  /**
   * The server's arguments: the fixed ones, and every configured MCP server disabled. If the list cannot be read, it
   * throws: nothing runs with servers on.
   */
  async function serverArgs(codex: string, folder: string, signal: AbortSignal): Promise<string[]> {
    // Fail closed: if the servers cannot be listed they cannot be turned off, so nothing runs.
    const unchecked = new Fault("FAILED", "Could not check Codex's MCP servers, so Codex was not started.");
    let names: string[];
    try {
      const { stdout, code } = await runToEnd(env.launcher, codex, ["mcp", "list", "--json"], folder, signal);
      const listed: unknown = JSON.parse(stdout);
      if (code !== 0 || !Array.isArray(listed)) throw unchecked;
      names = listed.map((s) => obj(s)["name"]).filter((n): n is string => typeof n === "string" && n !== "");
    } catch {
      signal.throwIfAborted();
      throw unchecked;
    }
    return [...SERVER_ARGS, ...names.flatMap(disableMcp)];
  }

  /** Runs `use` against a started, greeted server, which is gone afterwards. */
  async function withServer<T>(signal: AbortSignal, use: (rpc: RpcPeer, folder: string) => Promise<T>): Promise<T> {
    const codex = env.find("codex");
    if (!codex) throw NOT_INSTALLED;
    const folder = await env.workFolder();
    const proc = await env.launcher.start(codex, await serverArgs(codex, folder, signal), folder);
    const stop = killOnAbort(proc, signal);
    const rpc = new RpcPeer(proc, "Codex");
    // An approval is cancelled, as the person dismissing the prompt would (which ends the turn); anything else was
    // never offered.
    rpc.onRequest = (method) => {
      if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval")
        return { decision: "cancel" };
      throw new RpcError(-32601, `${method} is not offered`);
    };
    try {
      await rpc
        .request("initialize", { clientInfo: { name: "jukpo", version: env.version } }, signal)
        .catch((e: unknown) => {
          throw e instanceof RpcError ? new Fault("FAILED", `Codex would not start: ${excerpt(e.message)}`) : e;
        });
      rpc.notify("initialized", {});
      return await use(rpc, folder);
    } finally {
      stop();
      proc.kill();
    }
  }

  return {
    async status(signal) {
      if (!env.find("codex")) return { state: "not-installed", models: [], account: null, detail: null };
      try {
        return await withServer(signal, async (rpc) => {
          const read = obj(await rpc.request("account/read", {}, signal));
          if (read["account"] === null || read["account"] === undefined)
            return { state: "signed-out" as const, models: [], account: null, detail: null };
          const models: ModelInfo[] = [];
          let cursor: unknown = null;
          do {
            const page = obj(await rpc.request("model/list", { cursor }, signal));
            models.push(...modelsOf(page));
            cursor = page["nextCursor"] ?? null;
          } while (cursor !== null);
          return { state: "available" as const, models, account: accountOf(obj(read["account"])), detail: null };
        });
      } catch (e) {
        signal.throwIfAborted();
        const detail =
          e instanceof Fault
            ? e.detail
            : e instanceof RpcError
              ? `Codex did not answer: ${excerpt(e.message)}`
              : "Codex did not answer.";
        return { state: "error", models: [], account: null, detail };
      }
    },

    async usage(signal) {
      if (!env.find("codex")) return null;
      return withServer(signal, async (rpc) => {
        const read = obj(await rpc.request("account/read", {}, signal));
        if (read["account"] === null || read["account"] === undefined) return null;
        // A background read: the reset credits' details are not wanted, only how many there are.
        return readingOf(await rpc.request("account/rateLimits/read", { excludeResetCreditDetails: true }, signal));
      });
    },

    signIn(signal) {
      return withServer(signal, async (rpc) => {
        let finish: (outcome: Fault | null) => void = () => undefined;
        const finished = new Promise<Fault | null>((resolve) => (finish = resolve));
        // This server is Jukpo's own and runs one login, so any completion is this one's (it can arrive before the
        // start's answer is read).
        rpc.onNotification = (method, params) => {
          const p = obj(params);
          if (method !== "account/login/completed") return;
          const why = text(p["error"]) ?? "it gave no reason";
          finish(
            p["success"] === true
              ? null
              : new Fault("FAILED", `Signing in with ChatGPT did not finish: ${excerpt(why)}`),
          );
        };
        const started = obj(
          await rpc.request("account/login/start", { type: "chatgpt" }, signal).catch((e: unknown) => {
            throw e instanceof RpcError
              ? new Fault("FAILED", `Signing in with ChatGPT did not start: ${excerpt(e.message)}`)
              : e;
          }),
        );
        env.openUrl(text(started["authUrl"]) ?? "");
        const outcome = await whileLive(signal, Promise.race([finished, rpc.dies()]));
        if (outcome) throw outcome;
      });
    },

    stream(job: Job, onText, signal, onActivity, onPlan) {
      return withServer(signal, async (rpc, folder) => {
        const { model, effort } = splitModel(job.model);
        const started = obj(
          await rpc
            .request(
              "thread/start",
              {
                cwd: folder,
                baseInstructions: systemPrompt(job.system, { json: job.json, textOnly: true }),
                sandbox: "read-only",
                approvalPolicy: "never",
                ephemeral: true,
                ...(model ? { model } : {}),
              },
              signal,
            )
            .catch((e: unknown) => {
              throw e instanceof RpcError ? new Fault("FAILED", `Codex could not start: ${excerpt(e.message)}`) : e;
            }),
        );
        const thread = obj(started["thread"])["id"];
        let finish: (outcome: Fault | null) => void = () => undefined;
        const ended = new Promise<Fault | null>((resolve) => (finish = resolve));
        let turn: unknown;
        // Items that are not the answer: an agent message's commentary ("let me look at...") and anything that is not
        // an agent message.
        const notAnswer = new Set<unknown>();
        let tokens: Tokens = NO_TOKENS;
        rpc.onNotification = (method, params) => {
          const p = obj(params);
          // The account's limits as this turn spends them: a sparse snapshot, so only the windows it names are said.
          if (method === "account/rateLimits/updated") {
            const windows = usageOf({ rateLimits: p["rateLimits"] });
            if (windows) onPlan?.(windows);
            return;
          }
          if (p["threadId"] !== thread) return;
          if (method === "thread/tokenUsage/updated") tokens = tokensOf(p["tokenUsage"]);
          const activity = activityOf(method, p);
          if (activity) onActivity?.(activity, thoughtOf(method, p) ?? undefined);
          if (method === "item/started") {
            const item = obj(p["item"]);
            if (item["type"] !== "agentMessage" || item["phase"] === "commentary") notAnswer.add(item["id"]);
          } else if (method === "item/agentMessage/delta") {
            turn = p["turnId"];
            const piece = text(p["delta"]);
            if (piece && !notAnswer.has(p["itemId"])) onText(piece);
          } else if (method === "error" && p["willRetry"] !== true && isUnauthorized(p["error"])) {
            finish(SIGNED_OUT);
          } else if (method === "turn/completed") {
            const done = obj(p["turn"]);
            if (done["status"] === "interrupted")
              finish(new Fault("FAILED", "Codex stopped before it finished answering."));
            else if (done["status"] !== "failed") finish(null);
            else
              finish(
                isUnauthorized(done["error"])
                  ? SIGNED_OUT
                  : new Fault(
                      "FAILED",
                      `Codex could not answer: ${excerpt(text(obj(done["error"])["message"]) ?? "it gave no reason")}`,
                    ),
              );
          }
        };
        const answer = rpc
          .request(
            "turn/start",
            {
              threadId: thread,
              input: [{ type: "text", text: transcript(job.messages) }],
              ...(effort ? { effort } : {}),
            },
            signal,
          )
          .catch((e: unknown) => {
            throw e instanceof RpcError ? new Fault("FAILED", `Codex could not answer: ${excerpt(e.message)}`) : e;
          });
        try {
          const outcome = await whileLive(signal, Promise.race([ended, answer.then(() => ended), rpc.dies()]));
          if (outcome) throw outcome;
        } catch (e) {
          // Stopped: tell the server so, then the process is ended.
          if (signal.aborted && turn !== undefined)
            void rpc
              .request("turn/interrupt", { threadId: thread, turnId: turn }, new AbortController().signal)
              .catch(() => undefined);
          throw e;
        }
        return tokens;
      });
    },
  };
}
