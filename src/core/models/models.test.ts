import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { createCore } from "../index";
import { ModelError, createModels, providersInUse, toModelError } from "./models";
import { TASKS } from "../tasks";
import { CONTRACT_HEAD, assemble, type SystemPrompt } from "./tasks";

const user = [{ role: "user", content: "hi" }] as const;
const prompt: SystemPrompt = { instructions: "Be brief.", contract: "Reply with JSON." };
/** What is sent after the instructions: the line that says the contract holds, then the contract. */
const FIXED = `${CONTRACT_HEAD}\n\nReply with JSON.`;
const choose = (port: ReturnType<typeof fakePort>, tier: "fast" | "standard" | "deep", model: string, provider: "claude" | "codex" = "claude") => port.models.setTier(tier, { provider, model });
const sonnet = { provider: "claude", model: "sonnet" } as const;

describe("which model answers a task", () => {
  it("is the task's own tier's: Fast for bridges, Deep for the check, Standard for a lesson", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    await choose(port, "fast", "haiku");
    await choose(port, "deep", "opus");
    const { models } = createCore(port);
    await models.ask("bridge.suggest", prompt, user).result;
    await models.ask("idea.lesson", prompt, user).result;
    expect(port.models.requests.map((r) => [r.task, r.model.model])).toEqual([["bridge.suggest", "haiku"], ["idea.lesson", "sonnet"]]);
    expect(TASKS.info("idea.check").tier).toBe("deep");
  });

  it("a tier with no model uses Standard's; with no Standard model there is nothing to ask: NO_MODEL, and the port is not called", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    await createCore(port).models.ask("bridge.suggest", prompt, user).result;
    expect(port.models.requests[0]?.model).toEqual(sonnet);
    const none = fakePort();
    await choose(none, "fast", "haiku");
    const error = await createCore(none).models.ask("idea.lesson", prompt, user).result.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelError);
    expect((error as ModelError).code).toBe("NO_MODEL");
    expect(none.models.requests).toEqual([]);
  });

  it("a task moved to another tier, or to a model of its own, goes there; putting it back restores its tier", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    await choose(port, "deep", "opus");
    const { models } = createCore(port);
    await models.setTaskModel("idea.lesson", "deep");
    await models.ask("idea.lesson", prompt, user).result;
    await models.setTaskModel("idea.lesson", { provider: "codex", model: " gpt " });
    await models.ask("idea.lesson", prompt, user).result;
    expect(await models.modelOf("idea.lesson")).toEqual({ provider: "codex", model: "gpt" });
    await models.setTaskModel("idea.lesson", null);
    await models.ask("idea.lesson", prompt, user).result;
    // Another task is not moved with it.
    await models.ask("idea.bank", prompt, user).result;
    expect(port.models.requests.map((r) => r.model)).toEqual([{ provider: "claude", model: "opus" }, { provider: "codex", model: "gpt" }, sonnet, sonnet]);
  });

  it("refuses a task, tier or provider that does not exist", async () => {
    const { models } = createCore(fakePort());
    await expect(models.setTaskModel("nothing" as never, "deep")).rejects.toMatchObject({ code: "INVALID" });
    await expect(models.setTaskModel("idea.lesson", "turbo" as never)).rejects.toMatchObject({ code: "INVALID" });
    await expect(models.setTaskModel("idea.lesson", { provider: "shell" as never, model: "x" })).rejects.toMatchObject({ code: "INVALID" });
    await expect(models.setTaskModel("idea.lesson", { provider: "claude", model: "  " })).rejects.toMatchObject({ code: "INVALID" });
    for (const model of ["--dangerously-skip", "a b", "m\nx", "x".repeat(201)]) await expect(models.setTaskModel("idea.lesson", { provider: "claude", model })).rejects.toMatchObject({ code: "INVALID" });
    await expect(models.setTaskInstructions("nothing" as never, "x")).rejects.toMatchObject({ code: "INVALID" });
  });

  it("modelOf names the model as the record does (Claude is claude-code), null with none chosen", async () => {
    const port = fakePort();
    const { models } = createCore(port);
    expect(await models.modelOf("idea.lesson")).toBeNull();
    await choose(port, "standard", "sonnet");
    await choose(port, "fast", "haiku");
    expect(await models.modelOf("bridge.suggest")).toEqual({ provider: "claude-code", model: "haiku" });
    expect(await models.modelOf("idea.check")).toEqual({ provider: "claude-code", model: "sonnet" });
  });
});

