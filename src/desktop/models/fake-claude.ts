/**
 * A fake `claude` executable for tests: a Node script written into a folder
 * that a test puts on its PATH, behaving as `claude.json` beside it says, and
 * logging every call (arguments, working folder, input, the system prompt
 * file's text) to `claude.log`. Also used by the e2e test's fake environment.
 */
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface FakeClaudeConfig {
  /** What `auth status --json` prints; `null` makes the command fail. */
  auth: { loggedIn: boolean; email?: string; subscriptionType?: string } | null;
  /** The model id each alias stands for. */
  models?: Record<string, string>;
  /** The pieces of a reply. */
  reply?: string[];
  /** An error result instead of the end of the reply. */
  error?: string;
  /** Stays alive after the first piece, until killed. */
  hang?: boolean;
  /** Exits with this code and a line on stderr, without a result. */
  crash?: string;
  /**
   * Replies chosen by what was asked: the first whose `when` is in the system prompt or the message answers; anything
   * else gets the plain fields above. Each may stream its pieces slowly (`pieceDelayMs`), fail or hang after its
   * pieces, as the top level does, or (`holdUntil`) stream its pieces and then end only once `release` has been called
   * with that name: a test that looks at a reply under way chooses when it ends, however slow the machine. `holdAt`
   * holds it before that piece instead of before the end: a test that looks at a reply half written (a lesson's card 2
   * still to come) chooses when the rest comes.
   */
  replies?: {
    when: string;
    reply: string[];
    pieceDelayMs?: number;
    thinkMs?: number;
    thought?: string;
    error?: string;
    hang?: boolean;
    holdUntil?: string;
    holdAt?: number;
  }[];
  /**
   * Thinks for this many milliseconds (thinking events, no text) before the first piece, as a reasoning model does;
   * also per reply in `replies`.
   */
  thinkMs?: number;
  /** The text of each thinking event (also per reply in `replies`); "(private thought)" if absent. */
  thought?: string;
  /** Milliseconds between the pieces of the plain reply. */
  pieceDelayMs?: number;
  /** What `auth login` does: succeeds (and signs in), fails, or never ends. */
  login?: "ok" | "fail" | "hang";
  /**
   * The `rate_limits` a `get_usage` control request is answered with; absent, the answer says plan limits do not apply.
   */
  usage?: Record<string, unknown>;
  /** Never answers a control request (stays alive until killed). */
  usageHang?: boolean;
  /** Answers a control request with an error, as a CLI that does not know it. */
  usageError?: boolean;
}

