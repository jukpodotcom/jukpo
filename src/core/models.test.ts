import { describe, expect, it } from "vitest";
import { fakePort } from "./fake-port";
import { createCore } from "./index";
import { ModelError, toModelError } from "./models";

const user = [{ role: "user", content: "hi" }] as const;
const choose = (port: ReturnType<typeof fakePort>, tier: "fast" | "standard" | "deep", model: string) => port.models.setTier(tier, { provider: "claude", model });

it("a tier with a model of its own is asked for it", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  await choose(port, "deep", "opus");
  const reply = createCore(port).models.ask("explain", "deep", "be brief", user);
  expect(await reply.result).toBe("ok");
  expect(port.models.requests).toEqual([{ tier: "deep", system: "be brief", messages: user, task: "explain" }]);
});

it("a tier with no model uses Standard's", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  await createCore(port).models.ask("quiz", "fast", "", user).result;
  expect(port.models.requests[0]?.tier).toBe("standard");
});

it("with no Standard model there is nothing to ask: NO_MODEL, and the port is not called", async () => {
  const port = fakePort();
  await choose(port, "fast", "haiku");
  const error = await createCore(port).models.ask("quiz", "deep", "", user).result.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ModelError);
  expect((error as ModelError).code).toBe("NO_MODEL");
  expect(port.models.requests).toEqual([]);
});

it("pieces reach onText as they are written, and json is passed only when asked", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  port.models.script = () => ["{", '"a":1', "}"];
  const seen: string[] = [];
  const text = await createCore(port).models.ask("t", "standard", "", user, { json: true, onText: (p) => seen.push(p) }).result;
  expect(seen).toEqual(["{", '"a":1', "}"]);
  expect(text).toBe('{"a":1}');
  expect(port.models.requests[0]?.json).toBe(true);
  await createCore(port).models.ask("t", "standard", "", user).result;
  expect("json" in (port.models.requests[1] ?? {})).toBe(false);
});

it("stop ends the reply, even before it has started", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  port.models.script = () => ["a", "b", "c", "d"];
  const early = createCore(port).models.ask("t", "standard", "", user);
  early.stop();
  expect(((await early.result.catch((e: unknown) => e)) as ModelError).code).toBe("STOPPED");
  expect(port.models.requests).toEqual([]);

  const seen: string[] = [];
  const later = createCore(port).models.ask("t", "standard", "", user, { onText: (p) => { seen.push(p); later.stop(); } });
  expect(((await later.result.catch((e: unknown) => e)) as ModelError).code).toBe("STOPPED");
  expect(seen).toEqual(["a"]);
});

it("every failure is a ModelError with its code, whatever prefix a transport put on it", () => {
  expect(toModelError(new Error("SIGNED_OUT: Codex is not signed in.")).code).toBe("SIGNED_OUT");
  const crossed = toModelError(new Error("Error invoking remote method 'models:complete': Error: TIMEOUT: Claude Code took too long."));
  expect(crossed.code).toBe("TIMEOUT");
  expect(crossed.message).toBe("Claude Code took too long.");
  expect(toModelError(new Error("boom")).code).toBe("FAILED");
  expect(toModelError("ODD: thing").code).toBe("FAILED");
});

it("modelOf names the model of a tier as the record does (Claude is claude-code), Standard's for a tier with none, null with none chosen", async () => {
  const port = fakePort();
  const { models } = createCore(port);
  expect(await models.modelOf("standard")).toBeNull();
  await choose(port, "standard", "sonnet");
  await choose(port, "fast", "haiku");
  expect(await models.modelOf("fast")).toEqual({ provider: "claude-code", model: "haiku" });
  expect(await models.modelOf("deep")).toEqual({ provider: "claude-code", model: "sonnet" });
});

describe("which model answers", () => {
  const two = async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    await port.models.setTier("deep", { provider: "codex", model: "gpt" });
    return { port, models: createCore(port).models };
  };
  it("names a tier's model as the record does, falling back to Standard's, or null with none", async () => {
    const { models } = await two();
    expect(await models.modelOf("deep")).toEqual({ provider: "codex", model: "gpt" });
    expect(await models.modelOf("fast")).toEqual({ provider: "claude-code", model: "sonnet" });
    expect(await createCore(fakePort()).models.modelOf("standard")).toBeNull();
  });
  it("asks a tier on another provider than the one named, and says it is independent", async () => {
    const { port, models } = await two();
    const got = await models.askElsewhere("check", "standard", "claude-code", "sys", user).result;
    expect(got).toEqual({ text: "ok", independent: true, by: { provider: "codex", model: "gpt" } });
    expect(port.models.requests[0]?.tier).toBe("deep");
  });
  it("uses Standard and says it is not independent when no tier is on another provider", async () => {
    const { port, models } = await two();
    await port.models.setTier("deep", null);
    const got = await models.askElsewhere("check", "deep", "claude-code", "sys", user).result;
    expect(got).toMatchObject({ independent: false, by: { provider: "claude-code" } });
    expect(port.models.requests[0]?.tier).toBe("standard");
    await expect(createCore(fakePort()).models.askElsewhere("check", "deep", "codex", "sys", user).result).rejects.toMatchObject({ code: "NO_MODEL" });
  });
});
