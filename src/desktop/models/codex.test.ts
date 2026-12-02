import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activityOf,
  thoughtOf,
  tokensOf,
  createCodex,
  disableMcp,
  modelsOf,
  SERVER_ARGS,
  splitModel,
  readingOf,
  usageOf,
} from "./codex";
import { fakeLauncher, peer, testEnvironment, type FakeChild, type Spawned } from "./fakes";
import { Fault } from "./fault";
import type { Job } from "./provider";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jukpo-codex-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const live = () => new AbortController().signal;
const job = (over: Partial<Job> = {}): Job => ({
  model: "gpt-5.5@low",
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

/** A Codex whose app-server is a script: it greets, then `after` handles each message. */
function codex(
  after: (m: Message, io: Io, child: FakeChild) => void,
  found = true,
  mcp: string[] | "broken" | "fails" = [],
) {
  const received: Message[] = [];
  const spawned: Spawned[] = [];
  const { launcher } = fakeLauncher((s) => {
    const { child } = s;
    if (s.args[0] === "mcp") {
      child.stdout.write(
        mcp === "broken"
          ? "not json"
          : JSON.stringify((mcp === "fails" ? [] : mcp).map((name) => ({ name, enabled: true }))),
      );
      child.end(mcp === "fails" ? 1 : 0);
      return;
    }
    spawned.push(s);
    peer(child, (m, io) => {
      received.push(m);
      if (m.method === "initialize") io.reply(m.id, { userAgent: "x" });
      else if (m.method !== "initialized") after(m, io, child);
    });
  });
  const env = testEnvironment(
    root,
    { path: "", home: root, platform: "linux" },
    { launcher, find: () => (found ? "/fake/codex" : null) },
  );
  return { provider: createCodex(env), spawned, received, env };
}

const modelPage = {
  data: [
    {
      id: "gpt-5.5",
      model: "gpt-5.5",
      displayName: "GPT-5.5",
      hidden: false,
      supportedReasoningEfforts: [
        { reasoningEffort: "minimal" },
        { reasoningEffort: "low" },
        { reasoningEffort: "high" },
        { reasoningEffort: "xhigh" },
        { reasoningEffort: "ultra" },
      ],
    },
    {
      id: "old",
      model: "old",
      displayName: "Old",
      hidden: true,
      supportedReasoningEfforts: [{ reasoningEffort: "low" }],
    },
    { id: "bare", model: "bare", supportedReasoningEfforts: [] },
  ],
  nextCursor: null,
};

describe("Codex's status", () => {
  it("is not-installed without a codex", async () => {
    expect((await codex(() => undefined, false).provider.status(live())).state).toBe("not-installed");
  });

  it(
    "starts the server with its features off, in Jukpo's folder, says hello as " + "jukpo, and says initialized",
    async () => {
      const { provider, spawned, received } = codex((m, io) => io.reply(m.id, { account: null }));
      await provider.status(live());
      expect(spawned[0]?.args).toEqual(SERVER_ARGS);
      expect(SERVER_ARGS).toEqual(
        expect.arrayContaining([
          "web_search=disabled",
          "shell_tool",
          "apps",
          "plugins",
          "hooks",
          "memories",
          "image_generation",
          "view_image",
        ]),
      );
      expect(spawned[0]?.cwd).toBe(join(root, "work"));
      expect(received[0]).toMatchObject({
        method: "initialize",
        params: { clientInfo: { name: "jukpo", version: "0.0.0-test" } },
      });
      expect(received[1]?.method).toBe("initialized");
      expect(received[1]).not.toHaveProperty("id");
      expect(spawned[0]?.child.signals).toEqual(["SIGTERM"]); // the server is ended afterwards
    },
  );

  it(
    "turns every MCP server in the person's config off by name, and the " +
      "server's tools that could act on the machine",
    async () => {
      const { provider, spawned } = codex((m, io) => io.reply(m.id, { account: null }), true, ["demo", "my.server"]);
      await provider.status(live());
      expect(spawned[0]?.args).toEqual([
        ...SERVER_ARGS,
        "-c",
        "mcp_servers.demo.enabled=false",
        "-c",
        'mcp_servers."my.server".enabled=false',
      ]);
      expect(SERVER_ARGS).toEqual(expect.arrayContaining(["unified_exec", "multi_agent", "skill_search"]));
      expect(disableMcp("a-b_c")).toEqual(["-c", "mcp_servers.a-b_c.enabled=false"]);
    },
  );

  it(
    "fails closed when the MCP servers cannot be listed: no server is started, " +
      "and a reply fails with a clear error",
    async () => {
      for (const broken of ["broken", "fails"] as const) {
        const { provider, spawned } = codex((m, io) => io.reply(m.id, { account: null }), true, broken);
        expect(await provider.status(live())).toMatchObject({
          state: "error",
          detail: "Could not check Codex's MCP servers, so Codex was not started.",
        });
        await expect(provider.stream(job(), () => undefined, live())).rejects.toThrow(
          "FAILED: Could not check Codex's MCP servers",
        );
        expect(spawned).toEqual([]);
      }
    },
  );

  it("is signed-out when the server has no account", async () => {
    const { provider } = codex((m, io) => io.reply(m.id, { account: null }));
    expect(await provider.status(live())).toEqual({ state: "signed-out", models: [], account: null, detail: null });
  });

  it(
    "is available with the account line and every model at each effort that has " + "a level, paging through the list",
    async () => {
      const { provider } = codex((m, io) => {
        if (m.method === "account/read")
          io.reply(m.id, { account: { type: "chatgpt", email: "a@b.c", planType: "plus" } });
        else if (m.params?.["cursor"] === null) io.reply(m.id, { ...modelPage, nextCursor: "p2" });
        else
          io.reply(m.id, {
            data: [
              {
                id: "mini",
                model: "mini",
                displayName: "Mini",
                supportedReasoningEfforts: [{ reasoningEffort: "medium" }, { reasoningEffort: "max" }],
              },
            ],
            nextCursor: null,
          });
      });
      expect(await provider.status(live())).toEqual({
        state: "available",
        account: "a@b.c · plus",
        detail: null,
        models: [
          { id: "gpt-5.5@low", name: "GPT-5.5 (Low)", thinking: { model: "GPT-5.5", level: "Low" } },
          { id: "gpt-5.5@high", name: "GPT-5.5 (High)", thinking: { model: "GPT-5.5", level: "High" } },
          { id: "gpt-5.5@xhigh", name: "GPT-5.5 (XHigh)", thinking: { model: "GPT-5.5", level: "XHigh" } },
          { id: "mini@medium", name: "Mini (Medium)", thinking: { model: "Mini", level: "Medium" } },
          { id: "mini@max", name: "Mini (Max)", thinking: { model: "Mini", level: "Max" } },
        ],
      });
    },
  );

  it("names a sign-in that is not a ChatGPT plan by what it is", async () => {
    for (const [type, line] of [
      ["apiKey", "API key"],
      ["amazonBedrock", "Amazon Bedrock"],
      ["gcp", "Google Cloud"],
    ] as const) {
      const { provider } = codex((m, io) =>
        io.reply(m.id, m.method === "account/read" ? { account: { type } } : { data: [] }),
      );
      expect((await provider.status(live())).account).toBe(line);
    }
  });

  it("an error answer is an error state with Codex's words; a server that dies is one too", async () => {
    const failing = codex((m, io) => io.fail(m.id, -1, "database locked"));
    expect(await failing.provider.status(live())).toMatchObject({
      state: "error",
      detail: "Codex did not answer: database locked",
    });
    const dying = codex((_m, _io, child) => {
      child.stderr.write("panic at /home/kay/x\n");
      child.end(1);
    });
    expect(await dying.provider.status(live())).toMatchObject({
      state: "error",
      detail: "Codex stopped without answering: panic at <path>",
    });
  });

  it("splits and reads model ids", () => {
    expect(splitModel("gpt-5.5@low")).toEqual({ model: "gpt-5.5", effort: "low" });
    expect(splitModel("plain")).toEqual({ model: "plain", effort: null });
    expect(modelsOf(modelPage).map((m) => m.id)).toEqual(["gpt-5.5@low", "gpt-5.5@high", "gpt-5.5@xhigh"]);
  });
});

describe("a Codex reply", () => {
  /** A turn that writes `pieces`, then completes as `status`. */
  const turn =
    (pieces: string[], status: "completed" | "failed" = "completed", error?: unknown) =>
    (m: Message, io: Io) => {
      if (m.method === "thread/start") io.reply(m.id, { thread: { id: "t" } });
      else if (m.method === "turn/start") {
        io.reply(m.id, { turn: { id: "u" } });
        for (const delta of pieces)
          io.say({ method: "item/agentMessage/delta", params: { threadId: "t", turnId: "u", itemId: "i", delta } });
        io.say({ method: "turn/completed", params: { threadId: "t", turn: { id: "u", status, error, items: [] } } });
      }
    };

  it(
    "passes on the account's limits the server reports during the turn (a " +
      "sparse snapshot: only the windows it names)",
    async () => {
      const { provider } = codex((m, io) => {
        if (m.method === "turn/start")
          io.say({
            method: "account/rateLimits/updated",
            params: { rateLimits: { primary: { usedPercent: 51, windowDurationMins: 300, resetsAt: null } } },
          });
        turn(["ok"])(m, io);
      });
      const said: unknown[] = [];
      await provider.stream(
        job(),
        () => undefined,
        live(),
        undefined,
        (w) => said.push(w),
      );
      expect(said).toEqual([[{ minutes: 300, scope: null, usedPercent: 51, resetsAt: null }]]);
    },
  );

  it(
    "opens a read-only, never-asking, unsaved thread in the empty folder with " +
      "the text-only rule before Jukpo's prompt, and takes the effort from the id",
    async () => {
      const { provider, received } = codex(turn(["Two ", "plus two"]));
      const pieces: string[] = [];
      await provider.stream(job({ json: true }), (t) => pieces.push(t), live());
      expect(pieces).toEqual(["Two ", "plus two"]);
      const thread = received.find((m) => m.method === "thread/start")!.params!;
      expect(thread).toMatchObject({
        cwd: join(root, "work"),
        sandbox: "read-only",
        approvalPolicy: "never",
        ephemeral: true,
        model: "gpt-5.5",
      });
      expect(thread["baseInstructions"]).toMatch(
        /^You are answering inside Jukpo, a learning app, as its language model\. Reply with text only/,
      );
      expect(thread["baseInstructions"]).toContain("You teach.");
      expect(thread["baseInstructions"]).toMatch(/one JSON value/);
      expect(received.find((m) => m.method === "turn/start")!.params).toEqual({
        threadId: "t",
        input: [{ type: "text", text: "hi" }],
        effort: "low",
      });
    },
  );

  it("keeps only agent messages that are not commentary (an item's phase comes with item/started)", async () => {
    const { provider } = codex((m, io) => {
      if (m.method === "thread/start") io.reply(m.id, { thread: { id: "t" } });
      else {
        io.reply(m.id, {});
        const started = (id: string, type: string, phase?: string) =>
          io.say({ method: "item/started", params: { threadId: "t", turnId: "u", item: { id, type, phase } } });
        const delta = (itemId: string, d: string) =>
          io.say({ method: "item/agentMessage/delta", params: { threadId: "t", turnId: "u", itemId, delta: d } });
        started("c1", "agentMessage", "commentary");
        delta("c1", "Let me think. ");
        started("r1", "reasoning");
        delta("r1", "(reasoning) ");
        started("f1", "agentMessage", "final_answer");
        delta("f1", "The answer.");
        io.say({ method: "turn/completed", params: { threadId: "t", turn: { status: "completed" } } });
      }
    });
    const pieces: string[] = [];
    await provider.stream(job(), (t) => pieces.push(t), live());
    expect(pieces).toEqual(["The answer."]);
  });

  it("a turn that ends interrupted, when we did not stop it, is a failure", async () => {
    const { provider } = codex(turn(["part"], "interrupted" as "failed"));
    await expect(provider.stream(job(), () => undefined, live())).rejects.toThrow(
      "FAILED: Codex stopped before it finished answering.",
    );
  });

  it("ignores another thread's text and the server's other notifications", async () => {
    const { provider } = codex((m, io) => {
      if (m.method === "thread/start") io.reply(m.id, { thread: { id: "t" } });
      else {
        io.reply(m.id, {});
        io.say({ method: "remoteControl/status/changed", params: {} });
        io.say({ method: "item/agentMessage/delta", params: { threadId: "other", delta: "NO" } });
        io.say({ method: "item/agentMessage/delta", params: { threadId: "t", turnId: "u", delta: "yes" } });
        io.say({ method: "turn/completed", params: { threadId: "t", turn: { status: "completed" } } });
      }
    });
    const pieces: string[] = [];
    await provider.stream(job(), (t) => pieces.push(t), live());
    expect(pieces).toEqual(["yes"]);
  });

  it("an unauthorized turn, however it is reported, is SIGNED_OUT", async () => {
    const failed = codex(turn([], "failed", { message: "401", codexErrorInfo: "unauthorized" }));
    await expect(failed.provider.stream(job(), () => undefined, live())).rejects.toThrow(
      /^SIGNED_OUT: Codex is not signed in/,
    );
    const announced = codex((m, io) => {
      if (m.method === "thread/start") io.reply(m.id, { thread: { id: "t" } });
      else {
        io.reply(m.id, {});
        io.say({
          method: "error",
          params: { threadId: "t", willRetry: false, error: { codexErrorInfo: "unauthorized" } },
        });
      }
    });
    await expect(announced.provider.stream(job(), () => undefined, live())).rejects.toThrow(/^SIGNED_OUT/);
  });

  it("another failure is FAILED with the server's words", async () => {
    const { provider } = codex(turn([], "failed", { message: "rate limited" }));
    await expect(provider.stream(job(), () => undefined, live())).rejects.toThrow(
      "FAILED: Codex could not answer: rate limited",
    );
  });

  it("cancels an approval the server asks for, and says a request it never offered is not offered", async () => {
    const answers: Message[] = [];
    const { provider } = codex((m, io) => {
      if (m.method === "thread/start") io.reply(m.id, { thread: { id: "t" } });
      else if (m.method === "turn/start") {
        io.reply(m.id, {});
        io.say({ jsonrpc: "2.0", id: 90, method: "item/commandExecution/requestApproval", params: {} });
        io.say({ jsonrpc: "2.0", id: 91, method: "item/fileChange/requestApproval", params: {} });
        io.say({ jsonrpc: "2.0", id: 92, method: "fs/readFile", params: {} });
      } else if (m.method === undefined) {
        answers.push(m);
        if (answers.length === 3)
          io.say({ method: "turn/completed", params: { threadId: "t", turn: { status: "completed" } } });
      }
    });
    await provider.stream(job(), () => undefined, live());
    const byId = Object.fromEntries(answers.map((a) => [String(a.id), a as Record<string, unknown>]));
    expect(byId["90"]?.["result"]).toEqual({ decision: "cancel" });
    expect(byId["91"]?.["result"]).toEqual({ decision: "cancel" });
    expect(byId["92"]?.["error"]).toMatchObject({ code: -32601 });
  });

  it("stopping interrupts the turn and kills the server, rejecting with the signal's reason", async () => {
    const { provider, spawned, received } = codex((m, io) => {
      if (m.method === "thread/start") io.reply(m.id, { thread: { id: "t" } });
      else if (m.method === "turn/start") {
        io.reply(m.id, {});
        io.say({ method: "item/agentMessage/delta", params: { threadId: "t", turnId: "u", delta: "A" } });
      }
    });
    const stop = new AbortController();
    const reply = provider.stream(job(), () => stop.abort(new Fault("STOPPED", "Stopped.")), stop.signal);
    await expect(reply).rejects.toThrow("STOPPED: Stopped.");
    expect(spawned[0]?.child.signals).toContain("SIGTERM");
    expect(received.some((m) => m.method === "turn/interrupt")).toBe(true);
  });

  it("a deadline that passes mid-reply ends the server with the signal's reason", async () => {
    const { provider, spawned } = codex((m, io) => {
      if (m.method === "thread/start") io.reply(m.id, { thread: { id: "t" } });
    });
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Fault("TIMEOUT", "Codex took too long.")), 50);
    await expect(provider.stream(job(), () => undefined, stop.signal)).rejects.toThrow("TIMEOUT");
    expect(spawned[0]?.child.signals).toContain("SIGTERM");
  });
});

