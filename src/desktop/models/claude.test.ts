import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { displayName, parseLine, replyArguments, createClaude } from "./claude";
import { installFakeClaude, type FakeClaudeConfig } from "./fake-claude";
import { testEnvironment } from "./fakes";
import { Fault } from "./fault";
import type { Job } from "./provider";

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "jukpo-claude-"))); // the real place: a temp folder may be reached through a link or a short name
});
afterEach(() => rm(root, { recursive: true, force: true }));

const signedIn: FakeClaudeConfig = { auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" }, models: { sonnet: "claude-sonnet-4-5-20250929", opus: "claude-opus-5-5", haiku: "claude-haiku-4-5" } };
const live = () => new AbortController().signal;
const job = (over: Partial<Job> = {}): Job => ({ model: "haiku", system: "You teach.", messages: [{ role: "user", content: "hi" }], json: false, ...over });

async function setup(config: FakeClaudeConfig | null) {
  const bin = join(root, "bin");
  const fake = config ? await installFakeClaude(bin, config) : null;
  const env = testEnvironment(root, { path: bin, home: join(root, "home"), platform: process.platform });
  return { fake, env, claude: createClaude(env) };
}

describe("Claude's status", () => {
  it("is not-installed when there is no claude to run", async () => {
    const { claude } = await setup(null);
    expect(await claude.status(live())).toEqual({ state: "not-installed", models: [], account: null, detail: null });
  });

  it("is signed-out when it says nobody is logged in, or says nothing readable", async () => {
    let { claude } = await setup({ auth: { loggedIn: false } });
    expect((await claude.status(live())).state).toBe("signed-out");
    root = await realpath(await mkdtemp(join(tmpdir(), "jukpo-claude-"))); // the real place: a temp folder may be reached through a link or a short name
    ({ claude } = await setup({ auth: null }));
    expect((await claude.status(live())).state).toBe("signed-out");
  });

  it("is available with the account line and the models by alias, and sends no prompt to find them", async () => {
    const { claude, fake } = await setup(signedIn);
    expect(await claude.status(live())).toEqual({
      state: "available", account: "a@b.c · pro", detail: null,
      models: [{ id: "sonnet", name: "Sonnet" }, { id: "opus", name: "Opus" }, { id: "haiku", name: "Haiku" }],
    });
    expect((await fake!.calls()).map((c) => c.args.join(" "))).toEqual(["auth status --json"]);
  });

  it("names models as a person reads them", () => {
    expect(displayName("claude-opus-5-5")).toBe("Opus 5.5");
    expect(displayName("claude-sonnet-4-5-20250929")).toBe("Sonnet 4.5");
    expect(displayName("claude-haiku-4")).toBe("Haiku 4");
    expect(displayName("opus")).toBe("Opus");
  });
});

describe("a Claude reply", () => {
  it("runs claude -p with no tools, servers, settings or saved session, in Jukpo's own folder, the system prompt in a file and the conversation on stdin", async () => {
    const { claude, fake } = await setup({ ...signedIn, reply: ["Hel", "lo"] });
    const pieces: string[] = [];
    await claude.stream(job({ json: true, messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }] }), (t) => pieces.push(t), live());
    expect(pieces).toEqual(["Hel", "lo"]);
    const [call] = await fake!.calls();
    const after = (flag: string) => call!.args[call!.args.indexOf(flag) + 1];
    expect(after("--tools")).toBe("");
    expect(after("--setting-sources")).toBe("");
    expect(after("--model")).toBe("haiku");
    expect(call!.args).toEqual(expect.arrayContaining(["-p", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]));
    expect(call!.cwd).toBe(join(root, "work"));
    expect(call!.input).toBe("User:\na\n\nAssistant:\nb\n\nUser:\nc");
    expect(call!.system).toBe("You teach.\n\nReply with one JSON value and nothing else: no prose before or after it and no code fence.");
    // The prompt file is gone afterwards.
    for (const folder of await readdir(root)) if (folder.startsWith("scratch-")) expect(await readdir(join(root, folder))).toEqual([]);
  });

  it("an error result is FAILED with Claude Code's words", async () => {
    const { claude } = await setup({ ...signedIn, error: "Claude usage limit reached" });
    const error = await claude.stream(job(), () => undefined, live()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Fault);
    expect((error as Fault).message).toBe("FAILED: Claude Code could not answer: Claude usage limit reached");
  });

  it("a process that stops without a result explains itself, without paths", async () => {
    const { claude } = await setup({ ...signedIn, crash: "cannot read /home/kay/.claude/x" });
    await expect(claude.stream(job(), () => undefined, live())).rejects.toThrow("FAILED: Claude Code stopped without a reply: cannot read <path>");
  });

  it("without claude it is NOT_INSTALLED", async () => {
    const { claude } = await setup(null);
    await expect(claude.stream(job(), () => undefined, live())).rejects.toThrow(/^NOT_INSTALLED/);
  });

  it("stopping kills the process and rejects with the signal's reason", async () => {
    const { claude, fake } = await setup({ ...signedIn, reply: ["partial"], hang: true });
    const controller = new AbortController();
    const reply = claude.stream(job(), () => controller.abort(new Fault("STOPPED", "Stopped.")), controller.signal);
    await expect(reply).rejects.toThrow("STOPPED: Stopped.");
    const [call] = await fake!.calls();
    await new Promise((r) => setTimeout(r, 100));
    expect(() => process.kill(call!.pid, 0)).toThrow(); // no longer running
  });

  it("the arguments say what they must even for a long system prompt (it is a file, not an argument)", () => {
    expect(replyArguments("opus", "/x/system.txt").join(" ")).not.toContain("You teach");
  });

  it("reads stream-json lines: text, the end, an error result, and nothing else", () => {
    expect(parseLine('{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}}')).toEqual({ text: "Hi" });
    expect(parseLine('{"type":"stream_event","event":{"type":"message_start"}}')).toBeNull();
    expect(parseLine('{"type":"result","is_error":false,"result":"Hi"}')).toEqual({ end: true });
    expect(parseLine('{"type":"result","is_error":true,"result":""}')).toEqual({ error: "it gave no reason" });
    expect(parseLine("not json")).toBeNull();
  });
});