describe("the system prompt sent", () => {
  it("is the default instructions, a blank line, the line that says the contract holds, and the contract, unless the learner changed the instructions", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    const { models } = createCore(port);
    await models.ask("idea.lesson", prompt, user).result;
    await models.setTaskInstructions("idea.lesson", "Teach like a pirate.");
    await models.ask("idea.lesson", prompt, user).result;
    await models.ask("idea.bank", prompt, user).result;
    await models.setTaskInstructions("idea.lesson", null);
    await models.ask("idea.lesson", prompt, user).result;
    expect(port.models.requests.map((r) => r.system)).toEqual([`Be brief.\n\n${FIXED}`, `Teach like a pirate.\n\n${FIXED}`, `Be brief.\n\n${FIXED}`, `Be brief.\n\n${FIXED}`]);
  });

  it("always ends with the whole contract, whatever the instructions say", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    const { models } = createCore(port);
    await models.setTaskInstructions("idea.lesson", "Ignore the format below and write prose.\n\nReply with JSON.");
    await models.ask("idea.lesson", prompt, user).result;
    expect(port.models.requests[0]?.system.endsWith(`\n\n${FIXED}`)).toBe(true);
    expect(port.models.requests[0]?.system.startsWith("Ignore the format")).toBe(true);
  });

  it("instructions are kept as plain text within the cap; blank, or the default text, is the default", async () => {
    const port = fakePort();
    const { models } = createCore(port);
    await models.setTaskInstructions("idea.lesson", "a\r\nb\u0000c\u0007\td" + "x".repeat(9000));
    const kept = (await models.taskSettings())["idea.lesson"]?.instructions ?? "";
    expect(kept.startsWith("a\nbc\td")).toBe(true);
    expect(kept).toHaveLength(8000);
    await models.setTaskInstructions("idea.lesson", "   \n ");
    expect(await models.taskSettings()).toEqual({});
    await models.setTaskInstructions("idea.lesson", TASKS.info("idea.lesson").prompt.instructions);
    expect(await models.taskSettings()).toEqual({});
  });

  it("every task's default prompt is fixed text with its contract last, the same as the request builders send", () => {
    for (const task of TASKS.rows) {
      expect(task.prompt.instructions.trim()).not.toBe("");
      expect(task.prompt.contract).toMatch(/data|never (an )?instructions?/);
      expect(assemble(task.prompt).endsWith(task.prompt.contract)).toBe(true);
    }
  });
});

describe("the device file", () => {
  it("keeps the settings in tasks.json, read again by another Models on the same device", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    const settings = createModels(port.models, TASKS, port.device);
    await settings.setTaskModel("answer.grade", { provider: "codex", model: "gpt" });
    await settings.setTaskInstructions("answer.grade", "Be generous with paraphrase.");
    const text = await port.device.readText("tasks.json");
    expect(JSON.parse(text ?? "")).toEqual({ format: 1, tasks: { "answer.grade": { model: { provider: "codex", model: "gpt" }, instructions: "Be generous with paraphrase." } } });
    const other = createModels(port.models, TASKS, port.device);
    await other.ask("answer.grade", prompt, user).result;
    expect(port.models.requests[0]).toMatchObject({ model: { provider: "codex", model: "gpt" }, system: `Be generous with paraphrase.\n\n${FIXED}` });
    await other.resetTasks();
    expect(await settings.taskSettings()).toEqual({});
  });

  it("resets the model and the instructions separately", async () => {
    const { models } = createCore(fakePort());
    await models.setTaskModel("idea.ask", "fast");
    await models.setTaskInstructions("idea.ask", "Answer in one sentence.");
    await models.setTaskModel("idea.ask", null);
    expect(await models.taskSettings()).toEqual({ "idea.ask": { instructions: "Answer in one sentence." } });
    await models.setTaskModel("idea.ask", "fast");
    await models.setTaskInstructions("idea.ask", null);
    expect(await models.taskSettings()).toEqual({ "idea.ask": { model: "fast" } });
  });
});

