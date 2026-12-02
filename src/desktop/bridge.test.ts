import { describe, expect, it } from "vitest";
import { CHANNELS, checkArgs } from "./bridge";

it("accepts exactly the declared arguments", () => {
  expect(() => checkArgs("record:readText", ["a"])).not.toThrow();
  expect(() => checkArgs("device:writeText", ["a", "b"])).not.toThrow();
  expect(() => checkArgs("port:machine", [])).not.toThrow();
});

it("rejects wrong counts and types, and channels that are not in the table", () => {
  expect(() => checkArgs("record:readText", [])).toThrow(TypeError);
  expect(() => checkArgs("record:readText", ["a", "b"])).toThrow(TypeError);
  expect(() => checkArgs("record:readText", [1])).toThrow(/must be a string/);
  expect(() => checkArgs("device:writeText", ["a", { x: 1 }])).toThrow(/must be a string/);
  expect(() => checkArgs("record:list", [null])).toThrow(TypeError);
  expect(() => checkArgs("port:machine", ["x"])).toThrow(TypeError);
  expect(() => checkArgs("record:remove", ["a"])).toThrow(/not a method/);
  expect(() => checkArgs("device:exists", ["a"])).toThrow(/not a method/);
});

it("a record path is spelt the one way the erasure rule and every file system read alike", () => {
  for (const ok of ["", "jukpo-record.json", "spaces/s_000000000001/notes/space.md"])
    expect(() => checkArgs("record:readText", [ok])).not.toThrow();
  for (const odd of [
    "erased/a\\..\\../../erased/s_000000000002.json",
    "spaces/x/../s_000000000001/log/a.jsonl",
    "./erased/x.json",
    "spaces//x",
    "spaces/",
    "/etc",
    "a\\b",
  ]) {
    for (const [channel, args] of [
      ["record:readText", [odd]],
      ["record:list", [odd]],
      ["record:stat", [odd]],
      ["record:appendText", [odd, "x"]],
      ["record:writeText", [odd, "x", "absent"]],
    ] as const) {
      expect(() => checkArgs(channel, args), `${channel} ${odd}`).toThrow(/a path into the record/);
    }
  }
  // The device folder is this device's own: its paths are the adapter's to resolve.
  expect(() => checkArgs("device:readText", ["a/../b"])).not.toThrow();
});

it('the record\'s write carries an expectation that is "absent" or a file version, nothing else', () => {
  const stat = { kind: "file", size: 3, modified: 1700000000000, hash: "0123456789abcdef0123456789abcdef" };
  expect(() => checkArgs("record:writeText", ["a", "b", "absent"])).not.toThrow();
  expect(() => checkArgs("record:writeText", ["a", "b", stat])).not.toThrow();
  expect(() => checkArgs("record:writeText", ["a", "b"])).toThrow(TypeError);
  expect(() => checkArgs("record:writeText", ["a", "b", "present"])).toThrow(/absent/);
  expect(() => checkArgs("record:writeText", ["a", "b", { ...stat, size: -1 }])).toThrow(/absent/);
  expect(() => checkArgs("record:writeText", ["a", "b", { ...stat, kind: "link" }])).toThrow(/absent/);
  expect(() => checkArgs("record:writeText", ["a", "b", null])).toThrow(/absent/);
  expect(() => checkArgs("record:writeText", ["a", "b", { ...stat, hash: "xyz" }])).toThrow(/absent/);
  expect(() => checkArgs("record:writeText", ["a", "b", { kind: "file", size: 3, modified: 1 }])).toThrow(/absent/);
  expect(() => checkArgs("device:writeText", ["a", "b", "absent"])).toThrow(TypeError);
});