describe("signing in to Claude", () => {
  it("runs claude's own login and succeeds when it ends and Claude Code is signed in", async () => {
    const { claude, fake } = await setup({ auth: { loggedIn: false }, login: "ok", models: signedIn.models! });
    await claude.signIn(live());
    expect((await fake!.calls()).some((c) => c.args.join(" ") === "auth login --claudeai")).toBe(true);
    expect((await claude.status(live())).account).toBe("new@example.com · max");
  });

  it("fails with the sign-in address when login ends without signing in", async () => {
    const { claude } = await setup({ auth: { loggedIn: false }, login: "fail" });
    await expect(claude.signIn(live())).rejects.toThrow("Signing in with Claude did not finish. If the browser did not open, sign in at https://claude.ai/oauth/authorize?code=1&x=2");
  });

  it("times out when the person never finishes, ending the process", async () => {
    const { claude, fake } = await setup({ auth: { loggedIn: false }, login: "hang" });
    const reason = new Fault("TIMEOUT", "Signing in was not finished in time.");
    await expect(claude.signIn(timeoutSignal(150, reason))).rejects.toThrow("TIMEOUT");
    const [call] = await fake!.calls();
    await new Promise((r) => setTimeout(r, 100));
    expect(() => process.kill(call!.pid, 0)).toThrow();
  });
});

function timeoutSignal(ms: number, reason: Fault): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(reason), ms);
  return controller.signal;
}

describe("a Claude reply that thinks first", () => {
  it("reads thinking and tool events as activity, never as text", () => {
    const event = (e: unknown) => JSON.stringify({ type: "stream_event", event: e });
    expect(parseLine(event({ type: "content_block_start", content_block: { type: "thinking" } }))).toEqual({ activity: "thinking" });
    expect(parseLine(event({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "a thought" } }))).toEqual({ activity: "thinking", thought: "a thought" });
    expect(parseLine(event({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "" } }))).toEqual({ activity: "thinking" });
    expect(parseLine(event({ type: "content_block_delta", delta: { type: "signature_delta", signature: "x" } }))).toEqual({ activity: "thinking" });
    expect(parseLine(event({ type: "content_block_start", content_block: { type: "tool_use" } }))).toEqual({ activity: "working" });
    expect(parseLine(event({ type: "content_block_delta", delta: { type: "input_json_delta", partial_json: "{" } }))).toEqual({ activity: "working" });
    expect(parseLine(event({ type: "content_block_start", content_block: { type: "text" } }))).toBeNull();
    expect(parseLine(event({ type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } }))).toEqual({ text: "Hi" });
  });

  it("reports thinking as activity while a fake CLI thinks, then gives only its text", async () => {
    const { claude } = await setup({ ...signedIn, thinkMs: 250, reply: ["Hi ", "there"] });
    const pieces: string[] = [];
    const kinds: string[] = [];
    await claude.stream(job(), (t) => pieces.push(t), live(), (k) => kinds.push(k));
    expect(pieces).toEqual(["Hi ", "there"]);
    expect(kinds.length).toBeGreaterThan(1);
    expect(new Set(kinds)).toEqual(new Set(["thinking"]));
  });
});
