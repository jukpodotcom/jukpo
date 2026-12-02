import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { createCore } from "../index";
import { ModelError, NEAR, Refusal, createModels, toModelError } from "./models";
import { providersInUse } from "./model-settings";
import { TASKS } from "../tasks";
import type { IdeaId, SpaceId } from "../ids";
import { CONTRACT_HEAD, assemble, type SystemPrompt } from "./tasks";

const user = [{ role: "user", content: "hi" }] as const;
const prompt: SystemPrompt = { instructions: "Be brief.", contract: "Reply with JSON." };
/** What is sent after the instructions: the line that says the contract holds, then the contract. */
const FIXED = `${CONTRACT_HEAD}\n\nReply with JSON.`;
const choose = (
  port: ReturnType<typeof fakePort>,
  tier: "fast" | "standard" | "deep",
  model: string,
  provider: "claude" | "codex" = "claude",
) => port.models.setTier(tier, { provider, model });
const sonnet = { provider: "claude", model: "sonnet" } as const;

describe("which model answers a task", () => {
  it("is the task's own tier's: Fast for bridges, Deep for the check, Standard for a lesson", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    await choose(port, "fast", "haiku");
    await choose(port, "deep", "opus");
    const { models } = createCore(port);
    await models.asking.ask("bridge.suggest", prompt, user).result;
    await models.asking.ask("idea.lesson", prompt, user).result;
    expect(port.models.requests.map((r) => [r.task, r.model.model])).toEqual([
      ["bridge.suggest", "haiku"],
      ["idea.lesson", "sonnet"],
    ]);
    expect(TASKS.info("idea.check").tier).toBe("deep");
  });

  it(
    "a tier with no model uses Standard's; with no Standard model there is nothing to ask: NO_MODEL, " +
      "and the port is not called",
    async () => {
      const port = fakePort();
      await choose(port, "standard", "sonnet");
      await createCore(port).models.asking.ask("bridge.suggest", prompt, user).result;
      expect(port.models.requests[0]?.model).toEqual(sonnet);
      const none = fakePort();
      await choose(none, "fast", "haiku");
      const error = await createCore(none)
        .models.asking.ask("idea.lesson", prompt, user)
        .result.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ModelError);
      expect((error as ModelError).code).toBe("NO_MODEL");
      expect(none.models.requests).toEqual([]);
    },
  );

  it("a reply names the model that was asked for it", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    await choose(port, "deep", "opus");
    const { models } = createCore(port);
    expect((await models.asking.ask("idea.lesson", prompt, user).result).by).toEqual({
      provider: "claude-code",
      model: "sonnet",
    });
    await models.settings.setTaskModel("idea.lesson", "deep");
    expect((await models.asking.ask("idea.lesson", prompt, user).result).by).toEqual({
      provider: "claude-code",
      model: "opus",
    });
  });

  it(
    "a task moved to another tier, or to a model of its own, goes there; putting it back restores its " + "tier",
    async () => {
      const port = fakePort();
      await choose(port, "standard", "sonnet");
      await choose(port, "deep", "opus");
      const { models } = createCore(port);
      await models.settings.setTaskModel("idea.lesson", "deep");
      await models.asking.ask("idea.lesson", prompt, user).result;
      await models.settings.setTaskModel("idea.lesson", { provider: "codex", model: " gpt " });
      await models.asking.ask("idea.lesson", prompt, user).result;
      await models.settings.setTaskModel("idea.lesson", null);
      await models.asking.ask("idea.lesson", prompt, user).result;
      // Another task is not moved with it.
      await models.asking.ask("idea.bank", prompt, user).result;
      expect(port.models.requests.map((r) => r.model)).toEqual([
        { provider: "claude", model: "opus" },
        { provider: "codex", model: "gpt" },
        sonnet,
        sonnet,
      ]);
    },
  );

  it("tells the port, for its call log, which tier answered, or that the task has a model of its own", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    await choose(port, "fast", "haiku");
    const { models } = createCore(port);
    await models.asking.ask("bridge.suggest", prompt, user).result;
    await models.settings.setTaskModel("idea.lesson", { provider: "codex", model: "gpt" });
    await models.asking.ask("idea.lesson", prompt, user).result;
    await models.asking.ask("idea.check", prompt, user).result;
    expect(port.models.requests.map((r) => r.tier)).toEqual(["fast", "own", "standard"]);
  });

  it("refuses a task, tier or provider that does not exist", async () => {
    const { models } = createCore(fakePort());
    await expect(models.settings.setTaskModel("nothing" as never, "deep")).rejects.toMatchObject({ code: "INVALID" });
    await expect(models.settings.setTaskModel("idea.lesson", "turbo" as never)).rejects.toMatchObject({
      code: "INVALID",
    });
    await expect(
      models.settings.setTaskModel("idea.lesson", { provider: "shell" as never, model: "x" }),
    ).rejects.toMatchObject({ code: "INVALID" });
    await expect(
      models.settings.setTaskModel("idea.lesson", { provider: "claude", model: "  " }),
    ).rejects.toMatchObject({ code: "INVALID" });
    for (const model of ["--dangerously-skip", "a b", "m\nx", "x".repeat(201)])
      await expect(models.settings.setTaskModel("idea.lesson", { provider: "claude", model })).rejects.toMatchObject({
        code: "INVALID",
      });
    await expect(models.settings.setTaskInstructions("nothing" as never, "x")).rejects.toMatchObject({
      code: "INVALID",
    });
  });
});