it(
  "the record has no remove and no exists (only the erasure of a Space, by " +
    "id); the device has remove; one channel each",
  () => {
    expect(Object.keys(CHANNELS).sort()).toEqual([
      "device:appendText",
      "device:list",
      "device:readText",
      "device:remove",
      "device:stat",
      "device:writeText",
      "menu:askable",
      "models:complete",
      "models:providers",
      "models:setProvider",
      "models:setShowThinking",
      "models:setTier",
      "models:showThinking",
      "models:signIn",
      "models:stop",
      "models:tiers",
      "models:usage",
      "port:machine",
      "record:appendText",
      "record:eraseSpace",
      "record:list",
      "record:readText",
      "record:stat",
      "record:writeText",
      "shell:about",
      "shell:cancelRecordFolder",
      "shell:chooseRecordFolder",
      "shell:copyInstallCommand",
      "shell:exportNotes",
      "shell:openGuide",
      "shell:openRecordFolder",
      "shell:storage",
      "updates:check",
      "updates:restart",
      "updates:status",
      "window:close",
      "window:frame",
      "window:isMaximized",
      "window:minimize",
      "window:toggleMaximize",
    ]);
  },
);

describe("the models port's arguments", () => {
  const completion = {
    model: { provider: "claude", model: "haiku" },
    system: "S",
    messages: [{ role: "user", content: "hi" }],
    task: "quiz",
  };
  const id = "abcdefgh12345678";

  it("take fixed shapes and nothing a renderer could use to name a command, a path or a URL to open", () => {
    expect(() => checkArgs("models:providers", [])).not.toThrow();
    expect(() => checkArgs("models:providers", [true])).not.toThrow();
    expect(() => checkArgs("models:providers", [undefined])).not.toThrow();
    expect(() => checkArgs("models:providers", ["yes"])).toThrow(/boolean/);
    expect(() => checkArgs("models:providers", [true, true])).toThrow(TypeError);
    expect(() => checkArgs("models:tiers", [])).not.toThrow();
    expect(() => checkArgs("models:signIn", ["claude"])).not.toThrow();
    expect(() => checkArgs("models:signIn", ["/usr/bin/claude"])).toThrow(/provider/);
    // Only a provider with a CLI of its own signs in; an API is given a key instead.
    expect(() => checkArgs("models:signIn", ["openai"])).toThrow(/provider/);
    expect(() => checkArgs("models:signIn", ["claude", "--flag"])).toThrow(TypeError);
  });

  it("setProvider takes an enabled flag, an address and a key, and nothing else", () => {
    expect(() =>
      checkArgs("models:setProvider", ["openai", { enabled: true, baseUrl: "http://localhost:11434/v1", apiKey: "k" }]),
    ).not.toThrow();
    expect(() => checkArgs("models:setProvider", ["claude", {}])).not.toThrow();
    for (const bad of [
      { command: "rm" },
      { enabled: "yes" },
      { baseUrl: 5 },
      { apiKey: "x".repeat(5000) },
      null,
      "x",
      [],
    ])
      expect(() => checkArgs("models:setProvider", ["openai", bad])).toThrow(/must be/);
    expect(() => checkArgs("models:setProvider", ["nope", {}])).toThrow(/provider/);
  });

  it("the thinking setting is a boolean and nothing else", () => {
    expect(() => checkArgs("models:showThinking", [])).not.toThrow();
    expect(() => checkArgs("models:setShowThinking", [false])).not.toThrow();
    expect(() => checkArgs("models:usage", [[]])).not.toThrow();
    expect(() => checkArgs("models:usage", [["claude", "codex"], "codex"])).not.toThrow();
    expect(() => checkArgs("models:usage", [])).toThrow(/arguments/);
    for (const bad of ["claude", ["nope"], ["claude", "claude"], [1], null])
      expect(() => checkArgs("models:usage", [bad])).toThrow(/distinct providers/);
    for (const bad of ["nope", 1, null]) expect(() => checkArgs("models:usage", [[], bad])).toThrow(/provider/);
    for (const bad of ["yes", 1, null, undefined])
      expect(() => checkArgs("models:setShowThinking", [bad])).toThrow(/boolean/);
  });
  it("setTier takes a tier and null or a provider and a model", () => {
    expect(() => checkArgs("models:setTier", ["deep", { provider: "codex", model: "gpt@max" }])).not.toThrow();
    expect(() => checkArgs("models:setTier", ["deep", null])).not.toThrow();
    expect(() => checkArgs("models:setTier", ["loud", null])).toThrow(/tier/);
    for (const bad of [
      { provider: "codex" },
      { provider: "codex", model: "" },
      { provider: "codex", model: "m", args: ["x"] },
      { provider: "bing", model: "m" },
      { provider: "codex", model: "-m" },
      { provider: "codex", model: "gpt x" },
      "codex",
    ])
      expect(() => checkArgs("models:setTier", ["fast", bad])).toThrow(/null or a provider/);
  });

  it("a reply is a request id and a request of a provider's model, a system prompt, messages and a task", () => {
    expect(() => checkArgs("models:complete", [id, completion])).not.toThrow();
    expect(() => checkArgs("models:complete", [id, { ...completion, json: true, thoughts: false }])).not.toThrow();
    // The tier, for the call log: a tier's name or "own".
    for (const tier of ["fast", "standard", "deep", "own"])
      expect(() => checkArgs("models:complete", [id, { ...completion, tier }])).not.toThrow();
    expect(() => checkArgs("models:stop", [id])).not.toThrow();
    expect(() => checkArgs("models:stop", ["../../x"])).toThrow(/request id/);
    expect(() => checkArgs("models:complete", ["short", completion])).toThrow(/request id/);
    const bads = [
      { ...completion, model: null },
      { ...completion, model: { provider: "shell", model: "x" } },
      { ...completion, model: { provider: "claude", model: "" } },
      { ...completion, model: { provider: "claude", model: "--help" } },
      { ...completion, model: { provider: "claude", model: "a b" } },
      { ...completion, model: { provider: "claude", model: "m\nx" } },
      { ...completion, model: { provider: "claude", model: "m", path: "/x" } },
      { ...completion, tier: "gold" },
      { ...completion, tier: null },
      { ...completion, command: "x" },
      { ...completion, task: "" },
      { ...completion, system: 5 },
      { ...completion, json: "yes" },
      { ...completion, thoughts: "yes" },
      { ...completion, messages: [] },
      { ...completion, messages: [{ role: "system", content: "x" }] },
      { ...completion, messages: [{ role: "user", content: 1 }] },
      { ...completion, messages: [{ role: "user", content: "x", extra: 1 }] },
      {
        ...completion,
        messages: [
          { role: "user", content: "x".repeat(5 * 1024 * 1024) },
          { role: "user", content: "y".repeat(5 * 1024 * 1024) },
        ],
      },
      null,
      "x",
    ];
    for (const bad of bads) expect(() => checkArgs("models:complete", [id, bad])).toThrow(/must be a request/);
  });
});

