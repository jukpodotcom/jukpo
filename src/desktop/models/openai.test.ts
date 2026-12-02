import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fault } from "./fault";
import { testEnvironment } from "./fakes";
import { activityOf, thoughtOf, tokensOf, createOpenAI } from "./openai";
import type { Job } from "./provider";

interface Seen {
  method?: string;
  url?: string;
  auth?: string;
  body?: Record<string, unknown>;
}
let server: Server;
let base: string;
let seen: Seen[];
let handler: (req: IncomingMessage, res: ServerResponse, body: string) => void;
const closed: string[] = [];

beforeEach(async () => {
  seen = [];
  closed.length = 0;
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body: body ? (JSON.parse(body) as Record<string, unknown>) : undefined,
      });
      res.on("close", () => closed.push(req.url ?? ""));
      handler(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterEach(
  () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
);

const live = () => new AbortController().signal;
const job = (over: Partial<Job> = {}): Job => ({
  model: "m1",
  system: "You teach.",
  messages: [{ role: "user", content: "hi" }],
  json: false,
  ...over,
});
const provider = (key: string | null = "sk-secret", url?: () => string) =>
  createOpenAI(testEnvironment("/unused", { path: "", home: "", platform: "linux" }), async () => ({
    baseUrl: url?.() ?? base,
    key,
  }));
const sse = (res: ServerResponse, ...events: unknown[]) => {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const e of events) res.write(`data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`);
};
const delta = (content: string) => ({ choices: [{ delta: { content } }] });

describe("an OpenAI-compatible API's status", () => {
  it("lists its models, sending the key as a bearer token", async () => {
    handler = (_q, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "gpt-x" }, { id: "gpt-y" }, { nope: 1 }] }));
    };
    expect(await provider().status(live())).toEqual({
      state: "available",
      account: null,
      detail: null,
      models: [
        { id: "gpt-x", name: "gpt-x" },
        { id: "gpt-y", name: "gpt-y" },
      ],
    });
    expect(seen[0]).toMatchObject({ method: "GET", url: "/v1/models", auth: "Bearer sk-secret" });
  });

  it("sends no Authorization header when there is no key (a local server)", async () => {
    handler = (_q, res) => {
      res.end(JSON.stringify({ data: [] }));
    };
    await provider(null).status(live());
    expect(seen[0]?.auth).toBeUndefined();
  });

  it(
    "a rejected key is needs-setup, a server's own explanation is an error, and " + "nobody listening is an error",
    async () => {
      handler = (_q, res) => {
        res.writeHead(401);
        res.end(JSON.stringify({ error: { message: "Incorrect API key provided" } }));
      };
      const rejected = await provider().status(live());
      expect(rejected.state).toBe("needs-setup");
      expect(rejected.detail).toContain("Incorrect API key provided");
      expect(rejected.detail).not.toContain("sk-secret");
      handler = (_q, res) => {
        res.writeHead(500);
        res.end("upstream exploded");
      };
      expect(await provider().status(live())).toMatchObject({
        state: "error",
        detail: expect.stringContaining("HTTP 500: upstream exploded"),
      });
      handler = (_q, res) => {
        res.end("<html>");
      };
      expect((await provider().status(live())).state).toBe("error");
      const port = (server.address() as AddressInfo).port;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const down = await provider("k", () => `http://127.0.0.1:${port}/v1`).status(live());
      expect(down.state).toBe("error");
      expect(down.detail).toMatch(new RegExp(`^Cannot reach 127\\.0\\.0\\.1:${port} \\(\\w+\\)\\.$`));
    },
  );

  it("without an address it needs setup", async () => {
    expect((await provider("k", () => "").status(live())).state).toBe("needs-setup");
  });
});