const SCRIPT = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const read = () => JSON.parse(fs.readFileSync(path.join(__dirname, "claude.json"), "utf8"));
const cfg = read();
const args = process.argv.slice(2);
const log = (entry) => fs.appendFileSync(
  path.join(__dirname, "claude.log"),
  JSON.stringify({ pid: process.pid, cwd: process.cwd(), args, ...entry }) + "\\n",
);
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
if (args[0] === "auth" && args[1] === "status") {
  log({});
  if (!cfg.auth) process.exit(1);
  out(cfg.auth);
} else if (args[0] === "auth" && args[1] === "login") {
  log({});
  if (cfg.login === "hang") { setInterval(() => {}, 1000); }
  else if (cfg.login === "ok") {
    cfg.auth = { loggedIn: true, email: "new@example.com", subscriptionType: "max" };
    fs.writeFileSync(path.join(__dirname, "claude.json"), JSON.stringify(cfg));
    process.stdout.write("Opening browser to sign in\\n");
  } else {
    process.stderr.write("Open https://claude.ai/oauth/authorize?code=1&x=2 to sign in\\n");
    process.exit(1);
  }
} else if (args.includes("--input-format")) {
  // Control requests on its input, one per line, each answered as it comes (its input stays open, as an SDK host's
  // does). \`usageHang\` never answers; \`usageError\` answers as an older CLI that does not know the request.
  let input = "";
  let logged = "";
  process.stdin.on("data", (c) => {
    input += c;
    const lines = input.split("\\n");
    input = lines.pop();
    for (const line of lines.filter(Boolean)) {
      logged += line;
      log({ control: logged });
      const m = JSON.parse(line);
      if (m.type !== "control_request" || m.request.subtype !== "get_usage") continue;
      const cfg = read();
      if (cfg.usageHang) continue;
      if (cfg.usageError) {
        out({
          type: "control_response",
          response: { subtype: "error", request_id: m.request_id, error: "Unknown subtype: get_usage" },
        });
        continue;
      }
      const limits = cfg.usage;
      out({
        type: "control_response",
        response: {
          subtype: "success",
          request_id: m.request_id,
          response: {
            session: { total_cost_usd: 0 },
            subscription_type: limits ? "max" : null,
            rate_limits_available: !!limits,
            rate_limits: limits || null,
            behaviors: null,
          },
        },
      });
    }
  });
  process.stdin.on("end", () => process.exit(0));
  setInterval(() => {}, 1000);
} else {
  let input = "";
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => {
    const model = args[args.indexOf("--model") + 1];
    const file = args[args.indexOf("--system-prompt-file") + 1];
    const system = fs.readFileSync(file, "utf8");
    log({ input, system });
    if (cfg.crash) { process.stderr.write(cfg.crash + "\\n"); process.exit(2); }
    out({ type: "system", subtype: "init", model: (cfg.models || {})[model] || model });
    if (input === ".") { setInterval(() => {}, 1000); return; }
    const spec = (cfg.replies || []).find((r) => input.includes(r.when) || system.includes(r.when)) || cfg;
    // A reply may say __GOAL__ where the asker words go (the JSON string the user message carries), so a test can have
    // a Space named for what it asked for.
    const asked = /string: ("(?:[^"\\\\]|\\\\.)*")/.exec(input);
    const goal = asked ? asked[1].slice(1, -1) : "";
    const pieces = (spec.reply || ["ok"]).map((p) => p.split("__GOAL__").join(goal));
    const delay = spec.pieceDelayMs !== undefined ? spec.pieceDelayMs : cfg.pieceDelayMs || 0;
    let i = 0;
    const thinkMs = spec.thinkMs !== undefined ? spec.thinkMs : cfg.thinkMs || 0;
    const stopThinkingAt = Date.now() + thinkMs;
    const think = () => {
      if (Date.now() >= stopThinkingAt) return next();
      const thought = spec.thought !== undefined ? spec.thought : cfg.thought || "(private thought)";
      out({
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: thought } },
      });
      setTimeout(think, 100);
    };
    const holdAt = spec.holdAt !== undefined ? spec.holdAt : pieces.length;
    const next = () => {
      const released = !spec.holdUntil || fs.existsSync(path.join(__dirname, "release-" + spec.holdUntil));
      if (i === holdAt && !released) return void setTimeout(next, 30);
      if (i < pieces.length) {
        out({
          type: "stream_event",
          event: { type: "content_block_delta", delta: { type: "text_delta", text: pieces[i++] } },
        });
        return void setTimeout(next, delay);
      }
      if (spec.hang) { setInterval(() => {}, 1000); return; }
      out({ type: "result", is_error: !!spec.error, result: spec.error || pieces.join("") });
    };
    if (thinkMs > 0) think(); else next();
  });
}
`;

/** Writes the fake into `folder` (made if missing) and returns how to change it and read its log. */
export async function installFakeClaude(folder: string, config: FakeClaudeConfig) {
  await mkdir(folder, { recursive: true });
  // Off Windows the script is the executable. On Windows the executable is npm's kind of shim, `claude.cmd`, which runs
  // the script with node: the way a real npm-installed CLI is run there, and the one way the launcher starts anything
  // that is not a .exe.
  const windows = process.platform === "win32";
  const script = join(folder, windows ? "claude.js" : "claude");
  await writeFile(script, SCRIPT);
  await chmod(script, 0o755);
  if (windows) await writeFile(join(folder, "claude.cmd"), '@ECHO off\r\nnode "%dp0%\\claude.js" %*\r\n');
  const configFile = join(folder, "claude.json");
  await writeFile(configFile, JSON.stringify(config));
  return {
    script,
    configure: (next: FakeClaudeConfig) => writeFile(configFile, JSON.stringify(next)),
    config: async (): Promise<FakeClaudeConfig> => JSON.parse(await readFile(configFile, "utf8")),
    /** Lets every reply held with this `holdUntil` name end (and any later one with it end at once). */
    release: (name: string) => writeFile(join(folder, `release-${name}`), ""),
    /** Every call it has had, oldest first. */
    calls: async () =>
      (await readFile(join(folder, "claude.log"), "utf8").catch(() => ""))
        .split("\n")
        .filter(Boolean)
        .map(
          (
            l,
          ): {
            pid: number;
            cwd: string;
            args: string[];
            input?: string;
            control?: string;
            system?: string;
          } => JSON.parse(l),
        ),
  };
}
