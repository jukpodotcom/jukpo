import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activityOf, thoughtOf, tokensOf, createAntigravity, modelsOf, newSession } from "./antigravity";
import { fakeLauncher, peer, testEnvironment, type FakeChild } from "./fakes";
import { Fault } from "./fault";
import type { Job } from "./provider";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jukpo-agy-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const live = () => new AbortController().signal;
const job = (over: Partial<Job> = {}): Job => ({
  model: "gemini-fast",
  system: "You teach.",
  messages: [{ role: "user", content: "hi" }],
  json: false,
  ...over,
});
type Io = {
  reply(id: unknown, result?: unknown): void;
  fail(id: unknown, code: number, message: string): void;
  say(message: unknown): void;
};
type Message = { id?: number | string; method?: string; params?: Record<string, unknown> };

function agy(after: (m: Message, io: Io, child: FakeChild) => void, found = true, authMethods?: { id: string }[]) {
  const received: Message[] = [];
  const { launcher, spawned } = fakeLauncher(({ child }) =>
    peer(child, (m, io) => {
      received.push(m);
      if (m.method === "initialize") io.reply(m.id, { protocolVersion: 1, ...(authMethods ? { authMethods } : {}) });
      else if (m.method === "session/close") io.reply(m.id, {});
      else after(m, io, child);
    }),
  );
  const env = testEnvironment(
    root,
    { path: "", home: root, platform: "linux" },
    { launcher, find: () => (found ? "/fake/agy" : null) },
  );
  return { provider: createAntigravity(env), spawned, received, env };
}

const models = {
  sessionId: "s",
  models: {
    availableModels: [
      { modelId: "gemini-fast", name: "Gemini Fast" },
      { modelId: "claude-opus-5-5" },
      { name: "no id" },
    ],
  },
};
const update = (kind: string, text: string) => ({
  jsonrpc: "2.0",
  method: "session/update",
  params: { sessionId: "s", update: { sessionUpdate: kind, content: { type: "text", text } } },
});

describe("Antigravity's status", () => {
  it("is not-installed without agy", async () => {
    expect((await agy(() => undefined, false).provider.status(live())).state).toBe("not-installed");
  });

  it(
    "says hello with no client capability, opens a session in Jukpo's folder to " + "read the models, and closes it",
    async () => {
      const { provider, spawned, received } = agy((m, io) => io.reply(m.id, models));
      expect(await provider.status(live())).toEqual({
        state: "available",
        account: null,
        detail: null,
        models: [
          { id: "gemini-fast", name: "Gemini Fast" },
          { id: "claude-opus-5-5", name: "claude-opus-5-5" },
        ],
      });
      expect(spawned[0]?.args).toEqual(["acp", "--disable-telemetry"]);
      expect(spawned[0]?.cwd).toBe(join(root, "work"));
      expect(received[0]).toMatchObject({
        method: "initialize",
        params: {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
          clientInfo: { name: "jukpo" },
        },
      });
      expect(received.map((m) => m.method)).toEqual(["initialize", "session/new", "session/close"]);
    },
  );

  it("is signed-out on AUTH_REQUIRED (-32000)", async () => {
    const { provider } = agy((m, io) => io.fail(m.id, -32000, "Authentication required"));
    expect(await provider.status(live())).toEqual({ state: "signed-out", models: [], account: null, detail: null });
  });

  it("any other failure is an error state with its words", async () => {
    const { provider } = agy((m, io) => io.fail(m.id, -32603, "internal"));
    expect(await provider.status(live())).toMatchObject({
      state: "error",
      detail: "Antigravity did not answer: internal",
    });
  });

  it("reads models, and asks for a session with no servers and the text-only rule before Jukpo's prompt", () => {
    expect(modelsOf({ sessionId: "s" })).toEqual([]);
    const params = newSession("/w", "You teach caching.");
    expect(params.mcpServers).toEqual([]);
    const append = params._meta.antigravity.systemPrompt.append;
    expect(append).toMatch(/^You are answering inside Jukpo/);
    expect(append.endsWith("You teach caching.")).toBe(true);
    expect(newSession("/w", "  ")._meta.antigravity.systemPrompt.append).toMatch(
      /Follow the instructions below exactly\.$/,
    );
  });

  it("reads a level agy writes in a model's name as that model's level, its levels together and lowest first", () => {
    const session = {
      models: {
        availableModels: [
          { modelId: "neon-xhigh", name: "Gemini 4 Neon (XHigh)" },
          { modelId: "pro-high", name: "Gemini 3 Pro (High)" },
          { modelId: "sonnet", name: "Claude Sonnet (Thinking)" },
          { modelId: "pro-low", name: "Gemini 3 Pro (Low)" },
          { modelId: "neon-low", name: "Gemini 4 Neon (Low)" },
        ],
      },
    };
    expect(modelsOf(session)).toEqual([
      { id: "neon-low", name: "Gemini 4 Neon (Low)", thinking: { model: "Gemini 4 Neon", level: "Low" } },
      { id: "neon-xhigh", name: "Gemini 4 Neon (XHigh)", thinking: { model: "Gemini 4 Neon", level: "XHigh" } },
      { id: "pro-low", name: "Gemini 3 Pro (Low)", thinking: { model: "Gemini 3 Pro", level: "Low" } },
      { id: "pro-high", name: "Gemini 3 Pro (High)", thinking: { model: "Gemini 3 Pro", level: "High" } },
      { id: "sonnet", name: "Claude Sonnet (Thinking)" },
    ]);
  });
});

