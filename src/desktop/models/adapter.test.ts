import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THOUGHTS_CAP, type ProviderId } from "../../core/port";
import {
  createModelsAdapter,
  mergeWindows,
  USAGE_AFTER_REPLY,
  USAGE_BACKOFF,
  USAGE_FLOOR,
  USAGE_FRESH,
  type AdapterOptions,
} from "./adapter";
import { installFakeClaude } from "./fake-claude";
import { Fault } from "./fault";
import { formatCall, type CallLine } from "../../core/models/call-log";
import { fakeLauncher } from "./fakes";
import type { Job, Provider, Standing } from "./provider";

let root: string;
beforeEach(async () => {
  // the real place: a temp folder may be reached through a link or a short name
  root = await realpath(await mkdtemp(join(tmpdir(), "jukpo-adapter-")));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const available = (names: string[], account: string | null = null): Standing => ({
  state: "available",
  models: names.map((n) => ({ id: n, name: n.toUpperCase() })),
  account,
  detail: null,
});

/** A provider whose status and replies a test scripts. */
function scripted(over: Partial<Provider> = {}): Provider & { jobs: Job[]; signals: AbortSignal[]; statuses: number } {
  const p = {
    jobs: [] as Job[],
    signals: [] as AbortSignal[],
    statuses: 0,
    status: async () => {
      p.statuses++;
      return available(["m1", "m2"]);
    },
    signIn: async () => undefined,
    stream: async (job: Job, onText: (t: string) => void, signal: AbortSignal) => {
      p.jobs.push(job);
      p.signals.push(signal);
      onText("Hel");
      onText("lo");
    },
    ...over,
  };
  return p;
}

function adapter(providers: Partial<Record<ProviderId, Provider>>, extra: Partial<AdapterOptions> = {}) {
  return createModelsAdapter({
    device: join(root, "device"),
    home: join(root, "home"),
    platform: "linux",
    version: "1.2.3",
    env: { PATH: "" },
    providers,
    ...extra,
  });
}
const all = (p: Provider): Record<ProviderId, Provider> => ({ antigravity: p, claude: p, codex: p, openai: p });

/**
 * Time-based behaviour (idle and total limits, the delay before a thought is sent) is run on the fake clock, so what a
 * test says about "60 ms of silence" is exact and nothing races a real timer. A call reads its settings from disk
 * (real) before its provider starts, so a provider calls `begin()` when it has set its timers; `onFakeClock` waits for
 * that and then lets the clock run.
 */
let begun: Promise<void> = Promise.resolve();
let begin: () => void = () => undefined;
const arm = () => {
  begun = new Promise<void>((r) => (begin = r));
};
beforeEach(arm);
afterEach(() => {
  vi.useRealTimers();
});
async function onFakeClock<T>(result: Promise<T>, ms = 60_000): Promise<T> {
  result.catch(() => undefined);
  await begun;
  arm(); // for the next call in the same test
  await vi.advanceTimersByTimeAsync(ms);
  return result;
}

describe("the providers", () => {
  it("are four, in a fixed order, off or checking before they are asked", async () => {
    const models = adapter(all(scripted()));
    const list = await models.providers();
    expect(list.map((p) => [p.id, p.name, p.enabled, p.state])).toEqual([
      ["antigravity", "Antigravity", true, "checking"],
      ["claude", "Claude", true, "checking"],
      ["codex", "Codex", true, "checking"],
      ["openai", "OpenAI-compatible", false, "off"],
    ]);
    expect(list.find((p) => p.id === "openai")).toMatchObject({ baseUrl: "https://api.openai.com/v1", hasKey: false });
    expect(list.find((p) => p.id === "claude")).toMatchObject({
      baseUrl: null,
      hasKey: null,
      models: [],
      detail: null,
      account: null,
    });
  });

  it("with a check each enabled provider is asked, all at once, and what they say is kept", async () => {
    // Held until the test lets go, so "all at once" is seen as four checks under way together, not timed.
    let checking = 0;
    let letGo: () => void = () => undefined;
    const gate = new Promise<void>((r) => (letGo = r));
    const slow = scripted({
      status: async () => {
        checking++;
        await gate;
        return available(["a"]);
      },
    });
    const states: Standing[] = [
      { state: "not-installed", models: [], account: null, detail: null },
      available(["sonnet", "haiku"], "a@b.c · pro"),
      { state: "signed-out", models: [], account: null, detail: null },
      { state: "error", models: [], account: null, detail: "boom" },
    ];
    const [antigravity, claude, codex, openai] = states.map((standing) => scripted({ status: async () => standing }));
    const models = adapter({ antigravity, claude, codex, openai });
    await models.setProvider("openai", { enabled: true });
    const list = await models.checkProviders();
    expect(list.map((p) => p.state)).toEqual(["not-installed", "available", "signed-out", "error"]);
    expect(list[1]).toMatchObject({
      models: [
        { id: "sonnet", name: "SONNET" },
        { id: "haiku", name: "HAIKU" },
      ],
      account: "a@b.c · pro",
    });
    expect(list[3]?.detail).toBe("boom");
    expect(list[0]?.models).toEqual([]);
    expect((await models.providers()).map((p) => p.state)).toEqual([
      "not-installed",
      "available",
      "signed-out",
      "error",
    ]); // kept
    // all at once: every enabled provider is asked before any has answered.
    const pending = adapter(all(slow)).checkProviders();
    await vi.waitFor(() => expect(checking).toBe(4));
    letGo();
    await pending;
  });

  it("a provider that is off is not asked, and shows as off", async () => {
    const p = scripted();
    const models = adapter(all(p));
    await models.setProvider("codex", { enabled: false });
    const list = await models.checkProviders();
    expect(list.find((x) => x.id === "codex")).toMatchObject({ enabled: false, state: "off", models: [] });
    expect(p.statuses).toBe(2);
  });

  it("two checks at once are one", async () => {
    const p = scripted();
    const models = adapter(all(p));
    await Promise.all([models.checkProviders(), models.checkProviders()]);
    expect(p.statuses).toBe(3);
  });

  it("a provider switched on while a check is under way is checked too, not left reading Checking…", async () => {
    // Every check waits at a gate the test opens: what is under way when Codex is switched on is the test's to say, not
    // the clock's.
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const slow = scripted({
      status: async () => {
        await gate;
        return available(["m"]);
      },
    });
    const models = adapter(all(slow));
    await models.setProvider("codex", { enabled: false });
    const first = models.checkProviders(); // began with Codex off, and is held at the gate
    await models.setProvider("codex", { enabled: true });
    const joined = models.checkProviders(); // joins the first, then asks again for Codex
    open();
    const list = await joined;
    await first;
    expect(list.find((p) => p.id === "codex")?.state).toBe("available");
  });

  it("a check under way when a provider's settings change does not report what the old settings found", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let asked = 0;
    const openai = scripted({
      status: async () => (++asked === 1 ? (await gate, available(["old"])) : available(["new"])),
    });
    const models = adapter({ ...all(scripted()), openai });
    await models.setProvider("openai", { enabled: true });
    const first = models.checkProviders(); // asks the old address, held at the gate
    await vi.waitFor(() => expect(asked).toBe(1));
    await models.setProvider("openai", { baseUrl: "https://example.com/v1" });
    const after = models.checkProviders(); // joins the first, whose answer no longer holds
    open();
    await first;
    expect((await after).find((p) => p.id === "openai")?.models.map((m) => m.id)).toEqual(["new"]);
  });

  it("a check that takes too long ends that provider's call and reads as an error with the reason", async () => {
    const hangs = scripted({
      status: (signal: AbortSignal) =>
        new Promise<Standing>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    });
    const models = adapter({ ...all(scripted()), claude: hangs }, { limits: { check: 50 } });
    const list = await models.checkProviders();
    expect(list.find((p) => p.id === "claude")).toMatchObject({
      state: "error",
      detail: "Claude did not answer within 50 ms.",
    });
    expect(list.find((p) => p.id === "codex")?.state).toBe("available");
  });

  it(
    "a reply silent for the idle time is stopped, and each piece of text starts " +
      "the wait again; the total still ends a slow one",
    async () => {
      const hangAfter = (pieces: number, every: number) =>
        scripted({
          stream: (_job, onText, signal) =>
            new Promise<void>((_, reject) => {
              signal.addEventListener("abort", () => reject(signal.reason));
              begin();
              for (let i = 1; i <= pieces; i++) setTimeout(() => onText("x"), i * every);
            }),
        });
      vi.useFakeTimers();
      const request = {
        model: { provider: "claude" as const, model: "m1" },
        system: "s",
        messages: [{ role: "user" as const, content: "u" }],
        task: "t",
      };
      const silent = adapter(all(hangAfter(0, 1)), { limits: { idle: 60 } });
      await silent.setTier("standard", { provider: "claude", model: "m1" });
      await expect(onFakeClock(silent.complete(request, () => undefined).result)).rejects.toThrow(
        "TIMEOUT: The model said nothing for 60 ms.",
      );
      // Pieces every 40 ms keep a 60 ms idle limit alive past it; only the 150 ms total ends it.
      const steady = adapter(all(hangAfter(20, 40)), { limits: { idle: 60, reply: 150 } });
      await steady.setTier("standard", { provider: "claude", model: "m1" });
      await expect(onFakeClock(steady.complete(request, () => undefined).result)).rejects.toThrow(/took longer than/);
      vi.useRealTimers();
    },
  );

  it("an unexpected throw is an error without its message (which could hold a path)", async () => {
    const models = adapter({
      ...all(scripted()),
      codex: scripted({
        status: async () => {
          throw new Error("EACCES /home/kay/secret");
        },
      }),
    });
    expect((await models.checkProviders()).find((p) => p.id === "codex")).toMatchObject({
      state: "error",
      detail: "Codex did not answer.",
    });
  });
});

describe("setProvider", () => {
  it("turns a provider on or off and keeps it", async () => {
    await adapter(all(scripted())).setProvider("claude", { enabled: false });
    expect((await adapter(all(scripted())).providers()).find((p) => p.id === "claude")?.enabled).toBe(false);
  });

  it("keeps the API's address and key; the key never comes back, only that there is one", async () => {
    const models = adapter(all(scripted()));
    await models.setProvider("openai", {
      enabled: true,
      baseUrl: "http://localhost:11434/v1/",
      apiKey: "sk-very-secret",
    });
    const list = await models.checkProviders();
    expect(list.find((p) => p.id === "openai")).toMatchObject({
      enabled: true,
      baseUrl: "http://localhost:11434/v1",
      hasKey: true,
    });
    expect(JSON.stringify(list)).not.toContain("sk-very-secret");
    expect(await readFile(join(root, "device", "settings.json"), "utf8")).not.toContain("sk-very-secret");
    expect(await readFile(join(root, "device", "secrets.json"), "utf8")).toContain("sk-very-secret");
    await models.setProvider("openai", { apiKey: "" });
    expect((await models.providers()).find((p) => p.id === "openai")?.hasKey).toBe(false);
  });

  it("forgets the key when the address moves to another origin, unless a new key comes with it", async () => {
    const models = adapter(all(scripted()));
    await models.setProvider("openai", { enabled: true, baseUrl: "https://api.openai.com/v1", apiKey: "sk-one" });
    await models.setProvider("openai", { baseUrl: "https://api.openai.com/v2" }); // same origin
    expect((await models.providers()).find((p) => p.id === "openai")?.hasKey).toBe(true);
    await models.setProvider("openai", { baseUrl: "https://evil.example/v1" });
    expect((await models.providers()).find((p) => p.id === "openai")?.hasKey).toBe(false);
    await models.setProvider("openai", { baseUrl: "https://api.openai.com/v1" });
    expect((await models.providers()).find((p) => p.id === "openai")?.hasKey).toBe(false); // gone for good
    await models.setProvider("openai", { baseUrl: "https://other.example/v1", apiKey: "sk-two" });
    expect((await models.providers()).find((p) => p.id === "openai")?.hasKey).toBe(true);
  });

  it("refuses plain http except to this computer", async () => {
    await expect(adapter(all(scripted())).setProvider("openai", { baseUrl: "http://example.com/v1" })).rejects.toThrow(
      /^INVALID/,
    );
  });

  it("refuses an address that is not http(s), and a field the provider does not have", async () => {
    const models = adapter(all(scripted()));
    for (const baseUrl of ["file:///etc/passwd", "javascript:alert(1)", "not a url", "https://u:p@host/v1"])
      await expect(models.setProvider("openai", { baseUrl })).rejects.toThrow(/^INVALID/);
    await expect(models.setProvider("claude", { baseUrl: "https://x/v1" })).rejects.toThrow(
      /^INVALID: Claude has no address or key/,
    );
    await expect(models.setProvider("codex", { apiKey: "k" })).rejects.toThrow(/^INVALID/);
    await expect(models.setProvider("nope" as ProviderId, { enabled: true })).rejects.toThrow(/^INVALID/);
    expect((await models.providers()).find((p) => p.id === "openai")?.baseUrl).toBe("https://api.openai.com/v1");
  });

  it("forgets what it had found about that provider", async () => {
    const models = adapter(all(scripted()));
    await models.checkProviders();
    await models.setProvider("openai", { enabled: true });
    expect((await models.providers()).find((p) => p.id === "openai")?.state).toBe("checking");
    expect((await models.providers()).find((p) => p.id === "claude")?.state).toBe("available");
  });
});

describe("signIn", () => {
  it("runs the provider's sign-in; an API has none", async () => {
    let signedIn = 0;
    const models = adapter(
      all(
        scripted({
          signIn: async () => {
            signedIn++;
          },
        }),
      ),
    );
    await models.signIn("claude");
    expect(signedIn).toBe(1);
    await expect(models.signIn("openai" as "claude")).rejects.toThrow(/^INVALID/);
  });

  it("is one at a time per provider: a second call gets the one running", async () => {
    let claudeStarts = 0;
    let finish: () => void = () => undefined;
    const claude = scripted({
      signIn: () => {
        claudeStarts++;
        return new Promise<void>((r) => (finish = r));
      },
    });
    const models = adapter({ ...all(scripted()), claude });
    const first = models.signIn("claude");
    const second = models.signIn("claude");
    // a second call joins the one under way: it never starts another
    await vi.waitFor(() => expect(claudeStarts).toBe(1));
    finish();
    await Promise.all([first, second]);
    const third = models.signIn("claude"); // after the end, a new one
    await vi.waitFor(() => expect(claudeStarts).toBe(2));
    finish();
    await third;
  });

  it("fails with the provider's words, or TIMEOUT when the person does not finish", async () => {
    const failing = adapter(
      all(
        scripted({
          signIn: async () => {
            throw new Fault("FAILED", "Signing in with Claude did not finish.");
          },
        }),
      ),
    );
    await expect(failing.signIn("claude")).rejects.toThrow("FAILED: Signing in with Claude did not finish.");
    const hangs = scripted({
      signIn: (signal: AbortSignal) =>
        new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    });
    await expect(adapter(all(hangs), { limits: { signIn: 50 } }).signIn("codex")).rejects.toThrow(
      "TIMEOUT: Signing in with Codex was not finished in time. Try again.",
    );
  });
});

describe("tiers", () => {
  it("are chosen, kept, and cleared with null", async () => {
    const models = adapter(all(scripted()));
    expect(await models.tiers()).toEqual({ fast: null, standard: null, deep: null });
    await models.setTier("fast", { provider: "claude", model: " haiku " });
    await models.setTier("deep", { provider: "codex", model: "gpt@max" });
    expect(await adapter(all(scripted())).tiers()).toEqual({
      fast: { provider: "claude", model: "haiku" },
      standard: null,
      deep: { provider: "codex", model: "gpt@max" },
    });
    await models.setTier("fast", null);
    expect((await models.tiers()).fast).toBeNull();
  });

  it("refuse a choice without a model or from no provider", async () => {
    const models = adapter(all(scripted()));
    await expect(models.setTier("fast", { provider: "claude", model: "  " })).rejects.toThrow(/^INVALID/);
    await expect(models.setTier("fast", { provider: "bing" as ProviderId, model: "x" })).rejects.toThrow(/^INVALID/);
    await expect(models.setTier("loud" as "fast", null)).rejects.toThrow(/^INVALID/);
  });
});

describe("a reply", () => {
  const request = (provider: ProviderId, model: string) => ({
    model: { provider, model },
    system: "S",
    messages: [{ role: "user" as const, content: "hi" }],
    task: "t",
  });

  it("goes to the provider and model it names, piece by piece, and ends with the whole text", async () => {
    const p = scripted();
    const models = adapter({ ...all(scripted()), codex: p });
    const pieces: string[] = [];
    expect(await models.complete({ ...request("codex", "gpt@low"), json: true }, (t) => pieces.push(t)).result).toBe(
      "Hello",
    );
    expect(pieces).toEqual(["Hel", "lo"]);
    expect(p.jobs).toEqual([
      { model: "gpt@low", system: "S", messages: request("codex", "gpt@low").messages, json: true },
    ]);
  });

  it(
    "goes to the model it names, whatever the tiers say; with its provider off " +
      "it is OFF, and an unknown provider is INVALID",
    async () => {
      const models = adapter(all(scripted()));
      expect(await models.complete(request("claude", "haiku"), () => undefined).result).toBe("Hello");
      await models.setProvider("claude", { enabled: false });
      await expect(models.complete(request("claude", "haiku"), () => undefined).result).rejects.toThrow(
        "OFF: Claude is turned off.",
      );
      await expect(models.complete(request("nobody" as ProviderId, "m"), () => undefined).result).rejects.toThrow(
        /^INVALID/,
      );
    },
  );

  it(
    "stop ends the provider's call (its signal aborts) and the reply rejects " +
      "with STOPPED; after the end it does nothing",
    async () => {
      const p = scripted({
        stream: (_job: Job, onText: (t: string) => void, signal: AbortSignal) =>
          new Promise<void>((_, reject) => {
            onText("A");
            signal.addEventListener("abort", () => reject(signal.reason));
            begin();
          }),
      });
      const models = adapter({ ...all(scripted()), claude: p });
      const reply = models.complete(request("claude", "haiku"), () => undefined);
      await begun;
      reply.stop();
      await expect(reply.result).rejects.toThrow("STOPPED: Stopped.");
      const done = adapter(all(scripted()));
      const finished = done.complete(request("claude", "haiku"), () => undefined);
      await finished.result;
      finished.stop();
      expect(await finished.result).toBe("Hello");
    },
  );

  it("has one deadline: past it the provider is stopped and the reply is TIMEOUT", async () => {
    const hangs = scripted({
      stream: (_j: Job, _t: (t: string) => void, signal: AbortSignal) =>
        new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    });
    const models = adapter({ ...all(scripted()), claude: hangs }, { limits: { reply: 50 } });
    await expect(models.complete(request("claude", "haiku"), () => undefined).result).rejects.toThrow(
      "TIMEOUT: The model took longer than 50 ms to answer.",
    );
  });

  describe("while the model thinks", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    const thinker = (every: number, count: number, then: string[] = []) =>
      scripted({
        stream: (_job, onText, signal, onActivity) =>
          new Promise<void>((resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason));
            begin();
            for (let i = 1; i <= count; i++) setTimeout(() => onActivity?.("thinking"), i * every);
            then.forEach((piece, i) => setTimeout(() => onText(piece), (count + 1 + i) * every));
            if (then.length > 0) setTimeout(resolve, (count + 1 + then.length) * every);
          }),
      });

    it("activity restarts the idle wait, so thinking longer than the idle time is not silence", async () => {
      const models = adapter(all(thinker(40, 8, ["Hi"])), { limits: { idle: 70 } });
      expect(await onFakeClock(models.complete(request("claude", "m"), () => undefined).result)).toBe("Hi");
    });

    it("thinking that stops is still silence", async () => {
      const models = adapter(all(thinker(40, 2)), { limits: { idle: 70 } });
      await expect(onFakeClock(models.complete(request("claude", "m"), () => undefined).result)).rejects.toThrow(
        "TIMEOUT: The model said nothing for 70 ms.",
      );
    });

    it("thinking with no text, for ever, is still ended by the total limit", async () => {
      const models = adapter(all(thinker(20, 100)), { limits: { idle: 70, reply: 150 } });
      await expect(onFakeClock(models.complete(request("claude", "m"), () => undefined).result)).rejects.toThrow(
        /took longer than/,
      );
    });

    it("never turns a thought into the reply: only text reaches onText and the result", async () => {
      const models = adapter(all(thinker(10, 3, ["a", "b"])));
      const pieces: string[] = [];
      expect(await onFakeClock(models.complete(request("claude", "m"), (t) => pieces.push(t)).result)).toBe("ab");
      expect(pieces).toEqual(["a", "b"]);
    });

    it("says thinking, with the seconds so far, then writing once text comes (and no more)", async () => {
      let now = 0;
      const models = adapter(all(thinker(1100, 2, ["a"])), { now: () => now, limits: { idle: 60_000 } });
      const seen: string[] = [];
      const clockTimer = setInterval(() => (now += 1000), 1000);
      try {
        await onFakeClock(
          models.complete(
            request("claude", "m"),
            () => undefined,
            (s) => seen.push(`${s.phase} ${s.seconds}`),
          ).result,
        );
      } finally {
        clearInterval(clockTimer);
      }
      expect(seen[0]).toBe("thinking 1");
      expect(seen.at(-1)).toMatch(/^writing \d+$/);
      expect(seen.filter((s) => s.startsWith("writing"))).toHaveLength(1);
    }, 15_000);

    describe("what it thought", () => {
      /** A provider that thinks the given pieces aloud, then writes "ok". */
      const aloud = (...pieces: string[]) =>
        scripted({
          stream: async (_job, onText, _signal, onActivity) => {
            for (const piece of pieces) onActivity?.("thinking", piece);
            begin();
            // longer than the delay a thought waits to be sent (on the fake clock)
            await new Promise((r) => setTimeout(r, 400));
            onText("ok");
          },
        });
      /**
       * A request for the lesson task; `thoughts` is what the core says of its row (true for the lesson), absent in
       * `{}`.
       */
      const asking = (said: { thoughts?: boolean } = { thoughts: true }) => ({
        ...request("claude", "m"),
        task: "idea.lesson",
        ...said,
      });
      const thoughtsOf = async (models: ReturnType<typeof adapter>, said?: { thoughts?: boolean }) => {
        const seen: (string | undefined)[] = [];
        await onFakeClock(
          models.complete(
            asking(said),
            () => undefined,
            (s) => seen.push(s.thoughts),
          ).result,
        );
        return seen;
      };

      it(
        "is passed on with the status, in one piece for a burst, when the setting " +
          "is on (the default) and the request allows it",
        async () => {
          const seen = await thoughtsOf(adapter(all(aloud("Let me ", "think."))));
          const said = seen.filter((t) => t !== undefined);
          expect(said.length).toBeGreaterThan(0);
          expect(new Set(said)).toEqual(new Set(["Let me think."]));
        },
      );

      it(
        "is never passed on for a request that does not allow it (the question " +
          "tasks' never do), whatever task it names",
        async () => {
          for (const said of [{ thoughts: false }, {}]) {
            const seen = await thoughtsOf(adapter(all(aloud("the answer is B"))), said);
            expect(
              seen.filter((t) => t !== undefined),
              JSON.stringify(said),
            ).toEqual([]);
          }
        },
      );

      it("is never passed on once the learner turned it off, and the setting is kept", async () => {
        const models = adapter(all(aloud("hidden")));
        expect(await models.showThinking()).toBe(true);
        await models.setShowThinking(false);
        expect(await models.showThinking()).toBe(false);
        expect((await thoughtsOf(models)).filter((t) => t !== undefined)).toEqual([]);
        await models.setShowThinking(true);
        expect((await thoughtsOf(models)).some((t) => t === "hidden")).toBe(true);
      });

      it("is only the last 4000 characters, however long the model thinks", async () => {
        const seen = (
          await thoughtsOf(adapter(all(aloud(...Array.from({ length: 30 }, () => "y".repeat(500)), "THE END"))))
        ).filter((t): t is string => t !== undefined);
        expect(seen.length).toBeGreaterThan(0);
        expect(Math.max(...seen.map((t) => t.length))).toBe(THOUGHTS_CAP);
        expect(seen.at(-1)!.endsWith("THE END")).toBe(true);
      });

      it("is not logged, and a thought is not the reply", async () => {
        const lines: string[] = [];
        const models = adapter(all(aloud("PRIVATE THOUGHT")), { log: (l) => lines.push(formatCall(l)) });
        const pieces: string[] = [];
        expect(await onFakeClock(models.complete(asking(), (t) => pieces.push(t)).result)).toBe("ok");
        expect(pieces).toEqual(["ok"]);
        expect(lines.join("\n")).not.toMatch(/PRIVATE/);
      });

      it("is not sent after the call ends", async () => {
        const seen: string[] = [];
        const p = scripted({
          stream: async (_job, onText, _signal, onActivity) => {
            onActivity?.("thinking", "late");
            onText("ok");
            begin();
          },
        });
        await onFakeClock(
          adapter(all(p)).complete(
            asking(),
            () => undefined,
            (s) => s.thoughts !== undefined && seen.push(s.thoughts),
          ).result,
        );
        const before = seen.length;
        await vi.advanceTimersByTimeAsync(300); // longer than the delay a thought waits to be sent
        expect(seen.length).toBe(before);
      });
    });

    it("logs one timing line per call, with sizes and times and never the prompt or the reply", async () => {
      const lines: string[] = [];
      const models = adapter(all(thinker(10, 2, ["secret reply"])), { log: (l) => lines.push(formatCall(l)) });
      await onFakeClock(
        models.complete(
          {
            ...request("claude", "m1"),
            system: "SECRET system",
            messages: [{ role: "user", content: "SECRET prompt" }],
          },
          () => undefined,
        ).result,
      );
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(
        new RegExp(
          "^model call task=t tier=- provider=claude model=m1 prompt=26 prompt-tokens=- cached-tokens=- " +
            "output-tokens=- first-activity-ms=\\d+ first-text-ms=\\d+ total-ms=\\d+ output=12 outcome=ok$",
        ),
      );
      expect(lines[0]).not.toMatch(/secret/i);
    });

    it("logs the tier the request names and the tokens the provider counted", async () => {
      const calls: CallLine[] = [];
      const counting = scripted({
        stream: async (_job, onText) => {
          onText("ok");
          return { prompt: 1500, cached: 1200, output: 40 };
        },
      });
      await adapter(all(counting), { log: (c) => calls.push(c) }).complete(
        { ...request("claude", "m1"), tier: "deep" },
        () => undefined,
      ).result;
      expect(calls).toEqual([
        expect.objectContaining({
          tier: "deep",
          promptTokens: 1500,
          cachedTokens: 1200,
          outputTokens: 40,
          outcome: "ok",
        }),
      ]);
    });

    it("logs the outcome of a call that timed out, was stopped or failed", async () => {
      const lines: string[] = [];
      const models = adapter(
        {
          ...all(scripted()),
          claude: thinker(10, 100),
          codex: scripted({
            stream: async () => {
              throw new Error("boom /home/x");
            },
          }),
        },
        { log: (l) => lines.push(formatCall(l)), limits: { reply: 60 } },
      );
      await onFakeClock(models.complete(request("claude", "m"), () => undefined).result).catch(() => undefined);
      const stopping = models.complete(request("claude", "m"), () => undefined);
      await begun; // the provider is under way
      stopping.stop();
      await stopping.result.catch(() => undefined);
      await models.complete(request("codex", "m"), () => undefined).result.catch(() => undefined);
      expect(lines.map((l) => /outcome=(\w+)/.exec(l)?.[1])).toEqual(["timeout", "stopped", "error"]);
      expect(lines[0]).toMatch(/first-text-ms=-/);
      expect(lines[2]).not.toMatch(/boom|home/);
    });
  });

  it("a provider that says it is signed out is signed-out from then on", async () => {
    const out = scripted({
      stream: async () => {
        throw new Fault("SIGNED_OUT", "Codex is not signed in.");
      },
    });
    const models = adapter({ ...all(scripted()), codex: out });
    await models.checkProviders();
    await expect(models.complete(request("codex", "m"), () => undefined).result).rejects.toThrow(/^SIGNED_OUT/);
    expect((await models.providers()).find((p) => p.id === "codex")?.state).toBe("signed-out");
  });

  it("an unexpected throw is FAILED without its message, and a reply with no text is FAILED", async () => {
    const odd = scripted({
      stream: async () => {
        throw new Error("ENOENT /home/kay/x");
      },
    });
    const models = adapter({ ...all(scripted()), claude: odd, codex: scripted({ stream: async () => undefined }) });
    await expect(models.complete(request("claude", "m"), () => undefined).result).rejects.toThrow(
      "FAILED: Claude did not answer.",
    );
    await expect(models.complete(request("codex", "m"), () => undefined).result).rejects.toThrow(
      "FAILED: Codex sent no text.",
    );
  });

  it("a reply past the size cap is stopped and fails cleanly", async () => {
    let signal: AbortSignal | undefined;
    const big = scripted({
      stream: (_j: Job, onText: (t: string) => void, s: AbortSignal) =>
        new Promise<void>((_, reject) => {
          signal = s;
          s.addEventListener("abort", () => reject(s.reason));
          for (let i = 0; i < 100; i++) onText("x".repeat(100));
        }),
    });
    const models = adapter({ ...all(scripted()), claude: big }, { limits: { maxReply: 1000 } });
    await expect(models.complete(request("claude", "m"), () => undefined).result).rejects.toThrow(
      /^FAILED: The reply was longer than/,
    );
    expect(signal?.aborted).toBe(true);
  });

  it("shutdown ends a status check under way, and the check says why", async () => {
    let reached!: () => void;
    const asked = new Promise<void>((resolve) => (reached = resolve));
    const signals: AbortSignal[] = [];
    let answer!: () => void;
    const waits = scripted({
      status: (signal) =>
        new Promise<Standing>((resolve) => {
          signals.push(signal);
          signal.addEventListener("abort", () =>
            resolve({ state: "error", models: [], account: null, detail: (signal.reason as Fault).detail }),
          );
          answer = () => resolve(available(["m"]));
          reached();
        }),
    });
    const models = adapter({ ...all(scripted()), claude: waits });
    const checking = models.checkProviders();
    await asked;
    await models.shutdown();
    const aborted = signals[0]?.aborted;
    answer(); // lets the check end even where shutdown did not
    expect(aborted).toBe(true);
    expect((await checking).find((p) => p.id === "claude")).toMatchObject({
      state: "error",
      detail: "Jukpo is closing.",
    });
  });

  it(
    "after shutdown has begun, a reply, a check, a sign-in and a usage reading " +
      "are refused, and no provider is asked or process started",
    async () => {
      const { launcher, spawned } = fakeLauncher();
      const asked: string[] = [];
      const spawning = scripted({
        status: async () => {
          asked.push("status");
          await launcher.start("cli", ["status"], "/w");
          return available(["m"]);
        },
        signIn: async () => {
          asked.push("signIn");
          await launcher.start("cli", ["login"], "/w");
        },
        stream: async (_j, onText) => {
          asked.push("stream");
          await launcher.start("cli", ["-p"], "/w");
          onText("x");
        },
        usage: async () => {
          asked.push("usage");
          await launcher.start("cli", ["usage"], "/w");
          return null;
        },
      });
      const models = adapter(all(spawning), { launcher });
      await models.shutdown();
      await expect(models.complete(request("claude", "m"), () => undefined).result).rejects.toThrow(
        /^STOPPED: Jukpo is closing\.$/,
      );
      await expect(models.checkProviders()).rejects.toThrow(/^STOPPED: Jukpo is closing\.$/);
      await expect(models.signIn("claude")).rejects.toThrow(/^STOPPED: Jukpo is closing\.$/);
      await models.usage(["claude"], "claude").catch(() => undefined);
      expect(asked).toEqual([]);
      expect(spawned).toEqual([]);
    },
  );

  it("shutdown stops every reply under way and kills every process", async () => {
    const hangs = scripted({
      stream: (_j: Job, _t: (t: string) => void, signal: AbortSignal) =>
        new Promise<void>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
          begin();
        }),
    });
    const models = adapter({ ...all(scripted()), claude: hangs });
    const reply = models.complete(request("claude", "m"), () => undefined);
    await begun;
    void models.shutdown();
    await expect(reply.result).rejects.toThrow(/^STOPPED/);
  });
});

