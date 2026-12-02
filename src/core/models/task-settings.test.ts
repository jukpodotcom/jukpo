import { describe, expect, it } from "vitest";
import { TASKS } from "../tasks";
import {
  MAX_INSTRUCTIONS,
  cleanInstructions,
  parseTaskSettings,
  serializeTaskSettings,
  withTask,
} from "./task-settings";

describe("tasks.json, read", () => {
  it("is nothing for a missing file, one that does not parse, or one of another shape", () => {
    for (const text of [null, "", "{", "[]", "3", '{"tasks": []}', '{"tasks": "x"}'])
      expect(parseTaskSettings(TASKS, text)).toEqual({});
  });

  it("keeps what is right and drops, entry by entry, what is not", () => {
    const text = JSON.stringify({
      format: 1,
      tasks: {
        "idea.lesson": { model: "deep", instructions: "Teach with stories." },
        "answer.grade": { model: { provider: "codex", model: " gpt " } },
        "idea.ask": { model: "turbo", instructions: "Answer briefly." },
        "bridge.suggest": { model: { provider: "shell", model: "x" } },
        "idea.check": { model: { provider: "claude", model: "" }, instructions: "   " },
        "space.create": { model: { provider: "claude", model: "m".repeat(201) } },
        "no.such": { model: "fast" },
        "idea.bank": "deep",
        "idea.explain": { instructions: 42 },
      },
    });
    expect(parseTaskSettings(TASKS, text)).toEqual({
      "idea.lesson": { model: "deep", instructions: "Teach with stories." },
      "answer.grade": { model: { provider: "codex", model: "gpt" } },
      "idea.ask": { instructions: "Answer briefly." },
    });
  });

  it("drops instructions that are over the cap or not plain text, rather than repairing them", () => {
    const at = (instructions: string) =>
      parseTaskSettings(TASKS, JSON.stringify({ tasks: { "idea.lesson": { instructions } } }));
    expect(at("x".repeat(MAX_INSTRUCTIONS))).toEqual({ "idea.lesson": { instructions: "x".repeat(MAX_INSTRUCTIONS) } });
    expect(at("x".repeat(MAX_INSTRUCTIONS + 1))).toEqual({});
    expect(at("a\u0000b")).toEqual({});
    expect(at("a\r\nb")).toEqual({});
    expect(at("line one\n\tline two")).toEqual({ "idea.lesson": { instructions: "line one\n\tline two" } });
  });

  it("reads back what it writes", () => {
    const settings = withTask(
      withTask({}, "idea.lesson", { model: { provider: "claude", model: "opus" } }),
      "idea.lesson",
      { instructions: "Be warm." },
    );
    expect(parseTaskSettings(TASKS, serializeTaskSettings(settings))).toEqual(settings);
  });
});

describe("a change", () => {
  it("changes only what it names, and a task with nothing left is dropped", () => {
    const one = withTask({}, "idea.ask", { model: "fast", instructions: "Short." });
    expect(withTask(one, "idea.ask", { model: null })).toEqual({ "idea.ask": { instructions: "Short." } });
    expect(withTask(withTask(one, "idea.ask", { model: null }), "idea.ask", { instructions: null })).toEqual({});
    expect(withTask(one, "idea.explain", { model: "deep" })).toEqual({ ...one, "idea.explain": { model: "deep" } });
  });

  it("cleans instructions: line breaks made plain, control characters out, the cap kept, blank is none", () => {
    expect(cleanInstructions("a\r\nb\rc\u0007")).toBe("a\nb\nc");
    expect(cleanInstructions("x".repeat(MAX_INSTRUCTIONS + 50))).toHaveLength(MAX_INSTRUCTIONS);
    expect(cleanInstructions(" \n\t ")).toBeNull();
  });
});

describe("what is read is only what changes something", () => {
  it(
    "drops a model id that is not one (an option, a space, a line break), instructions that are the " +
      "default, and a redraft's own",
    async () => {
      const text = JSON.stringify({
        tasks: {
          "idea.lesson": {
            model: { provider: "claude", model: "--dangerously-skip-permissions" },
            instructions: TASKS.info("idea.lesson").prompt.instructions,
          },
          "idea.ask": { model: { provider: "claude", model: "a b" } },
          "idea.explain": { model: { provider: "openai", model: "meta-llama/Llama-3-8B:q4@x" } },
          "area.redraft": { instructions: "Mine." },
        },
      });
      expect(parseTaskSettings(TASKS, text)).toEqual({
        "idea.explain": { model: { provider: "openai", model: "meta-llama/Llama-3-8B:q4@x" } },
      });
    },
  );
});
