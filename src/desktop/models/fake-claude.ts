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
  /** What `auth login` does: succeeds (and signs in), fails, or never ends. */
  login?: "ok" | "fail" | "hang";
}

const SCRIPT = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const read = () => JSON.parse(fs.readFileSync(path.join(__dirname, "claude.json"), "utf8"));
const cfg = read();
const args = process.argv.slice(2);
const log = (entry) => fs.appendFileSync(path.join(__dirname, "claude.log"), JSON.stringify({ pid: process.pid, cwd: process.cwd(), args, ...entry }) + "\\n");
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
} else {
  let input = "";
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => {
    const model = args[args.indexOf("--model") + 1];
    const file = args[args.indexOf("--system-prompt-file") + 1];
    log({ input, system: fs.readFileSync(file, "utf8") });
    if (cfg.crash) { process.stderr.write(cfg.crash + "\\n"); process.exit(2); }
    out({ type: "system", subtype: "init", model: (cfg.models || {})[model] || model });
    if (input === ".") { setInterval(() => {}, 1000); return; }
    const pieces = cfg.reply || ["ok"];
    pieces.forEach((text, i) => {
      out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
    });
    if (cfg.hang) { setInterval(() => {}, 1000); return; }
    out({ type: "result", is_error: !!cfg.error, result: cfg.error || pieces.join("") });
  });
}
`;

/** Writes the fake into `folder` (made if missing) and returns how to change it and read its log. */
export async function installFakeClaude(folder: string, config: FakeClaudeConfig) {
  await mkdir(folder, { recursive: true });
  const script = join(folder, "claude");
  await writeFile(script, SCRIPT);
  await chmod(script, 0o755);
  const configFile = join(folder, "claude.json");
  await writeFile(configFile, JSON.stringify(config));
  return {
    script,
    configure: (next: FakeClaudeConfig) => writeFile(configFile, JSON.stringify(next)),
    config: async () => JSON.parse(await readFile(configFile, "utf8")) as FakeClaudeConfig,
    /** Every call it has had, oldest first. */
    calls: async () => (await readFile(join(folder, "claude.log"), "utf8").catch(() => "")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as { pid: number; cwd: string; args: string[]; input?: string; system?: string }),
  };
}