describe("with the real providers' wiring", () => {
  it("a Claude reply runs the CLI found on PATH in an empty folder inside the device folder", async () => {
    const bin = join(root, "bin");
    const fake = await installFakeClaude(bin, {
      auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" },
      models: { haiku: "claude-haiku-4-5" },
      reply: ["Hi ", "there"],
    });
    const models = createModelsAdapter({
      device: join(root, "device"),
      home: join(root, "home"),
      platform: process.platform,
      version: "1",
      env: { PATH: `${bin}${delimiter}${dirname(process.execPath)}` },
    });
    const list = await models.checkProviders();
    expect(list.find((p) => p.id === "claude")).toMatchObject({ state: "available", account: "a@b.c · pro" });
    expect(list.find((p) => p.id === "codex")?.state).toBe("not-installed");
    expect(list.find((p) => p.id === "antigravity")?.state).toBe("not-installed");
    await models.setTier("fast", { provider: "claude", model: "haiku" });
    const pieces: string[] = [];
    expect(
      await models.complete(
        {
          model: { provider: "claude", model: "haiku" },
          system: "S",
          messages: [{ role: "user", content: "q" }],
          task: "t",
        },
        (t) => pieces.push(t),
      ).result,
    ).toBe("Hi there");
    const calls = await fake.calls();
    expect(calls.at(-1)?.cwd).toBe(join(root, "device", "models-work"));
    expect(await readdir(join(root, "device", "models-work"))).toEqual([]);
  });
});