describe("signing in to Codex", () => {
  const login = (outcome: Record<string, unknown> | null) => (m: Message, io: Io) => {
    if (m.method === "account/login/start") {
      io.reply(m.id, { type: "chatgpt", loginId: "L1", authUrl: "https://auth.openai.com/oauth?a=1&b=2" });
      if (outcome) io.say({ method: "account/login/completed", params: { loginId: "L1", ...outcome } });
    }
  };

  it(
    "starts the ChatGPT login, opens the address it is given, and resolves when " + "the server says it finished",
    async () => {
      const { provider, env } = codex(login({ success: true }));
      await provider.signIn(live());
      expect(env.opened).toEqual(["https://auth.openai.com/oauth?a=1&b=2"]);
    },
  );

  it("fails with the server's reason", async () => {
    const { provider } = codex(login({ success: false, error: "access denied" }));
    await expect(provider.signIn(live())).rejects.toThrow(
      "FAILED: Signing in with ChatGPT did not finish: access denied",
    );
  });

  it("times out when the person never finishes, and ends the server", async () => {
    const { provider, spawned } = codex(login(null));
    const stop = new AbortController();
    setTimeout(
      () => stop.abort(new Fault("TIMEOUT", "Signing in with ChatGPT was not finished in time. Try again.")),
      50,
    );
    await expect(provider.signIn(stop.signal)).rejects.toThrow(
      "TIMEOUT: Signing in with ChatGPT was not finished in time",
    );
    expect(spawned[0]?.child.signals).toContain("SIGTERM");
  });
});