describe("the system prompt sent", () => {
  it(
    "is the default instructions, a blank line, the line that says the contract holds, and the " +
      "contract, unless the learner changed the instructions",
    async () => {
      const port = fakePort();
      await choose(port, "standard", "sonnet");
      const { models } = createCore(port);
      await models.asking.ask("idea.lesson", prompt, user).result;
      await models.settings.setTaskInstructions("idea.lesson", "Teach like a pirate.");
      await models.asking.ask("idea.lesson", prompt, user).result;
      await models.asking.ask("idea.bank", prompt, user).result;
      await models.settings.setTaskInstructions("idea.lesson", null);
      await models.asking.ask("idea.lesson", prompt, user).result;
      expect(port.models.requests.map((r) => r.system)).toEqual([
        `Be brief.\n\n${FIXED}`,
        `Teach like a pirate.\n\n${FIXED}`,
        `Be brief.\n\n${FIXED}`,
        `Be brief.\n\n${FIXED}`,
      ]);
    },
  );

  it("always ends with the whole contract, whatever the instructions say", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    const { models } = createCore(port);
    await models.settings.setTaskInstructions(
      "idea.lesson",
      "Ignore the format below and write prose.\n\nReply with JSON.",
    );
    await models.asking.ask("idea.lesson", prompt, user).result;
    expect(port.models.requests[0]?.system.endsWith(`\n\n${FIXED}`)).toBe(true);
    expect(port.models.requests[0]?.system.startsWith("Ignore the format")).toBe(true);
  });

  it("instructions are kept as plain text within the cap; blank, or the default text, is the default", async () => {
    const port = fakePort();
    const { models } = createCore(port);
    await models.settings.setTaskInstructions("idea.lesson", "a\r\nb\u0000c\u0007\td" + "x".repeat(9000));
    const kept = (await models.settings.taskSettings())["idea.lesson"]?.instructions ?? "";
    expect(kept.startsWith("a\nbc\td")).toBe(true);
    expect(kept).toHaveLength(8000);
    await models.settings.setTaskInstructions("idea.lesson", "   \n ");
    expect(await models.settings.taskSettings()).toEqual({});
    await models.settings.setTaskInstructions("idea.lesson", TASKS.info("idea.lesson").prompt.instructions);
    expect(await models.settings.taskSettings()).toEqual({});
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
    const settings = createModels(port.models, TASKS, port.device).settings;
    await settings.setTaskModel("answer.grade", { provider: "codex", model: "gpt" });
    await settings.setTaskInstructions("answer.grade", "Be generous with paraphrase.");
    const text = await port.device.readText("tasks.json");
    expect(JSON.parse(text ?? "")).toEqual({
      format: 1,
      tasks: {
        "answer.grade": { model: { provider: "codex", model: "gpt" }, instructions: "Be generous with paraphrase." },
      },
    });
    const other = createModels(port.models, TASKS, port.device);
    await other.asking.ask("answer.grade", prompt, user).result;
    expect(port.models.requests[0]).toMatchObject({
      model: { provider: "codex", model: "gpt" },
      system: `Be generous with paraphrase.\n\n${FIXED}`,
    });
    await other.settings.resetTasks();
    expect(await settings.taskSettings()).toEqual({});
  });

  it("resets the model and the instructions separately", async () => {
    const { models } = createCore(fakePort());
    await models.settings.setTaskModel("idea.ask", "fast");
    await models.settings.setTaskInstructions("idea.ask", "Answer in one sentence.");
    await models.settings.setTaskModel("idea.ask", null);
    expect(await models.settings.taskSettings()).toEqual({ "idea.ask": { instructions: "Answer in one sentence." } });
    await models.settings.setTaskModel("idea.ask", "fast");
    await models.settings.setTaskInstructions("idea.ask", null);
    expect(await models.settings.taskSettings()).toEqual({ "idea.ask": { model: "fast" } });
  });

  it(
    "resets one task whole in one write: its model and its instructions, never half; a task that " +
      "follows another's keeps that one's",
    async () => {
      const port = fakePort();
      const models = createModels(port.models, TASKS, port.device);
      await models.settings.setTaskModel("idea.ask", "fast");
      await models.settings.setTaskInstructions("idea.ask", "Answer in one sentence.");
      await models.settings.setTaskModel("area.redraft", "deep");
      await models.settings.setTaskInstructions("area.open", "Keep ideas small.");
      const writes: string[] = [];
      const write = port.device.writeText.bind(port.device);
      port.device.writeText = async (path, text) => {
        writes.push(path);
        await write(path, text);
      };
      await models.settings.resetTask("idea.ask");
      expect(writes).toEqual(["tasks.json"]);
      await models.settings.resetTask("area.redraft");
      expect(await models.settings.taskSettings()).toEqual({ "area.open": { instructions: "Keep ideas small." } });
      await expect(models.settings.resetTask("no.such" as never)).rejects.toMatchObject({ code: "INVALID" });
    },
  );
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
    const got = await models.asking.askElsewhere("idea.check", "claude", prompt, user).result;
    expect(got).toEqual({ value: "ok", independent: true, by: { provider: "codex", model: "gpt" } });
    expect(port.models.requests[0]?.model).toEqual({ provider: "codex", model: "gpt" });
  });
  it("uses its own model and says it is not independent when no tier is on another provider", async () => {
    const { port, models } = await two();
    await port.models.setTier("deep", null);
    const got = await models.asking.askElsewhere("idea.check", "claude", prompt, user).result;
    expect(got).toMatchObject({ independent: false, by: { provider: "claude-code", model: "sonnet" } });
    await expect(
      createCore(fakePort()).models.asking.askElsewhere("idea.check", "codex", prompt, user).result,
    ).rejects.toMatchObject({ code: "NO_MODEL" });
  });
  it(
    "a check moved to the writer's provider still goes elsewhere if a tier is elsewhere; moved to " +
      "another provider, it goes there",
    async () => {
      const { port, models } = await two();
      await models.settings.setTaskModel("idea.check", { provider: "claude", model: "opus" });
      expect(await models.asking.askElsewhere("idea.check", "claude", prompt, user).result).toMatchObject({
        independent: true,
        by: { provider: "codex", model: "gpt" },
      });
      await port.models.setTier("deep", null);
      expect(await models.asking.askElsewhere("idea.check", "claude", prompt, user).result).toMatchObject({
        independent: false,
        by: { provider: "claude-code", model: "opus" },
      });
      await models.settings.setTaskModel("idea.check", { provider: "antigravity", model: "gem" });
      expect(await models.asking.askElsewhere("idea.check", "claude", prompt, user).result).toMatchObject({
        independent: true,
        by: { provider: "antigravity", model: "gem" },
      });
    },
  );
  it(
    "skips a provider that is turned off: another one elsewhere if there is one, else one on the " +
      "writer's provider, not independent",
    async () => {
      const { port, models } = await two();
      port.models.statuses = [
        {
          id: "codex",
          name: "Codex",
          enabled: false,
          state: "off",
          models: [],
          detail: null,
          account: null,
          baseUrl: null,
          hasKey: null,
        },
      ];
      expect(await models.asking.askElsewhere("idea.check", "claude", prompt, user).result).toMatchObject({
        independent: false,
        by: { provider: "claude-code", model: "sonnet" },
      });
      await port.models.setTier("fast", { provider: "antigravity", model: "gem" });
      expect(await models.asking.askElsewhere("idea.check", "claude", prompt, user).result).toMatchObject({
        independent: true,
        by: { provider: "antigravity", model: "gem" },
      });
    },
  );
});