describe("plan usage", () => {
  const window = { minutes: 300, scope: null, usedPercent: 40, resetsAt: 1_000 };
  /** A provider that counts its usage readings and says `window`. */
  const counting = (over: Partial<Provider> = {}) => {
    const p = scripted({
      usage: async () => (p.reads++, { plan: "pro", windows: [window], facts: [] }),
      ...over,
    }) as ReturnType<typeof scripted> & { reads: number };
    p.reads = 0;
    return p;
  };
  const ask = {
    model: { provider: "claude", model: "m1" },
    system: "s",
    messages: [{ role: "user", content: "hi" }],
    task: "t",
  } as const;

  it(
    "is what each provider in use reports, in the providers' order; one with no " +
      "way to say, off, or not in use is not read",
    async () => {
      const claude = counting();
      const unused = counting();
      const models = adapter(
        { antigravity: scripted(), claude, codex: counting({ usage: async () => null }), openai: unused },
        { epoch: () => 50_000 },
      );
      await models.setProvider("openai", { enabled: true });
      expect(await models.usage(["antigravity", "claude", "codex"])).toEqual([
        { id: "antigravity", plan: null, windows: null, facts: [], at: null },
        { id: "claude", plan: "pro", windows: [window], facts: [], at: 50_000 },
        { id: "codex", plan: null, windows: null, facts: [], at: 50_000 },
        { id: "openai", plan: null, windows: null, facts: [], at: null },
      ]);
      expect(claude.reads).toBe(1);
      expect(unused.reads).toBe(0);
    },
  );

  it(
    "is read again when old, or after a reply once the reading is five minutes " + "old, and not at every ask",
    async () => {
      let now = 0;
      const claude = counting();
      const models = adapter({ claude }, { epoch: () => now });
      await models.usage(["claude"]);
      await models.usage(["claude"]);
      expect(claude.reads).toBe(1);
      await models.complete(ask, () => undefined).result;
      now = USAGE_AFTER_REPLY - 1;
      await models.usage(["claude"]);
      expect(claude.reads).toBe(1); // a reply, but the reading is recent
      now = USAGE_AFTER_REPLY + 1;
      expect((await models.usage(["claude"]))[1]?.at).toBe(now);
      expect(claude.reads).toBe(2);
      now += USAGE_AFTER_REPLY + 1;
      await models.usage(["claude"]);
      expect(claude.reads).toBe(2); // no reply since
      now += USAGE_FRESH;
      await models.usage(["claude"]);
      expect(claude.reads).toBe(3);
    },
  );

  it("Refresh reads at once and is waited for, but never twice within the floor", async () => {
    let now = 0;
    const claude = counting();
    const models = adapter({ claude }, { epoch: () => now });
    await models.usage(["claude"]);
    now = USAGE_FLOOR - 1;
    await models.usage(["claude"], "claude");
    expect(claude.reads).toBe(1);
    now = USAGE_FLOOR + 1;
    expect((await models.usage(["claude"], "claude"))[1]?.at).toBe(USAGE_FLOOR + 1);
    expect(claude.reads).toBe(2);
  });

  it(
    "a read that fails, or a process that hangs to the deadline, keeps the last " + "good reading and backs off",
    async () => {
      let now = 0;
      let mode: "ok" | "fail" | "hang" = "ok";
      const claude = counting({
        usage: async (signal) => {
          claude.reads++;
          if (mode === "fail") throw new Fault("FAILED", "no");
          if (mode === "hang")
            return new Promise((_r, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
          return { plan: "pro", windows: [window], facts: [] };
        },
      });
      const models = adapter({ claude }, { epoch: () => now, limits: { check: 50 } });
      await models.usage(["claude"]);
      // Old: the read fails. The good reading stands, never "not reported".
      mode = "fail";
      now = USAGE_FRESH + 1;
      await models.usage(["claude"]);
      expect(claude.reads).toBe(2);
      expect((await models.usage(["claude"]))[1]).toMatchObject({ windows: [window], at: 0 });
      // Backing off: still old, but not read again until the pause is over.
      now += USAGE_BACKOFF - 1;
      await models.usage(["claude"]);
      expect(claude.reads).toBe(2);
      // A process that never answers is ended at the deadline, and counts as a failure too.
      mode = "hang";
      now += USAGE_FLOOR;
      expect((await models.usage(["claude"], "claude"))[1]).toMatchObject({ windows: [window], at: 0 });
      expect(claude.reads).toBe(3);
    },
  );

  it("does not ask a provider found signed out", async () => {
    const signedOut = counting({
      status: async () => ({ state: "signed-out", models: [], account: null, detail: null }),
    });
    const models = adapter({ claude: signedOut }, { epoch: () => 7 });
    await models.checkProviders();
    expect((await models.usage(["claude"])).find((u) => u.id === "claude")).toMatchObject({ windows: null, at: null });
    expect(signedOut.reads).toBe(0);
  });

  it("two asks at once read once", async () => {
    let release = () => undefined as void;
    const slow = counting({
      usage: async () => (
        slow.reads++,
        await new Promise<void>((r) => (release = r)),
        { plan: null, windows: [window], facts: [] }
      ),
    });
    const models = adapter({ claude: slow }, { epoch: () => 0 });
    const both = Promise.all([models.usage(["claude"]), models.usage(["claude"])]);
    await vi.waitFor(() => expect(slow.reads).toBe(1));
    release();
    await both;
    expect(slow.reads).toBe(1);
  });

  it("limits a reply reports are a reading: they replace the same windows, and no read follows the reply", async () => {
    let now = 0;
    const said = { minutes: 300, scope: null, usedPercent: 77, resetsAt: 2_000 };
    const claude = counting({
      stream: async (_job, onText, _signal, _activity, onPlan) => (onPlan?.([said]), onText("ok")),
    });
    const models = adapter({ claude }, { epoch: () => now });
    await models.usage(["claude"]);
    now = 10;
    await models.complete(ask, () => undefined).result;
    now = USAGE_AFTER_REPLY + 20;
    expect((await models.usage(["claude"]))[1]).toMatchObject({ windows: [said], at: 10 });
    expect(claude.reads).toBe(1);
    expect(
      mergeWindows([window, { ...window, minutes: 10_080 }], [{ ...said, scope: "Opus" }]).map((w) => w.scope),
    ).toEqual([null, null, "Opus"]);
  });
});