describe("a Codex reply that reasons first", () => {
  it(
    "reports reasoning items and their deltas as thinking, other items as " + "working, and keeps them out of the text",
    async () => {
      const { provider } = codex((m, io) => {
        if (m.method === "thread/start") io.reply(m.id, { thread: { id: "t" } });
        else {
          io.reply(m.id, {});
          io.say({
            method: "item/started",
            params: { threadId: "t", turnId: "u", item: { id: "r1", type: "reasoning" } },
          });
          io.say({
            method: "item/reasoning/summaryTextDelta",
            params: { threadId: "t", turnId: "u", itemId: "r1", delta: "secret thought" },
          });
          io.say({
            method: "item/started",
            params: { threadId: "t", turnId: "u", item: { id: "x1", type: "commandExecution" } },
          });
          io.say({
            method: "item/started",
            params: { threadId: "t", turnId: "u", item: { id: "f1", type: "agentMessage", phase: "final_answer" } },
          });
          io.say({
            method: "item/agentMessage/delta",
            params: { threadId: "t", turnId: "u", itemId: "f1", delta: "Answer." },
          });
          io.say({ method: "turn/completed", params: { threadId: "t", turn: { status: "completed" } } });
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
      expect(pieces).toEqual(["Answer."]);
      expect(kinds).toEqual(["thinking", "thinking", "working"]);
    },
  );

  it("names which notifications are activity", () => {
    expect(activityOf("item/reasoning/textDelta", {})).toBe("thinking");
    expect(activityOf("item/completed", { item: { type: "reasoning" } })).toBe("thinking");
    expect(activityOf("item/agentMessage/delta", {})).toBeNull();
    expect(thoughtOf("item/reasoning/summaryTextDelta", { delta: "weighing it" })).toBe("weighing it");
    expect(thoughtOf("item/reasoning/textDelta", { delta: "" })).toBeNull();
    expect(thoughtOf("item/agentMessage/delta", { delta: "the answer" })).toBeNull();
    expect(activityOf("item/started", { item: { type: "agentMessage" } })).toBeNull();
    expect(activityOf("turn/plan/updated", {})).toBe("working");
    expect(activityOf("thread/started", {})).toBeNull();
  });
});

/** An `account/rateLimits/read` answer from codex-cli 0.171 for a Plus plan (recorded shape; values made up). */
const RATE_LIMITS = {
  rateLimits: {
    limitId: "codex",
    limitName: null,
    planType: "plus",
    primary: { usedPercent: 37, windowDurationMins: 300, resetsAt: 1_795_000_000 },
    secondary: { usedPercent: 12, windowDurationMins: 10_080, resetsAt: 1_795_400_000 },
    credits: { hasCredits: false, unlimited: false, balance: null },
  },
  rateLimitsByLimitId: null,
  rateLimitResetCredits: { availableCount: 0, credits: null },
};

describe("Codex's plan usage", () => {
  it(
    "reads the primary and secondary windows: the used percent, the window's " +
      "minutes, and the reset time in milliseconds",
    () => {
      expect(usageOf(RATE_LIMITS)).toEqual([
        { minutes: 300, scope: null, usedPercent: 37, resetsAt: 1_795_000_000_000 },
        { minutes: 10_080, scope: null, usedPercent: 12, resetsAt: 1_795_400_000_000 },
      ]);
    },
  );

  it(
    "reads every bucket when the server lists them by limit id, naming one that " +
      "is not Codex's own; a missing field is null, never a guess",
    () => {
      const byId = {
        ...RATE_LIMITS,
        rateLimitsByLimitId: {
          codex: RATE_LIMITS.rateLimits,
          "gpt-5.5-mini": {
            limitId: "gpt-5.5-mini",
            limitName: "GPT-5.5 Mini",
            primary: { usedPercent: 140, windowDurationMins: null, resetsAt: null },
            secondary: null,
          },
        },
      };
      expect(usageOf(byId)).toEqual([
        { minutes: 300, scope: null, usedPercent: 37, resetsAt: 1_795_000_000_000 },
        { minutes: 10_080, scope: null, usedPercent: 12, resetsAt: 1_795_400_000_000 },
        { minutes: null, scope: "GPT-5.5 Mini", usedPercent: 100, resetsAt: null },
      ]);
    },
  );

  it("says the credits and the limit resets it reports, and its plan", () => {
    const unlimited = {
      ...RATE_LIMITS,
      rateLimits: { ...RATE_LIMITS.rateLimits, credits: { hasCredits: true, unlimited: true, balance: null } },
      rateLimitResetCredits: { availableCount: 2, credits: null },
    };
    expect(readingOf(unlimited)).toMatchObject({
      plan: "plus",
      facts: [
        { label: "Credits", value: "Unlimited" },
        { label: "Limit resets available", value: "2" },
      ],
    });
    expect(readingOf({ rateLimits: { credits: { hasCredits: true, unlimited: false, balance: "12.50" } } })).toEqual({
      plan: null,
      windows: null,
      facts: [{ label: "Credits", value: "12.50" }],
    });
  });

  it("is nothing when no window is reported", () => {
    expect(usageOf({ rateLimits: { primary: null, secondary: null } })).toBeNull();
    expect(usageOf({})).toBeNull();
    expect(usageOf(null)).toBeNull();
  });

  it("asks the server for the account, then its limits (no reset-credit details, no thread, no turn)", async () => {
    const { provider, received } = codex((m, io) =>
      io.reply(
        m.id,
        m.method === "account/read" ? { account: { type: "chatgpt", email: "a@b.c", planType: "plus" } } : RATE_LIMITS,
      ),
    );
    expect(await provider.usage!(live())).toEqual({
      plan: "plus",
      windows: usageOf(RATE_LIMITS),
      facts: [{ label: "Credits", value: "None" }],
    });
    expect(received.map((m) => m.method)).toEqual([
      "initialize",
      "initialized",
      "account/read",
      "account/rateLimits/read",
    ]);
    expect(received[3]?.params).toEqual({ excludeResetCreditDetails: true });
  });

  it("is nothing when signed out and without a codex; a server that fails rejects", async () => {
    const signedOut = codex((m, io) => io.reply(m.id, { account: null }));
    expect(await signedOut.provider.usage!(live())).toBeNull();
    expect(signedOut.received.map((m) => m.method)).not.toContain("account/rateLimits/read");
    // A server that fails is not "nothing": the reading could not be had, and the caller keeps what it had.
    await expect(
      codex((m, io) =>
        m.method === "account/read" ? io.reply(m.id, { account: { type: "chatgpt" } }) : io.fail(m.id, -1, "no"),
      ).provider.usage!(live()),
    ).rejects.toThrow();
    expect(await codex(() => undefined, false).provider.usage!(live())).toBeNull();
  });
});

it("reads the tokens a turn counted from its token usage, for the call log", () => {
  expect(
    tokensOf({
      last: {
        inputTokens: 1800,
        cachedInputTokens: 1536,
        outputTokens: 420,
        reasoningOutputTokens: 300,
        totalTokens: 2220,
      },
      total: { inputTokens: 1 },
    }),
  ).toEqual({ prompt: 1800, cached: 1536, output: 420 });
  expect(tokensOf({ total: { inputTokens: 5, outputTokens: 2 } })).toEqual({ prompt: 5, cached: null, output: 2 });
  expect(tokensOf(null)).toEqual({ prompt: null, cached: null, output: null });
  expect(tokensOf({ last: { inputTokens: -1, outputTokens: "3" } })).toEqual({
    prompt: null,
    cached: null,
    output: null,
  });
});