describe("an OpenAI-compatible reply", () => {
  it("posts the system prompt and conversation as chat completions, streamed, and hands each piece on", async () => {
    handler = (_q, res) => {
      sse(res, delta("Two "), { choices: [{ delta: {} }] }, delta("plus two"), "[DONE]");
      res.end();
    };
    const pieces: string[] = [];
    await provider().stream(
      job({
        messages: [
          { role: "user", content: "a" },
          { role: "assistant", content: "b" },
          { role: "user", content: "c" },
        ],
      }),
      (t) => pieces.push(t),
      live(),
    );
    expect(pieces).toEqual(["Two ", "plus two"]);
    expect(seen[0]).toMatchObject({ method: "POST", url: "/v1/chat/completions", auth: "Bearer sk-secret" });
    expect(seen[0]?.body).toEqual({
      model: "m1",
      stream: true,
      messages: [
        { role: "system", content: "You teach." },
        { role: "user", content: "a" },
        { role: "assistant", content: "b" },
        { role: "user", content: "c" },
      ],
    });
  });

  it("resolves with the tokens the last chunk's usage counted, and none when the server says none", async () => {
    handler = (_q, res) => {
      sse(res, delta("Hi"), { choices: [], usage: { prompt_tokens: 40, completion_tokens: 2 } }, "[DONE]");
      res.end();
    };
    expect(await provider().stream(job(), () => undefined, live())).toEqual({ prompt: 40, cached: null, output: 2 });
    handler = (_q, res) => {
      sse(res, delta("Hi"), "[DONE]");
      res.end();
    };
    expect(await provider().stream(job(), () => undefined, live())).toEqual({
      prompt: null,
      cached: null,
      output: null,
    });
  });

  it("asks for JSON mode only when asked, and says so in the system prompt", async () => {
    handler = (_q, res) => {
      sse(res, "[DONE]");
      res.end();
    };
    await provider().stream(job({ json: true }), () => undefined, live());
    expect(seen[0]?.body?.["response_format"]).toEqual({ type: "json_object" });
    expect(JSON.stringify(seen[0]?.body?.["messages"])).toContain("one JSON value");
    await provider().stream(job(), () => undefined, live());
    expect(seen[1]?.body).not.toHaveProperty("response_format");
  });

  it("a stream that ends without [DONE] still delivered everything", async () => {
    handler = (_q, res) => {
      sse(res, delta("all"));
      res.end();
    };
    const pieces: string[] = [];
    await provider().stream(job(), (t) => pieces.push(t), live());
    expect(pieces).toEqual(["all"]);
  });

  it("failures carry the server's words and never the key; a wrong key is NEEDS_SETUP", async () => {
    handler = (_q, res) => {
      res.writeHead(429);
      res.end(JSON.stringify({ error: { message: "Rate limit reached" } }));
    };
    const limited = await provider()
      .stream(job(), () => undefined, live())
      .catch((e: unknown) => e);
    expect((limited as Fault).code).toBe("FAILED");
    expect((limited as Fault).message).toMatch(/HTTP 429: Rate limit reached$/);
    handler = (_q, res) => {
      res.writeHead(401);
      res.end("{}");
    };
    expect(
      (
        (await provider()
          .stream(job(), () => undefined, live())
          .catch((e: unknown) => e)) as Fault
      ).code,
    ).toBe("NEEDS_SETUP");
    handler = (_q, res) => {
      sse(res, delta("x"), { error: { message: "model overloaded" } });
      res.end();
    };
    await expect(provider().stream(job(), () => undefined, live())).rejects.toThrow(
      /stopped the reply: model overloaded/,
    );
    handler = (_q, res) => {
      sse(res, "{not json");
      res.end();
    };
    await expect(provider().stream(job(), () => undefined, live())).rejects.toThrow(/not JSON/);
    for (const e of [limited]) expect(String(e)).not.toContain("sk-secret");
  });

  it("puts together an event that arrives in pieces, split anywhere (even inside a character)", async () => {
    const line = `data: ${JSON.stringify(delta("héllo wörld"))}\n\ndata: [DONE]\n\n`;
    const bytes = Buffer.from(line);
    handler = async (_q, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (let i = 0; i < bytes.length; i += 7) {
        res.write(bytes.subarray(i, i + 7));
        await new Promise((r) => setTimeout(r, 2));
      }
      res.end();
    };
    const pieces: string[] = [];
    await provider().stream(job(), (t) => pieces.push(t), live());
    expect(pieces).toEqual(["héllo wörld"]);
  });

  it(
    "a line that never ends fails the reply cleanly, and so does a huge model " +
      "list; an error body is read only so far",
    async () => {
      handler = (_q, res) => {
        res.writeHead(200);
        res.write(`data: ${"x".repeat(600_000)}`);
        setTimeout(() => res.end(), 200);
      };
      await expect(provider().stream(job(), () => undefined, live())).rejects.toThrow(/FAILED: .*too long/);
      handler = (_q, res) => {
        res.writeHead(200);
        res.end(JSON.stringify({ data: [{ id: "x".repeat(5_000_000) }] }));
      };
      expect(await provider().status(live())).toMatchObject({
        state: "error",
        detail: expect.stringMatching(/too long/),
      });
      handler = (_q, res) => {
        res.writeHead(500);
        res.end("e".repeat(5_000_000));
      };
      const failed = (await provider()
        .stream(job(), () => undefined, live())
        .catch((e: unknown) => e)) as Fault;
      expect(failed.message.length).toBeLessThan(500);
    },
  );

  it("a line over the limit fails the reply however it is cut: its end arriving with it changes nothing", async () => {
    // Just over 256 KiB, in two pieces: the second holds both the byte that crosses the limit and the line's end.
    const head = `data: ${JSON.stringify(delta("")).slice(0, -5)}`;
    const line = `${head}${"x".repeat(256 * 1024 + 100 - head.length)}"}}]}`;
    const pieces = [line.slice(0, 200_000), `${line.slice(200_000)}\n\ndata: [DONE]\n\n`].map((p) =>
      new TextEncoder().encode(p),
    );
    const body = new ReadableStream<Uint8Array>({
      pull: (c) => void (pieces.length > 0 ? c.enqueue(pieces.shift()!) : c.close()),
    });
    const cut = createOpenAI(
      testEnvironment("/unused", { path: "", home: "", platform: "linux" }, { fetch: async () => new Response(body) }),
      async () => ({ baseUrl: base, key: null }),
    );
    await expect(cut.stream(job(), () => undefined, live())).rejects.toThrow(/FAILED: .*too long/);
  });

  it("a redirect is reported as one, not followed, and the key does not go to its target", async () => {
    handler = (_q, res) => {
      res.writeHead(307, { location: "http://127.0.0.1:9/elsewhere" });
      res.end();
    };
    const error = (await provider()
      .stream(job(), () => undefined, live())
      .catch((e: unknown) => e)) as Fault;
    expect(error.message).toMatch(/^FAILED: 127\.0\.0\.1:\d+ redirected the request/);
    expect((await provider().status(live())).detail).toMatch(/redirected the request/);
  });

  it("stopping closes the connection and rejects with the signal's reason", async () => {
    handler = (_q, res) => {
      sse(res, delta("A")); /* never ends */
    };
    const stop = new AbortController();
    await expect(
      provider().stream(job(), () => stop.abort(new Fault("STOPPED", "Stopped.")), stop.signal),
    ).rejects.toThrow("STOPPED: Stopped.");
    await vi.waitFor(() => expect(closed).toContain("/v1/chat/completions"));
  });

  it("a deadline that passes before the server answers rejects with the signal's reason", async () => {
    handler = () => undefined; // never answers
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Fault("TIMEOUT", "took too long")), 50);
    await expect(provider().stream(job(), () => undefined, stop.signal)).rejects.toThrow("TIMEOUT: took too long");
  });
});

