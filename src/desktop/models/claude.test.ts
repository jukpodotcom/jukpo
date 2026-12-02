import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { displayName, parseLine, readingOf, replyArguments, createClaude, usageOf, USAGE_ARGUMENTS } from "./claude";
import { installFakeClaude, type FakeClaudeConfig } from "./fake-claude";
import { testEnvironment } from "./fakes";
import { Fault } from "./fault";
import type { Job } from "./provider";

let root: string;
beforeEach(async () => {
  // the real place: a temp folder may be reached through a link or a short name
  root = await realpath(await mkdtemp(join(tmpdir(), "jukpo-claude-")));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const signedIn: FakeClaudeConfig = {
  auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" },
  models: { sonnet: "claude-sonnet-4-5-20250929", opus: "claude-opus-5-5", haiku: "claude-haiku-4-5" },
};
const live = () => new AbortController().signal;
const job = (over: Partial<Job> = {}): Job => ({
  model: "haiku",
  system: "You teach.",
  messages: [{ role: "user", content: "hi" }],
  json: false,
  ...over,
});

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
    // the real place: a temp folder may be reached through a link or a short name
    root = await realpath(await mkdtemp(join(tmpdir(), "jukpo-claude-")));
    ({ claude } = await setup({ auth: null }));
    expect((await claude.status(live())).state).toBe("signed-out");
  });

  it("is available with the account line and the models by alias, and sends no prompt to find them", async () => {
    const { claude, fake } = await setup(signedIn);
    expect(await claude.status(live())).toEqual({
      state: "available",
      account: "a@b.c · pro",
      detail: null,
      models: [
        { id: "sonnet", name: "Sonnet" },
        { id: "opus", name: "Opus" },
        { id: "haiku", name: "Haiku" },
      ],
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
  it(
    "runs claude -p with no tools, servers, settings or saved session, in " +
      "Jukpo's own folder, the system prompt in a file and the conversation on " +
      "stdin",
    async () => {
      const { claude, fake } = await setup({ ...signedIn, reply: ["Hel", "lo"] });
      const pieces: string[] = [];
      await claude.stream(
        job({
          json: true,
          messages: [
            { role: "user", content: "a" },
            { role: "assistant", content: "b" },
            { role: "user", content: "c" },
          ],
        }),
        (t) => pieces.push(t),
        live(),
      );
      expect(pieces).toEqual(["Hel", "lo"]);
      const [call] = await fake!.calls();
      const after = (flag: string) => call!.args[call!.args.indexOf(flag) + 1];
      expect(after("--tools")).toBe("");
      expect(after("--setting-sources")).toBe("");
      expect(after("--model")).toBe("haiku");
      expect(call!.args).toEqual(
        expect.arrayContaining(["-p", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]),
      );
      expect(call!.cwd).toBe(join(root, "work"));
      expect(call!.input).toBe("User:\na\n\nAssistant:\nb\n\nUser:\nc");
      expect(call!.system).toBe(
        "You teach.\n\nReply with one JSON value and nothing else: no prose before or after it and no code fence.",
      );
      // The prompt file is gone afterwards.
      for (const folder of await readdir(root))
        if (folder.startsWith("scratch-")) expect(await readdir(join(root, folder))).toEqual([]);
    },
  );

  it("an error result is FAILED with Claude Code's words", async () => {
    const { claude } = await setup({ ...signedIn, error: "Claude usage limit reached" });
    const error = await claude.stream(job(), () => undefined, live()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Fault);
    expect((error as Fault).message).toBe("FAILED: Claude Code could not answer: Claude usage limit reached");
  });

  it("a process that stops without a result explains itself, without paths", async () => {
    const { claude } = await setup({ ...signedIn, crash: "cannot read /home/kay/.claude/x" });
    await expect(claude.stream(job(), () => undefined, live())).rejects.toThrow(
      "FAILED: Claude Code stopped without a reply: cannot read <path>",
    );
  });

  it("without claude it is NOT_INSTALLED, pointing at the install guide Settings shows", async () => {
    const { claude } = await setup(null);
    await expect(claude.stream(job(), () => undefined, live())).rejects.toThrow(
      "NOT_INSTALLED: Claude Code is not installed. Install it from " +
        "https://code.claude.com/docs/en/setup, then check again.",
    );
  });

  it("stopping kills the process and rejects with the signal's reason", async () => {
    const { claude, fake } = await setup({ ...signedIn, reply: ["partial"], hang: true });
    const controller = new AbortController();
    const reply = claude.stream(job(), () => controller.abort(new Fault("STOPPED", "Stopped.")), controller.signal);
    await expect(reply).rejects.toThrow("STOPPED: Stopped.");
    const [call] = await fake!.calls();
    await vi.waitFor(() => expect(() => process.kill(call!.pid, 0)).toThrow()); // no longer running
  });

  it("the arguments say what they must even for a long system prompt (it is a file, not an argument)", () => {
    expect(replyArguments("opus", "/x/system.txt").join(" ")).not.toContain("You teach");
  });

  it("reads stream-json lines: text, the end, an error result, and nothing else", () => {
    expect(
      parseLine(
        '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}}',
      ),
    ).toEqual({ text: "Hi" });
    expect(parseLine('{"type":"stream_event","event":{"type":"message_start"}}')).toBeNull();
    expect(parseLine('{"type":"result","is_error":false,"result":"Hi"}')).toEqual({
      end: true,
      tokens: { prompt: null, cached: null, output: null },
    });
    // Its usage, for the call log: the prompt is what was sent fresh, written to the cache and read from it.
    expect(
      parseLine(
        '{"type":"result","is_error":false,"result":"Hi","usage":{"input_tokens":3,' +
          '"cache_creation_input_tokens":100,"cache_read_input_tokens":1400,"output_tokens":250}}',
      ),
    ).toEqual({ end: true, tokens: { prompt: 1503, cached: 1400, output: 250 } });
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
    await expect(claude.signIn(live())).rejects.toThrow(
      "Signing in with Claude did not finish. If the browser did not open, sign " +
        "in at https://claude.ai/oauth/authorize?code=1&x=2",
    );
  });

  it("times out when the person never finishes, ending the process", async () => {
    const { claude, fake } = await setup({ auth: { loggedIn: false }, login: "hang" });
    const reason = new Fault("TIMEOUT", "Signing in was not finished in time.");
    await expect(claude.signIn(timeoutSignal(150, reason))).rejects.toThrow("TIMEOUT");
    const [call] = await fake!.calls();
    await vi.waitFor(() => expect(() => process.kill(call!.pid, 0)).toThrow());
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
    expect(parseLine(event({ type: "content_block_start", content_block: { type: "thinking" } }))).toEqual({
      activity: "thinking",
    });
    expect(
      parseLine(event({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "a thought" } })),
    ).toEqual({ activity: "thinking", thought: "a thought" });
    expect(parseLine(event({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "" } }))).toEqual({
      activity: "thinking",
    });
    expect(
      parseLine(event({ type: "content_block_delta", delta: { type: "signature_delta", signature: "x" } })),
    ).toEqual({ activity: "thinking" });
    expect(parseLine(event({ type: "content_block_start", content_block: { type: "tool_use" } }))).toEqual({
      activity: "working",
    });
    expect(
      parseLine(event({ type: "content_block_delta", delta: { type: "input_json_delta", partial_json: "{" } })),
    ).toEqual({ activity: "working" });
    expect(parseLine(event({ type: "content_block_start", content_block: { type: "text" } }))).toBeNull();
    expect(parseLine(event({ type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } }))).toEqual({
      text: "Hi",
    });
  });

  it("reports thinking as activity while a fake CLI thinks, then gives only its text", async () => {
    const { claude } = await setup({ ...signedIn, thinkMs: 250, reply: ["Hi ", "there"] });
    const pieces: string[] = [];
    const kinds: string[] = [];
    await claude.stream(
      job(),
      (t) => pieces.push(t),
      live(),
      (k) => kinds.push(k),
    );
    expect(pieces).toEqual(["Hi ", "there"]);
    expect(kinds.length).toBeGreaterThan(1);
    expect(new Set(kinds)).toEqual(new Set(["thinking"]));
  });
});