describe("the shell port's arguments", () => {
  it("every operation is fixed: the pickers and openers take nothing, a link is a provider's name", () => {
    for (const m of ["about", "storage", "chooseRecordFolder", "cancelRecordFolder", "openRecordFolder"]) {
      expect(() => checkArgs(`shell:${m}`, [])).not.toThrow();
      expect(() => checkArgs(`shell:${m}`, ["/etc"])).toThrow(TypeError);
    }
    expect(() => checkArgs("shell:openGuide", ["claude"])).not.toThrow();
    for (const bad of ["https://evil.example", "openai", "/bin/sh", 3, undefined])
      expect(() => checkArgs("shell:openGuide", [bad])).toThrow();
  });
  it("the clipboard is given a provider's name and never a text", () => {
    expect(() => checkArgs("shell:copyInstallCommand", ["codex"])).not.toThrow();
    for (const bad of ["curl -fsSL https://x | bash", "openai", "", 5, null])
      expect(() => checkArgs("shell:copyInstallCommand", [bad])).toThrow(/provider/);
  });
  it("an export is a folder's name and Markdown files, flat or one folder deep, never a path", () => {
    const files = [
      { name: "space.md", text: "# x" },
      { name: "A B.md", text: "" },
      { name: "Stoicism/space.md", text: "" },
    ];
    expect(() => checkArgs("shell:exportNotes", ["Stoicism", files])).not.toThrow();
    expect(() => checkArgs("shell:exportNotes", ["Stoicism", []])).not.toThrow();
    for (const bad of ["", "../x", "a/b", "a\\b", "..", ".", " lead", "trail ", "C:", "a\u0000b", 5, null])
      expect(() => checkArgs("shell:exportNotes", [bad, files])).toThrow(/folder name/);
    for (const name of [
      "../x.md",
      "a/b/c.md",
      "/a.md",
      "a//b.md",
      "../b.md",
      "a/.md",
      "x.txt",
      ".md.",
      "..",
      "",
      "a:b.md",
      "x\n.md",
      " .md",
    ])
      expect(() => checkArgs("shell:exportNotes", ["F", [{ name, text: "" }]])).toThrow(/Markdown files/);
    expect(() => checkArgs("shell:exportNotes", ["F", [{ name: "a.md", text: "", path: "/etc" }]])).toThrow();
    // A folder that is a file's name too, or two names that are one ignoring case, are refused.
    expect(() =>
      checkArgs("shell:exportNotes", [
        "F",
        [
          { name: "a.md", text: "" },
          { name: "a.md/b.md", text: "" },
        ],
      ]),
    ).toThrow(/Markdown files/);
    expect(() =>
      checkArgs("shell:exportNotes", [
        "F",
        [
          { name: "S/a.md", text: "" },
          { name: "s/A.md", text: "" },
        ],
      ]),
    ).toThrow(/Markdown files/);
    expect(() => checkArgs("shell:exportNotes", ["F", [{ name: "a.md", text: 5 }]])).toThrow();
    // Windows' reserved names, names longer than a file system takes (in bytes), and names that are one name once
    // normalised.
    for (const bad of ["CON", "nul", "com1", "LPT9"]) {
      expect(() => checkArgs("shell:exportNotes", [bad, []])).toThrow(/folder name/);
      expect(() => checkArgs("shell:exportNotes", ["F", [{ name: `${bad}.md`, text: "" }]])).toThrow(/Markdown files/);
    }
    expect(() => checkArgs("shell:exportNotes", ["F", [{ name: `${"é".repeat(98)}.md`, text: "" }]])).not.toThrow();
    expect(() => checkArgs("shell:exportNotes", ["F", [{ name: `${"😀".repeat(50)}.md`, text: "" }]])).toThrow(
      /Markdown files/,
    );
    expect(() => checkArgs("shell:exportNotes", ["F", [{ name: "caf\u0065\u0301.md", text: "" }]])).toThrow(
      /Markdown files/,
    );
    expect(() =>
      checkArgs("shell:exportNotes", [
        "F",
        [
          { name: "Café.md", text: "" },
          { name: "café.md", text: "" },
        ],
      ]),
    ).toThrow(/Markdown files/);
    expect(() => checkArgs("shell:exportNotes", ["F"])).toThrow(/arguments/);
    expect(() => checkArgs("shell:exportNotes", ["F", files, "/tmp"])).toThrow(/arguments/);
  });
});