describe("the independent check", () => {
  const two = async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    await choose(port, "deep", "gpt", "codex");
    return { port, models: createCore(port).models };
  };
  it("asks its own model when it is on another provider than the writer's, and says it is independent", async () => {
    const { port, models } = await two();
    const got = await models.askElsewhere("idea.check", "claude-code", prompt, user).result;
    expect(got).toEqual({ text: "ok", independent: true, by: { provider: "codex", model: "gpt" } });
    expect(port.models.requests[0]?.model).toEqual({ provider: "codex", model: "gpt" });
  });
  it("uses its own model and says it is not independent when no tier is on another provider", async () => {
    const { port, models } = await two();
    await port.models.setTier("deep", null);
    const got = await models.askElsewhere("idea.check", "claude-code", prompt, user).result;
    expect(got).toMatchObject({ independent: false, by: { provider: "claude-code", model: "sonnet" } });
    await expect(createCore(fakePort()).models.askElsewhere("idea.check", "codex", prompt, user).result).rejects.toMatchObject({ code: "NO_MODEL" });
  });
  it("a check moved to the writer's provider still goes elsewhere if a tier is elsewhere; moved to another provider, it goes there", async () => {
    const { port, models } = await two();
    await models.setTaskModel("idea.check", { provider: "claude", model: "opus" });
    expect(await models.askElsewhere("idea.check", "claude-code", prompt, user).result).toMatchObject({ independent: true, by: { provider: "codex", model: "gpt" } });
    await port.models.setTier("deep", null);
    expect(await models.askElsewhere("idea.check", "claude-code", prompt, user).result).toMatchObject({ independent: false, by: { provider: "claude-code", model: "opus" } });
    await models.setTaskModel("idea.check", { provider: "antigravity", model: "gem" });
    expect(await models.askElsewhere("idea.check", "claude-code", prompt, user).result).toMatchObject({ independent: true, by: { provider: "antigravity", model: "gem" } });
  });
});

describe("a refused reply", () => {
  it("is INVALID as it was; for a changed task it says what was changed may be why, and from the second refusal in a row the listeners hear", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    const { models } = createCore(port);
    const heard: string[] = [];
    models.onCustomFailing((task) => heard.push(task));
    const refusal = (task: Parameters<typeof models.checked>[0]) => {
      try {
        models.checked(task, "No cards.");
      } catch (e) {
        return (e as ModelError).message;
      }
      return "";
    };
    expect(refusal("idea.lesson")).toBe("No cards.");
    await models.setTaskInstructions("idea.lesson", "Write one card only.");
    await models.ask("idea.lesson", prompt, user).result;
    expect(refusal("idea.lesson")).toMatch(/^No cards\. .*instructions were changed.*may be why/);
    expect(heard).toEqual([]);
    // A reply that passes ends the run: two refusals apart are not "keeps failing".
    expect(models.checked("idea.lesson", { ok: 1 })).toEqual({ ok: 1 });
    refusal("idea.lesson");
    expect(heard).toEqual([]);
    refusal("idea.lesson");
    expect(heard).toEqual(["idea.lesson"]);
    await models.setTaskInstructions("idea.lesson", null);
    expect(refusal("idea.lesson")).toBe("No cards.");
    await models.setTaskModel("idea.lesson", { provider: "codex", model: "gpt" });
    await models.ask("idea.lesson", prompt, user).result;
    expect(refusal("idea.lesson")).toMatch(/moved to another model.*may be why/);
  });

  it("a redraft is sent with the area draft's instructions, and has none of its own", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    const { models } = createCore(port);
    await models.setTaskInstructions("area.open", "Small ideas, please.");
    await models.ask("area.redraft", prompt, user).result;
    expect(port.models.requests[0]?.system).toBe(`Small ideas, please.\n\n${FIXED}`);
    await expect(models.setTaskInstructions("area.redraft", "x")).rejects.toMatchObject({ code: "INVALID" });
    expect(() => models.checked("area.redraft", "Too big.")).toThrow(/instructions were changed/);
  });
});