describe("a server or a network error that echoes the key", () => {
  const KEY = "sk-test-DUMMY0123456789abcdefDUMMY0123456789";
  const echoing = (fetch: typeof globalThis.fetch) =>
    createOpenAI(testEnvironment("/unused", { path: "", home: "", platform: "linux" }, { fetch }), async () => ({
      baseUrl: base,
      key: KEY,
    }));
  /** Every failure the provider can give, as the text that would cross to the renderer and reach a log. */
  const failures = async (p: ReturnType<typeof createOpenAI>): Promise<string[]> => [
    String((await p.status(live())).detail),
    String(
      await p
        .stream(job(), () => undefined, live())
        .then(
          () => "no failure",
          (e: unknown) => (e instanceof Error ? e.message : String(e)),
        ),
    ),
  ];
  const noKey = (said: string[]) => {
    for (const text of said) {
      expect(text).not.toContain(KEY);
      // Not even the start of it, as a cut-off excerpt would leave.
      expect(text).not.toContain(KEY.slice(0, 12));
    }
  };

  it(
    "an error body that names the key, as a JSON message or plain text, and cut " + "off anywhere, says <key> instead",
    async () => {
      for (const body of [
        JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }),
        `bad key ${KEY}`,
        `${"x".repeat(280)} ${KEY}`,
      ]) {
        for (const status of [401, 500]) {
          handler = (_q, res) => {
            res.writeHead(status);
            res.end(body);
          };
          const said = await failures(provider(KEY));
          noKey(said);
          if (!body.startsWith("x")) for (const text of said) expect(text).toContain("<key>");
        }
      }
    },
  );

  it("an error in the stream that names the key says <key> instead", async () => {
    handler = (_q, res) => {
      sse(res, delta("x"), { error: { message: `key ${KEY} is over its quota` } });
      res.end();
    };
    const failed = (await provider(KEY)
      .stream(job(), () => undefined, live())
      .catch((e: unknown) => e)) as Fault;
    expect(failed.message).toMatch(/stopped the reply: key <key> is over its quota$/);
    noKey([failed.message, failed.detail]);
  });

  it("a fetch that throws with the key in its message or its cause tells neither", async () => {
    const thrown = Object.assign(new TypeError(`fetch failed for Bearer ${KEY}`), {
      cause: Object.assign(new Error(`connection refused, Authorization: Bearer ${KEY}`), { code: KEY }),
    });
    noKey(await failures(echoing(() => Promise.reject(thrown))));
  });
});