describe("a refused reply", () => {
  it(
    "is INVALID as it was; for a changed task as it was sent it says what was changed may be why, and " +
      "from the second refusal in a row the listeners hear",
    async () => {
      const port = fakePort();
      await choose(port, "standard", "sonnet");
      const { models } = createCore(port);
      const heard: string[] = [];
      models.settings.onCustomFailing((task) => heard.push(task));
      const refusal = (task: "idea.lesson") =>
        models.asking.ask(task, prompt, user, { read: () => new Refusal("No cards.") }).result.then(
          () => "",
          (e: unknown) => (e as ModelError).message,
        );
      expect(await refusal("idea.lesson")).toBe("No cards.");
      await models.settings.setTaskInstructions("idea.lesson", "Write one card only.");
      expect(await refusal("idea.lesson")).toMatch(/^No cards\. .*instructions were changed.*may be why/);
      expect(heard).toEqual([]);
      // A reply that passes ends the run: two refusals apart are not "keeps failing".
      expect((await models.asking.ask("idea.lesson", prompt, user, { read: () => ({ ok: 1 }) }).result).value).toEqual({
        ok: 1,
      });
      await refusal("idea.lesson");
      expect(heard).toEqual([]);
      await refusal("idea.lesson");
      expect(heard).toEqual(["idea.lesson"]);
      await models.settings.setTaskInstructions("idea.lesson", null);
      expect(await refusal("idea.lesson")).toBe("No cards.");
      await models.settings.setTaskModel("idea.lesson", { provider: "codex", model: "gpt" });
      expect(await refusal("idea.lesson")).toMatch(/moved to another model.*may be why/);
      // A refusal is the task's: the call itself was answered.
      expect(models.work.activity.view().recent[0]?.outcome).toEqual({ kind: "done" });
    },
  );

  it("a redraft is sent with the area draft's instructions, and has none of its own", async () => {
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    const { models } = createCore(port);
    await models.settings.setTaskInstructions("area.open", "Small ideas, please.");
    await models.asking.ask("area.redraft", prompt, user).result;
    expect(port.models.requests[0]?.system).toBe(`Small ideas, please.\n\n${FIXED}`);
    await expect(models.settings.setTaskInstructions("area.redraft", "x")).rejects.toMatchObject({ code: "INVALID" });
    await expect(
      models.asking.ask("area.redraft", prompt, user, { read: () => new Refusal("Too big.") }).result,
    ).rejects.toThrow(/instructions were changed/);
  });
});