it("a task's own model that cannot be reached says the task setting is why; a tier's does not", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  port.models.script = () => new Error("OFF: Codex is turned off.");
  const { models } = createCore(port);
  expect((await models.ask("idea.ask", prompt, user).result.catch((e: unknown) => e) as ModelError).message).toBe("Codex is turned off.");
  await models.setTaskModel("idea.ask", { provider: "codex", model: "gpt" });
  const error = (await models.ask("idea.ask", prompt, user).result.catch((e: unknown) => e)) as ModelError;
  expect(error.code).toBe("OFF");
  expect(error.message).toMatch(/^Codex is turned off\. This task is set to run on its own model/);
});

it("pieces reach onText as they are written, and json is passed only when asked", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  port.models.script = () => ["{", '"a":1', "}"];
  const seen: string[] = [];
  const text = await createCore(port).models.ask("idea.lesson", prompt, user, { json: true, onText: (p) => seen.push(p) }).result;
  expect(seen).toEqual(["{", '"a":1', "}"]);
  expect(text).toBe('{"a":1}');
  expect(port.models.requests[0]?.json).toBe(true);
  await createCore(port).models.ask("idea.lesson", prompt, user).result;
  expect("json" in (port.models.requests[1] ?? {})).toBe(false);
});

it("stop ends the reply, even before it has started", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  port.models.script = () => ["a", "b", "c", "d"];
  const early = createCore(port).models.ask("idea.lesson", prompt, user);
  early.stop();
  expect(((await early.result.catch((e: unknown) => e)) as ModelError).code).toBe("STOPPED");
  expect(port.models.requests).toEqual([]);

  const seen: string[] = [];
  const later = createCore(port).models.ask("idea.lesson", prompt, user, { onText: (p) => { seen.push(p); later.stop(); } });
  expect(((await later.result.catch((e: unknown) => e)) as ModelError).code).toBe("STOPPED");
  expect(seen).toEqual(["a"]);
});

it("askTier asks a tier's model with the system prompt as given, for the diagnostics page", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  await createCore(port).models.askTier("fast", "raw", user).result;
  expect(port.models.requests[0]).toMatchObject({ model: sonnet, system: "raw", task: "diagnostics" });
});

it("every failure is a ModelError with its code, whatever prefix a transport put on it", () => {
  expect(toModelError(new Error("SIGNED_OUT: Codex is not signed in.")).code).toBe("SIGNED_OUT");
  const crossed = toModelError(new Error("Error invoking remote method 'models:complete': Error: TIMEOUT: Claude Code took too long."));
  expect(crossed.code).toBe("TIMEOUT");
  expect(crossed.message).toBe("Claude Code took too long.");
  expect(toModelError(new Error("boom")).code).toBe("FAILED");
  expect(toModelError("ODD: thing").code).toBe("FAILED");
});

describe("the providers in use", () => {
  it("are those a tier or a task's own model points at, in the providers' order, each once", () => {
    const claude = { provider: "claude", model: "sonnet" } as const;
    expect(providersInUse({ fast: null, standard: claude, deep: claude }, {})).toEqual(["claude"]);
    expect(providersInUse({ fast: { provider: "codex", model: "gpt" }, standard: claude, deep: null }, { "idea.lesson": { model: { provider: "antigravity", model: "g" } }, "idea.bank": { model: "deep" } })).toEqual(["antigravity", "claude", "codex"]);
    expect(providersInUse({ fast: null, standard: null, deep: null }, {})).toEqual([]);
  });
});