describe("an OpenAI-compatible reply that reasons first", () => {
  it(
    "reports streamed reasoning (under any of its usual names) and tool calls " + "as activity, never as text",
    async () => {
      handler = (_q, res) => {
        sse(
          res,
          { choices: [{ delta: { role: "assistant" } }] },
          { choices: [{ delta: { reasoning_content: "secret" } }] },
          { choices: [{ delta: { reasoning: "secret" } }] },
          { choices: [{ delta: { reasoning_details: [{ text: "secret" }] } }] },
          { choices: [{ delta: { tool_calls: [{ index: 0 }] } }] },
          delta("Hi"),
          "[DONE]",
        );
        res.end();
      };
      const pieces: string[] = [];
      const kinds: string[] = [];
      await provider().stream(
        job(),
        (t) => pieces.push(t),
        live(),
        (k) => kinds.push(k),
      );
      expect(pieces).toEqual(["Hi"]);
      expect(kinds).toEqual(["thinking", "thinking", "thinking", "working"]);
    },
  );

  it("a delta with empty reasoning, or only a role, proves nothing", () => {
    expect([
      thoughtOf({ reasoning_content: "a" }),
      thoughtOf({ reasoning: "b" }),
      thoughtOf({ reasoning_details: [{ text: "c" }] }),
      thoughtOf({ content: "reply" }),
    ]).toEqual(["a", "b", null, null]);
    expect([
      activityOf({}),
      activityOf({ role: "assistant" }),
      activityOf({ reasoning_content: "" }),
      activityOf({ reasoning_content: null }),
    ]).toEqual([null, null, null, null]);
  });
});

it("reads the tokens a server counted from a chunk's usage, for the call log", () => {
  expect(
    tokensOf({ prompt_tokens: 900, completion_tokens: 120, prompt_tokens_details: { cached_tokens: 512 } }),
  ).toEqual({ prompt: 900, cached: 512, output: 120 });
  expect(tokensOf({ prompt_tokens: 900 })).toEqual({ prompt: 900, cached: null, output: null });
  expect(tokensOf(undefined)).toEqual({ prompt: null, cached: null, output: null });
});