/** What Claude Code 2.1 answers `get_usage` with for a Max plan (recorded shape; values made up). */
const MAX_LIMITS = {
  five_hour: { utilization: 42, resets_at: "2026-11-23T18:00:00.000Z" },
  seven_day: { utilization: 10.5, resets_at: "2026-11-27T09:00:00.000Z" },
  seven_day_oauth_apps: null,
  seven_day_opus: { utilization: null, resets_at: null },
  seven_day_sonnet: { utilization: 3, resets_at: null },
  model_scoped: [
    { display_name: "Fable", utilization: 7, resets_at: "2026-11-27T09:00:00.000Z" },
    { display_name: "", utilization: 1, resets_at: null },
  ],
  extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null, currency: null },
};
const answer = (response: unknown, subtype = "success", id = "jukpo-usage") =>
  JSON.stringify({ type: "control_response", response: { subtype, request_id: id, response } });

describe("Claude's plan usage", () => {
  it(
    "reads each window it reports: the five-hour one, the weekly ones, a model " +
      "family's and a model's; a window with no utilization is left out",
    () => {
      const out = usageOf(
        [
          "not json",
          JSON.stringify({ type: "system" }),
          answer({ rate_limits_available: true, rate_limits: MAX_LIMITS }),
        ].join("\n"),
      );
      expect(out).toEqual([
        { minutes: 300, scope: null, usedPercent: 42, resetsAt: Date.parse("2026-11-23T18:00:00.000Z") },
        { minutes: 10_080, scope: null, usedPercent: 10.5, resetsAt: Date.parse("2026-11-27T09:00:00.000Z") },
        { minutes: 10_080, scope: "Sonnet", usedPercent: 3, resetsAt: null },
        { minutes: 10_080, scope: "Fable", usedPercent: 7, resetsAt: Date.parse("2026-11-27T09:00:00.000Z") },
      ]);
    },
  );

  it("says the plan and whether extra usage is on, but not what was spent (its unit is not said)", () => {
    expect(
      readingOf(
        answer({
          subscription_type: "max",
          rate_limits_available: true,
          rate_limits: {
            ...MAX_LIMITS,
            extra_usage: { is_enabled: true, monthly_limit: 50, used_credits: 12.5, currency: "USD" },
          },
        }),
      ),
    ).toMatchObject({
      plan: "max",
      facts: [{ label: "Extra usage", value: "On" }],
    });
    expect(readingOf(answer({ rate_limits_available: true, rate_limits: MAX_LIMITS }))).toMatchObject({
      plan: null,
      facts: [{ label: "Extra usage", value: "Off" }],
    });
  });

  it("keeps a reported word short and plain, and a window's minutes whole and its reset within a month", () => {
    const long = "x".repeat(300);
    const read = readingOf(
      answer({
        subscription_type: `max\u0007${long}`,
        rate_limits_available: true,
        rate_limits: {
          five_hour: { utilization: 5, resets_at: new Date(Date.now() + 90 * 86_400_000).toISOString() },
          model_scoped: [{ display_name: long, utilization: 1, resets_at: null }],
        },
      }),
    );
    expect(read?.plan?.length).toBeLessThanOrEqual(24);
    expect(read?.plan?.includes(String.fromCharCode(7))).toBe(false);
    expect(read?.windows?.[0]?.resetsAt).toBeNull();
    expect(read?.windows?.[1]?.scope?.length).toBe(40);
  });

  it(
    "is nothing when the limits do not apply (an API key, signed out), the " +
      "request failed, or the answer is someone else's",
    () => {
      expect(usageOf(answer({ rate_limits_available: false, rate_limits: null }))).toBeNull();
      expect(usageOf(answer({ error: "no" }, "error"))).toBeNull();
      expect(usageOf(answer({ rate_limits_available: true, rate_limits: MAX_LIMITS }, "success", "other"))).toBeNull();
      expect(usageOf(answer({ rate_limits_available: true, rate_limits: { five_hour: null } }))).toBeNull();
      expect(usageOf("")).toBeNull();
    },
  );

  it(
    "asks Claude Code with one control request and nothing loaded, sends no " + "prompt, and reads its answer",
    async () => {
      const { fake, claude } = await setup({
        ...signedIn,
        usage: { five_hour: { utilization: 61, resets_at: "2026-11-23T18:00:00Z" } },
      });
      expect(await claude.usage!(live())).toEqual({
        plan: "max",
        windows: [{ minutes: 300, scope: null, usedPercent: 61, resetsAt: Date.parse("2026-11-23T18:00:00Z") }],
        facts: [],
      });
      const [call] = await fake!.calls();
      expect(call?.args).toEqual([...USAGE_ARGUMENTS]);
      expect(call?.args).not.toContain("--model");
      expect(call?.input).toBeUndefined();
      expect(JSON.parse(call?.control ?? "")).toEqual({
        type: "control_request",
        request_id: "jukpo-usage",
        request: { subtype: "get_usage", skip_behaviors: true },
      });
    },
  );

  it(
    "keeps its input open until the answer comes; an older CLI's error answer " +
      "is nothing; one that never answers is ended at the deadline",
    async () => {
      const { fake, claude } = await setup({ ...signedIn, usageError: true });
      expect(await claude.usage!(live())).toBeNull();
      // The request was answered before its input was closed: the fake answers each line as it comes.
      expect((await fake!.calls())[0]?.control).toContain("get_usage");
      await fake!.configure({ ...signedIn, usageHang: true });
      const deadline = new AbortController();
      setTimeout(() => deadline.abort(new Fault("TIMEOUT", "late")), 300);
      await expect(claude.usage!(deadline.signal)).rejects.toThrow("late");
    },
  );

  it("is nothing for a sign-in without plan limits, and when there is no claude", async () => {
    expect(await (await setup(signedIn)).claude.usage!(live())).toBeNull();
    expect(await (await setup(null)).claude.usage!(live())).toBeNull();
  });
});