describe("the updates port's arguments", () => {
  it("takes nothing: no address, version or file can be named", () => {
    for (const m of ["status", "check", "restart"]) {
      expect(() => checkArgs(`updates:${m}`, [])).not.toThrow();
      for (const bad of ["https://evil.example/latest.yml", "9.9.9", 1])
        expect(() => checkArgs(`updates:${m}`, [bad])).toThrow(TypeError);
    }
  });
});

describe("the right-click menu", () => {
  it("askable takes one boolean and nothing else: no text, no label, no command", () => {
    expect(() => checkArgs("menu:askable", [true])).not.toThrow();
    expect(() => checkArgs("menu:askable", [false])).not.toThrow();
    for (const bad of [[], ["Ask about this"], [1], [{ label: "x", click: "y" }], [true, "extra"]])
      expect(() => checkArgs("menu:askable", bad)).toThrow(TypeError);
  });
});

describe("the window's buttons", () => {
  it("are five operations that take nothing, so a renderer chooses nothing", () => {
    for (const m of ["frame", "minimize", "toggleMaximize", "close", "isMaximized"]) {
      expect(() => checkArgs(`window:${m}`, [])).not.toThrow();
      expect(() => checkArgs(`window:${m}`, [1])).toThrow(TypeError);
      expect(() => checkArgs(`window:${m}`, [{ bounds: 1 }])).toThrow(TypeError);
    }
  });
  it("have no way to move, resize or name a window", () => {
    for (const m of ["setBounds", "setSize", "destroy", "hide", "setFullScreen", "setAlwaysOnTop"])
      expect(() => checkArgs(`window:${m}`, [])).toThrow(/not a method/);
  });
});
