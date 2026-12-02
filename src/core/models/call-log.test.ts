import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { DEVICE_FILES } from "../device/device-files";
import { createCallLog, formatCall, parseCall, summarize, type CallLine } from "./call-log";

const call = (over: Partial<CallLine> = {}): CallLine => ({
  task: "idea.lesson",
  tier: "standard",
  provider: "claude",
  model: "sonnet",
  promptChars: 8000,
  promptTokens: 2100,
  cachedTokens: 1800,
  outputTokens: 1900,
  outputChars: 7500,
  firstActivityMs: 1200,
  firstTextMs: 5400,
  totalMs: 71_000,
  outcome: "ok",
  ...over,
});

describe("a call's line", () => {
  it("is read back as it was written", () => {
    for (const c of [
      call(),
      call({
        tier: null,
        promptTokens: null,
        cachedTokens: null,
        outputTokens: null,
        firstActivityMs: null,
        firstTextMs: null,
        outcome: "timeout",
      }),
      call({ tier: "own", provider: "codex" }),
    ]) {
      expect(parseCall(formatCall(c))).toEqual(c);
    }
  });

  it("reads an older line, written before it said the tier and tokens", () => {
    const old =
      "model call task=idea.bank provider=antigravity model=gemini prompt=15000 " +
      "first-activity-ms=4600 first-text-ms=46000 total-ms=88000 output=21000 outcome=ok";
    expect(parseCall(old)).toMatchObject({
      task: "idea.bank",
      tier: null,
      promptTokens: null,
      outputTokens: null,
      totalMs: 88_000,
      outputChars: 21_000,
    });
  });

  it("is never more than one line, and a name cannot add a key", () => {
    const line = formatCall(call({ task: "idea.lesson\nmodel call task=x", model: "m outcome=error" }));
    expect(line.split("\n")).toHaveLength(1);
    expect(parseCall(line)).toMatchObject({ model: "m?outcome=error", outcome: "ok" });
  });

  it("is null for what is not a call", () => {
    for (const line of [
      "",
      "updates are off: dev",
      "model call task=x",
      "model call task=x total-ms=5 outcome=maybe",
      "model call total-ms=5 outcome=ok",
    ])
      expect(parseCall(line)).toBeNull();
  });
});

describe("the summary", () => {
  it("is per task, the most called first, with medians of the calls that ended with a reply", () => {
    const log = [
      call({ task: "idea.bank", totalMs: 88_000, outputTokens: 6000 }),
      call({ task: "idea.bank", totalMs: 174_000, outputTokens: 9000 }),
      call({ task: "idea.bank", totalMs: 120_000, outputTokens: 7000 }),
      call({ task: "idea.bank", totalMs: 3000, outcome: "error", outputTokens: null }),
      call({ totalMs: 71_000, firstTextMs: 58_000 }),
    ]
      .map(formatCall)
      .join("\n");
    expect(summarize(`noise\n${log}\n`)).toEqual([
      {
        task: "idea.bank",
        calls: 4,
        ok: 3,
        seconds: 120,
        firstTextSeconds: 5.4,
        promptTokens: 2100,
        cachedTokens: 1800,
        outputTokens: 7000,
        outputChars: 7500,
      },
      {
        task: "idea.lesson",
        calls: 1,
        ok: 1,
        seconds: 71,
        firstTextSeconds: 58,
        promptTokens: 2100,
        cachedTokens: 1800,
        outputTokens: 1900,
        outputChars: 7500,
      },
    ]);
  });

  it("says null where no call said it", () => {
    expect(summarize(formatCall(call({ promptTokens: null, outcome: "stopped" })))).toEqual([
      {
        task: "idea.lesson",
        calls: 1,
        ok: 0,
        seconds: null,
        firstTextSeconds: null,
        promptTokens: null,
        cachedTokens: null,
        outputTokens: null,
        outputChars: null,
      },
    ]);
  });
});

describe("the log in the device folder", () => {
  it("keeps the calls in order, and past its cap drops the older half", async () => {
    const port = fakePort();
    const cap = 5000;
    const log = createCallLog(port.device, cap);
    expect(await log.read()).toBe("");
    await Promise.all([log.add(call({ task: "a" })), log.add(call({ task: "b" }))]);
    expect(
      (await log.read())
        .split("\n")
        .filter(Boolean)
        .map((l) => parseCall(l)?.task),
    ).toEqual(["a", "b"]);
    // Lines of under 250 bytes: this many are well past the cap.
    const many = Math.ceil(cap / 150);
    for (let i = 0; i < many; i++) void log.add(call({ task: `t${i}` }));
    const text = await log.read();
    expect(text.length).toBeLessThanOrEqual(cap);
    const tasks = text
      .split("\n")
      .filter(Boolean)
      .map((l) => parseCall(l)?.task);
    expect(tasks.at(-1)).toBe(`t${many - 1}`);
    expect(tasks).not.toContain("a");
    expect(await port.device.readText(DEVICE_FILES.calls)).toBe(text);
  });

  it("a log that cannot be written is no failure of the call", async () => {
    const port = fakePort();
    const device = port.device;
    const broken = {
      appendText: () => Promise.reject(new Error("EACCES")),
      readText: (p: string) => device.readText(p),
      writeText: (p: string, t: string) => device.writeText(p, t),
      stat: (p: string) => device.stat(p),
    };
    await expect(createCallLog(broken).add(call())).resolves.toBeUndefined();
  });
});