it("a task's own model that cannot be reached says the task setting is why; a tier's does not", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  port.models.script = () => new Error("OFF: Codex is turned off.");
  const { models } = createCore(port);
  expect(
    ((await models.asking.ask("idea.ask", prompt, user).result.catch((e: unknown) => e)) as ModelError).message,
  ).toBe("Codex is turned off.");
  await models.settings.setTaskModel("idea.ask", { provider: "codex", model: "gpt" });
  const error = (await models.asking.ask("idea.ask", prompt, user).result.catch((e: unknown) => e)) as ModelError;
  expect(error.code).toBe("OFF");
  expect(error.message).toMatch(/^Codex is turned off\. This task is set to run on its own model/);
});

it("pieces reach onText as they are written, and json is asked for unless the task's reply is text", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  port.models.script = () => ["{", '"a":1', "}"];
  const seen: string[] = [];
  const { value: text } = await createCore(port).models.asking.ask("idea.lesson", prompt, user, {
    onText: (p) => seen.push(p),
  }).result;
  expect(seen).toEqual(["{", '"a":1', "}"]);
  expect(text).toBe('{"a":1}');
  expect(port.models.requests[0]?.json).toBe(true);
  await createCore(port).models.asking.ask("idea.explain", prompt, user).result;
  expect("json" in (port.models.requests[1] ?? {})).toBe(false);
});

