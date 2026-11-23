/** Fake CLIs for the e2e tests, found on a PATH of their own under a HOME of their own, so no test reaches the real ones. */
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { installFakeClaude } from "../../src/desktop/models/fake-claude";

const CODEX = (account: string, models: string) => `#!/usr/bin/env node
if (process.argv[2] === "mcp") { console.log("[]"); process.exit(0); }
const rl = require("node:readline").createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  const reply = (result) => console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
  if (m.method === "initialize") reply({ userAgent: "fake" });
  if (m.method === "account/read") reply({ account: ${account} });
  if (m.method === "model/list") reply({ data: ${models} });
});
`;

const effort = (e: string) => ({ reasoningEffort: e });
const LEVELLED = JSON.stringify([{ model: "gpt-5.5", displayName: "GPT-5.5", supportedReasoningEfforts: ["low", "medium", "high"].map(effort) }, { model: "gpt-mini", displayName: "GPT Mini", supportedReasoningEfforts: [] }]);

/** Which of the providers' states a test wants to see. */
export type Scene =
  /** Claude signed in (3 models), Codex signed out, no Antigravity: the models diagnostics test's. */
  | "signed-in-claude"
  /** Claude signed out (and able to sign in), Codex signed in with models at levels, no Antigravity. */
  | "settings";

export async function fakeEnvironment(root: string, scene: Scene) {
  const bin = join(root, "fakebin");
  const codex = join(bin, "codex");
  if (scene === "signed-in-claude") {
    await installFakeClaude(bin, { auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" }, reply: ["Hi ", "there"] });
    await writeFile(codex, CODEX("null", "[]"));
  } else {
    await installFakeClaude(bin, { auth: { loggedIn: false }, login: "ok", reply: ["ok"] });
    await writeFile(codex, CODEX('{ type: "chatgpt", email: "c@d.e", planType: "plus" }', LEVELLED));
  }
  await chmod(codex, 0o755);
  const home = join(root, "fakehome");
  await mkdir(home, { recursive: true });
  return { PATH: `${bin}:${dirname(process.execPath)}`, HOME: home };
}