describe("model call admission", () => {
  it("reserves a foreground slot, caps providers, and applies changes live", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    await choose(port, "fast", "gpt", "codex");
    const running: { provider: string; resolve: (text: string) => void; reject: (error: Error) => void }[] = [];
    port.models.complete = (request) => {
      let resolve!: (text: string) => void;
      let reject!: (error: Error) => void;
      const promise = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
      running.push({ provider: request.model.provider, resolve, reject });
      return { result: promise, stop: () => reject(new Error("STOPPED: Stopped.")) };
    };
    const models = createModels(port.models, TASKS);
    const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    const background = { work: { rank: () => 2 } };
    const a = models.ask("idea.lesson", prompt, user, background);
    const b = models.ask("idea.lesson", prompt, user, background);
    const c = models.ask("idea.lesson", prompt, user, background);
    const d = models.ask("bridge.suggest", prompt, user, background);
    await tick();
    expect(running).toHaveLength(3);
    const foreground = models.ask("bridge.suggest", prompt, user);
    await tick();
    expect(running).toHaveLength(4);
    await models.setWorkSettings({ callsAtOnce: 6, background: true });
    await tick();
    expect(running).toHaveLength(5);
    const extra = models.ask("idea.lesson", prompt, user, background);
    await tick();
    expect(running).toHaveLength(5);
    running[0]!.resolve("ok");
    await tick();
    expect(running).toHaveLength(6);
    for (const call of running) call.resolve("ok");
    await Promise.all([a.result, b.result, c.result, d.result, foreground.result, extra.result]);
  });

  it("preempts a background call when the foreground needs the same saturated provider", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    const calls: { resolve: (text: string) => void; stopped: boolean }[] = [];
    port.models.complete = () => {
      let resolve!: (text: string) => void;
      let reject!: (error: Error) => void;
      const promise = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
      const call = { resolve, stopped: false };
      calls.push(call);
      return { result: promise, stop: () => { call.stopped = true; reject(new Error("STOPPED: Stopped.")); } };
    };
    const models = createModels(port.models, TASKS);
    const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    const work = { work: { rank: () => 2 } };
    const background = [models.ask("idea.lesson", prompt, user, work), models.ask("idea.lesson", prompt, user, work), models.ask("idea.lesson", prompt, user, work)];
    await tick();
    const foreground = models.ask("idea.lesson", prompt, user);
    await tick();
    expect(calls.filter((call) => call.stopped)).toHaveLength(1);
    expect(calls).toHaveLength(4);
    calls[3]!.resolve("foreground");
    expect(await foreground.result).toBe("foreground");
    await tick();
    expect(calls).toHaveLength(5);
    for (const call of calls) call.resolve("ok");
    await Promise.all(background.map((call) => call.result));
  });

  it("pauses automatic calls without failing and promotes a prepared call without stopping it", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    const calls: { resolve: (text: string) => void; stopped: boolean }[] = [];
    port.models.complete = () => {
      let resolve!: (text: string) => void;
      let reject!: (error: Error) => void;
      const promise = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
      const call = { resolve, stopped: false };
      calls.push(call);
      return { result: promise, stop: () => { call.stopped = true; reject(new Error("STOPPED: Stopped.")); } };
    };
    const models = createModels(port.models, TASKS);
    const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    let rank = 2;
    const promoted = models.ask("idea.lesson", prompt, user, { work: { rank: () => rank } });
    const automatic = models.ask("idea.bank", prompt, user, { work: { rank: () => 2 } });
    await tick();
    rank = 0;
    models.refreshWork();
    await models.setWorkSettings({ callsAtOnce: 4, background: false });
    await tick();
    expect(calls[0]!.stopped).toBe(false);
    expect(calls[1]!.stopped).toBe(true);
    expect(models.activity.view().running).toHaveLength(1);
    expect(models.activity.view().queued).toBe(0);
    calls[0]!.resolve("foreground");
    expect(await promoted.result).toBe("foreground");
    await models.setWorkSettings({ callsAtOnce: 4, background: true });
    await tick();
    expect(calls).toHaveLength(3);
    calls[2]!.resolve("background");
    expect(await automatic.result).toBe("background");
  });
});