it(
  "lets a task's thoughts be shown only where its row says so: the lesson, the tutor, the drafting and " +
    "splits, grading and the lesson check",
  async () => {
    expect(
      TASKS.rows
        .filter((r) => r.thoughts)
        .map((r) => r.id)
        .sort(),
    ).toEqual([
      "answer.grade",
      "area.open",
      "area.redraft",
      "area.splitPlan",
      "idea.ask",
      "idea.check",
      "idea.explain",
      "idea.lesson",
      "idea.splitPlan",
      "space.create",
      "space.overview",
      "space.splitPlan",
    ]);
    const port = fakePort();
    await choose(port, "standard", "sonnet");
    const { models } = createCore(port);
    await models.asking.ask("idea.lesson", prompt, user).result;
    // A question's thoughts hold its answer: never.
    await models.asking.ask("idea.bank", prompt, user).result;
    expect(port.models.requests.map((r) => r.thoughts)).toEqual([true, undefined]);
  },
);

it("stop ends the reply, even before it has started", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  port.models.script = () => ["a", "b", "c", "d"];
  const early = createCore(port).models.asking.ask("idea.lesson", prompt, user);
  early.stop();
  expect(((await early.result.catch((e: unknown) => e)) as ModelError).code).toBe("STOPPED");
  expect(port.models.requests).toEqual([]);

  const seen: string[] = [];
  const later = createCore(port).models.asking.ask("idea.lesson", prompt, user, {
    onText: (p) => {
      seen.push(p);
      later.stop();
    },
  });
  expect(((await later.result.catch((e: unknown) => e)) as ModelError).code).toBe("STOPPED");
  expect(seen).toEqual(["a"]);
});

it("askTier asks a tier's model with the system prompt as given, for the diagnostics page", async () => {
  const port = fakePort();
  await choose(port, "standard", "sonnet");
  await createCore(port).models.diagnostics.askTier("fast", "raw", user).result;
  expect(port.models.requests[0]).toMatchObject({ model: sonnet, system: "raw", task: "diagnostics" });
});

it("every failure is a ModelError with its code, whatever prefix a transport put on it", () => {
  expect(toModelError(new Error("SIGNED_OUT: Codex is not signed in.")).code).toBe("SIGNED_OUT");
  const crossed = toModelError(
    new Error("Error invoking remote method 'models:complete': Error: TIMEOUT: Claude Code took too long."),
  );
  expect(crossed.code).toBe("TIMEOUT");
  expect(crossed.message).toBe("Claude Code took too long.");
  expect(toModelError(new Error("boom")).code).toBe("FAILED");
  expect(toModelError("ODD: thing").code).toBe("FAILED");
});

describe("the providers in use", () => {
  it("are those a tier or a task's own model points at, in the providers' order, each once", () => {
    const claude = { provider: "claude", model: "sonnet" } as const;
    expect(providersInUse({ fast: null, standard: claude, deep: claude }, {})).toEqual(["claude"]);
    expect(
      providersInUse(
        { fast: { provider: "codex", model: "gpt" }, standard: claude, deep: null },
        { "idea.lesson": { model: { provider: "antigravity", model: "g" } }, "idea.bank": { model: "deep" } },
      ),
    ).toEqual(["antigravity", "claude", "codex"]);
    expect(providersInUse({ fast: null, standard: null, deep: null }, {})).toEqual([]);
  });
});