describe("an Antigravity reply", () => {
  const prompt =
    (pieces: string[], stopReason = "end_turn") =>
    (m: Message, io: Io) => {
      if (m.method === "session/new") io.reply(m.id, models);
      else if (m.method === "session/set_model") io.reply(m.id, {});
      else if (m.method === "session/prompt") {
        io.say(update("agent_thought_chunk", "thinking…"));
        for (const p of pieces) io.say(update("agent_message_chunk", p));
        io.reply(m.id, { stopReason });
      }
    };

  it("sets the model, streams the message chunks only (not the thinking), and closes the session", async () => {
    const { provider, received } = agy(prompt(["Two plus ", "two is four."]));
    const pieces: string[] = [];
    await provider.stream(job({ json: true }), (t) => pieces.push(t), live());
    expect(pieces).toEqual(["Two plus ", "two is four."]);
    expect(received.map((m) => m.method)).toEqual([
      "initialize",
      "session/new",
      "session/set_model",
      "session/prompt",
      "session/close",
    ]);
    expect(received[2]?.params).toEqual({ sessionId: "s", modelId: "gemini-fast" });
    expect(received[3]?.params).toEqual({ sessionId: "s", prompt: [{ type: "text", text: "hi" }] });
    expect(JSON.stringify(received[1]?.params)).toContain("one JSON value");
  });

  it("refuses every permission and says other requests are not offered", async () => {
    const answers: Message[] = [];
    let answered = () => undefined as void;
    const { provider } = agy((m, io) => {
      if (m.method === "session/new") io.reply(m.id, models);
      else if (m.method === "session/set_model") io.reply(m.id, {});
      else if (m.method === "session/prompt") {
        io.say({ jsonrpc: "2.0", id: 90, method: "session/request_permission", params: {} });
        io.say({ jsonrpc: "2.0", id: "t1", method: "terminal/create", params: {} });
        io.say({ jsonrpc: "2.0", id: "f1", method: "fs/write_text_file", params: {} });
      } else if (m.method === undefined) {
        answers.push(m);
        answered();
      }
    });
    const stop = new AbortController();
    // Stopped once all three of the agent's requests have been answered.
    answered = () => {
      if (answers.length === 3) stop.abort(new Fault("STOPPED", "Stopped."));
    };
    await provider.stream(job(), () => undefined, stop.signal).catch(() => undefined);
    const byId = Object.fromEntries(answers.map((a) => [String(a.id), a as Record<string, unknown>]));
    expect(byId["90"]?.["result"]).toEqual({ outcome: { outcome: "cancelled" } });
    expect(byId["t1"]?.["error"]).toMatchObject({ code: -32601 });
    expect(byId["f1"]?.["error"]).toMatchObject({ code: -32601 });
  });

  it("with nobody signed in a session fails with AUTH_REQUIRED and the reply is SIGNED_OUT", async () => {
    const { provider } = agy((m, io) => io.fail(m.id, -32000, "Authentication required"));
    await expect(provider.stream(job(), () => undefined, live())).rejects.toThrow(
      /^SIGNED_OUT: Antigravity is not signed in/,
    );
  });

  it("a model the session does not have is a failure that names it, and the session is closed", async () => {
    const { provider, received } = agy((m, io) =>
      m.method === "session/new" ? io.reply(m.id, models) : io.fail(m.id, -32602, "unknown model"),
    );
    await expect(provider.stream(job({ model: "nope" }), () => undefined, live())).rejects.toThrow(
      'FAILED: Antigravity has no model "nope": unknown model',
    );
    expect(received.at(-1)?.method).toBe("session/close");
  });

  it("a refusal and an error answer are FAILED", async () => {
    await expect(agy(prompt([], "refusal")).provider.stream(job(), () => undefined, live())).rejects.toThrow(
      "FAILED: Antigravity refused to answer.",
    );
    const { provider } = agy((m, io) =>
      m.method === "session/new"
        ? io.reply(m.id, models)
        : m.method === "session/set_model"
          ? io.reply(m.id, {})
          : io.fail(m.id, -1, "quota"),
    );
    await expect(provider.stream(job(), () => undefined, live())).rejects.toThrow(
      "FAILED: Antigravity could not answer: quota",
    );
  });

  it("stopping cancels the session's turn and kills the agent", async () => {
    const { provider, spawned, received } = agy((m, io) => {
      if (m.method === "session/new") io.reply(m.id, models);
      else if (m.method === "session/set_model") io.reply(m.id, {});
      else if (m.method === "session/prompt") io.say(update("agent_message_chunk", "A"));
    });
    const stop = new AbortController();
    await expect(
      provider.stream(job(), () => stop.abort(new Fault("STOPPED", "Stopped.")), stop.signal),
    ).rejects.toThrow("STOPPED: Stopped.");
    expect(received.find((m) => m.method === "session/cancel")).toMatchObject({ params: { sessionId: "s" } });
    expect(spawned[0]?.child.signals).toContain("SIGTERM");
  });

  it("a deadline ends the agent with the signal's reason", async () => {
    const { provider, spawned } = agy((m, io) => {
      if (m.method === "session/new") io.reply(m.id, models);
      else if (m.method === "session/set_model") io.reply(m.id, {});
    });
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Fault("TIMEOUT", "Antigravity took too long.")), 50);
    await expect(provider.stream(job(), () => undefined, stop.signal)).rejects.toThrow("TIMEOUT");
    expect(spawned[0]?.child.signals).toContain("SIGTERM");
  });
});