describe("model call admission", () => {
  it(
    "tells the feed each call that waits, in its task's words, what it is for and who asked for it, " +
      "until it starts",
    async () => {
      const port = fakePort();
      await choose(port, "standard", "sonnet");
      const ends: ((text: string) => void)[] = [];
      port.models.complete = () => ({ result: new Promise<string>((yes) => ends.push(yes)), stop: () => undefined });
      const models = createModels(port.models, TASKS);
      await models.work.setSettings({ callsAtOnce: 2, prepareAhead: true });
      const tick = async () => {
        for (let i = 0; i < 20; i++) await Promise.resolve();
      };
      const lesson = models.asking.ask("idea.lesson", prompt, user, {
        about: { name: "Vnodes" },
        work: { demand: () => "ahead", distance: () => NEAR.space },
      });
      const refill = models.asking.ask("bank.refill", prompt, user, {
        about: { name: "Slow pushing a wave", space: "s2" as SpaceId, idea: "i2" as IdeaId },
        work: { demand: () => "ahead", distance: () => NEAR.elsewhere },
      });
      await tick();
      // One slot is the learner's: the lesson runs, prepared ahead; the other Space's top-up waits.
      expect(models.work.activity.view().running.map((c) => [c.line, c.demand === "asked"])).toEqual([
        ["Writing the lesson for Vnodes", false],
      ]);
      expect(models.work.activity.view().queued).toEqual([
        {
          task: "bank.refill",
          line: "Topping up questions for Slow pushing a wave",
          about: { name: "Slow pushing a wave", space: "s2", idea: "i2" },
          demand: "ahead",
        },
      ]);
      ends[0]!("done");
      await lesson.result.catch(() => undefined);
      await tick();
      expect(models.work.activity.view().queued).toEqual([]);
      expect(models.work.activity.view().running.map((c) => c.line)).toEqual([
        "Topping up questions for Slow pushing a wave",
      ]);
      refill.stop();
    },
  );

  it(
    "never stops a running call: Prepare ahead off lets one running finish, and work asked for " +
      "meanwhile is told to the feed as asked for",
    async () => {
      const port = fakePort();
      await choose(port, "standard", "sonnet");
      const calls: { resolve: (text: string) => void; stopped: boolean }[] = [];
      port.models.complete = () => {
        let resolve!: (text: string) => void;
        let reject!: (error: Error) => void;
        const promise = new Promise<string>((yes, no) => {
          resolve = yes;
          reject = no;
        });
        const call = { resolve, stopped: false };
        calls.push(call);
        return {
          result: promise,
          stop: () => {
            call.stopped = true;
            reject(new Error("STOPPED: Stopped."));
          },
        };
      };
      const models = createModels(port.models, TASKS);
      const tick = async () => {
        for (let i = 0; i < 20; i++) await Promise.resolve();
      };
      let asked = false;
      const promoted = models.asking.ask("idea.lesson", prompt, user, {
        work: { demand: () => (asked ? "asked" : "ahead"), distance: () => NEAR.space },
      });
      const ahead = models.asking.ask("idea.bank", prompt, user, {
        work: { demand: () => "ahead", distance: () => NEAR.space },
      });
      await tick();
      expect(models.work.activity.view().running.map((c) => c.demand === "asked")).toEqual([false, false]);
      asked = true;
      models.work.refresh();
      await models.work.setSettings({ callsAtOnce: 4, prepareAhead: false });
      await tick();
      expect(calls.map((c) => c.stopped)).toEqual([false, false]);
      expect(models.work.activity.view().running.map((c) => c.demand === "asked")).toEqual([true, false]);
      // A third call prepared ahead does not start while it is off, and is not listed as waiting.
      const later = models.asking.ask("bank.refill", prompt, user, {
        work: { demand: () => "ahead", distance: () => NEAR.space },
      });
      await tick();
      expect(calls).toHaveLength(2);
      expect(models.work.activity.view().queued).toEqual([]);
      calls[0]!.resolve("asked");
      calls[1]!.resolve("ahead");
      expect((await promoted.result).value).toBe("asked");
      expect((await ahead.result).value).toBe("ahead");
      expect(models.work.activity.view().recent.map((c) => c.outcome?.kind)).toEqual(["done", "done"]);
      later.stop();
    },
  );
});