describe("signing in to Antigravity", () => {
  it("asks the agent to authenticate with Google's oauth-personal and resolves when it answers", async () => {
    const { provider, received } = agy((m, io) => io.reply(m.id, {}));
    await provider.signIn(live());
    expect(received.find((m) => m.method === "authenticate")?.params).toEqual({ methodId: "oauth-personal" });
  });

  it("takes the method id from what the agent lists, preferring oauth-personal", async () => {
    const sent = async (methods?: { id: string }[]) => {
      const { provider, received } = agy((m, io) => io.reply(m.id, {}), true, methods);
      await provider.signIn(live());
      return received.find((m) => m.method === "authenticate")?.params;
    };
    expect(await sent([{ id: "gemini-api-key" }, { id: "oauth-personal" }])).toEqual({ methodId: "oauth-personal" });
    expect(await sent([{ id: "login-with-google" }])).toEqual({ methodId: "login-with-google" });
    await expect(agy(() => undefined, true, []).provider.signIn(live())).rejects.toThrow(/offers no way to sign in/);
  });

  it("fails with the agent's words, and times out without an answer", async () => {
    await expect(agy((m, io) => io.fail(m.id, -1, "cancelled by user")).provider.signIn(live())).rejects.toThrow(
      "FAILED: Signing in with Google did not finish: cancelled by user",
    );
    const { provider, spawned } = agy(() => undefined);
    const stop = new AbortController();
    setTimeout(
      () => stop.abort(new Fault("TIMEOUT", "Signing in with Google was not finished in time. Try again.")),
      50,
    );
    await expect(provider.signIn(stop.signal)).rejects.toThrow("TIMEOUT");
    expect(spawned[0]?.child.signals).toContain("SIGTERM");
  });
});

describe("an Antigravity reply that thinks first", () => {
  it("reports thought chunks, tool calls and plans as activity, and never passes a thought on as text", async () => {
    const { provider } = agy((m, io) => {
      if (m.method === "session/new") io.reply(m.id, models);
      else if (m.method === "session/set_model") io.reply(m.id, {});
      else if (m.method === "session/prompt") {
        io.say(update("agent_thought_chunk", "secret thought"));
        io.say({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: "s", update: { sessionUpdate: "tool_call", toolCallId: "t" } },
        });
        io.say({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: "s", update: { sessionUpdate: "plan", entries: [] } },
        });
        io.say({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: "s", update: { sessionUpdate: "available_commands_update" } },
        });
        io.say(update("agent_message_chunk", "Done."));
        io.reply(m.id, { stopReason: "end_turn" });
      }
    });
    const pieces: string[] = [];
    const kinds: string[] = [];
    await provider.stream(
      job(),
      (t) => pieces.push(t),
      live(),
      (k) => kinds.push(k),
    );
    expect(pieces).toEqual(["Done."]);
    expect(kinds).toEqual(["thinking", "working", "working"]);
  });

  it("names which update kinds prove progress", () => {
    expect([
      activityOf("agent_thought_chunk"),
      activityOf("tool_call_update"),
      activityOf("current_mode_update"),
      activityOf(undefined),
    ]).toEqual(["thinking", "working", null, null]);
    expect(thoughtOf({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hm" } })).toBe("hm");
    expect([
      thoughtOf({ sessionUpdate: "agent_message_chunk", content: { text: "reply" } }),
      thoughtOf({ sessionUpdate: "agent_thought_chunk", content: {} }),
    ]).toEqual([null, null]);
  });
});

it("reads the tokens a prompt's result counted, where the agent says them, for the call log", () => {
  expect(tokensOf({ inputTokens: 2000, outputTokens: 300, cachedReadTokens: 1800, totalTokens: 2300 })).toEqual({
    prompt: 2000,
    cached: 1800,
    output: 300,
  });
  expect(tokensOf(undefined)).toEqual({ prompt: null, cached: null, output: null });
});
