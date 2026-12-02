import { beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (event: unknown, ...args: unknown[]) => unknown;
const handled = new Map<string, Listener>();
const heard = new Map<string, Listener>();
vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, listener: Listener) => {
      if (handled.has(channel)) throw new Error(`a second handler for ${channel}`);
      handled.set(channel, listener);
    },
    removeHandler: (channel: string) => void handled.delete(channel),
    on: (channel: string, listener: Listener) => void heard.set(channel, listener),
    removeListener: (channel: string) => void heard.delete(channel),
  },
}));

const { CHANNELS, CLOSE_DONE, SECTIONS } = await import("./bridge");
const { createServer } = await import("./serve");

// A page is a web contents with a main frame; the app's own page is the one whose frame is `ownFrame`.
const ownFrame = { url: "app://own" };
const page = () => ({ mainFrame: ownFrame });
const from = (sender: object, frame: object | null = ownFrame) => ({ sender, senderFrame: frame });
const isOwnPage = (event: { sender: unknown; senderFrame: unknown }) =>
  event.senderFrame === ownFrame && (event.sender as { mainFrame: unknown }).mainFrame === ownFrame;

// Every method answers with its own name and the arguments it was given, so a call shows what reached it.
const answering = (table: object) =>
  Object.fromEntries(Object.keys(table).map((m) => [m, async (...args: unknown[]) => [m, ...args]]));
const serveAll = (server: ReturnType<typeof createServer>, win: object) => {
  for (const section of Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]) {
    const spec: { calls: object; streams?: object } = SECTIONS[section];
    // Built from the table itself, so no section's real implementation is needed here.
    server.serve(
      section,
      { calls: answering(spec.calls), ...(spec.streams ? { streams: answering(spec.streams) } : {}) } as never,
      section === "window" || section === "menu" ? (win as never) : undefined,
    );
  }
};

// The fewest arguments each channel accepts, for calls that are let through.
const good: Record<string, unknown[]> = {
  "record:readText": ["a"],
  "record:list": ["a"],
  "record:stat": ["a"],
  "record:appendText": ["a", "b"],
  "record:writeText": ["a", "b", "absent"],
  "record:eraseSpace": ["s_abcdefghjkmn"],
  "device:readText": ["a"],
  "device:list": ["a"],
  "device:stat": ["a"],
  "device:appendText": ["a", "b"],
  "device:writeText": ["a", "b"],
  "device:remove": ["a"],
  "models:setProvider": ["claude", {}],
  "models:signIn": ["claude"],
  "models:setTier": ["fast", null],
  "models:setShowThinking": [true],
  "models:usage": [[]],
  "models:complete": [
    "abcdefgh12345678",
    {
      model: { provider: "claude", model: "haiku" },
      system: "S",
      messages: [{ role: "user", content: "hi" }],
      task: "quiz",
    },
  ],
  "models:stop": ["abcdefgh12345678"],
  "shell:copyInstallCommand": ["codex"],
  "shell:openGuide": ["codex"],
  "shell:exportNotes": ["F", []],
  "menu:askable": [true],
};

describe("the main process answers the bridge", () => {
  beforeEach(() => {
    handled.clear();
    heard.clear();
  });

  it("answers every channel of the table, once, and nothing else", () => {
    serveAll(createServer(isOwnPage), page());
    expect([...handled.keys()].sort()).toEqual(Object.keys(CHANNELS).sort());
  });

  it("calls the implementation with the checked arguments; a stream is given the window that asked first", async () => {
    const win = page();
    serveAll(createServer(isOwnPage), win);
    for (const channel of Object.keys(CHANNELS)) {
      const args = good[channel] ?? [];
      const answer = (await handled.get(channel)!(from(win), ...args)) as unknown[];
      const streamed = channel === "models:complete" || channel === "models:stop";
      expect(answer).toEqual([channel.split(":")[1], ...(streamed ? [win] : []), ...args]);
    }
  });

  it("refuses every channel to a page that is not the app's own, or a frame inside it", () => {
    const win = page();
    serveAll(createServer(isOwnPage), win);
    for (const [channel, listener] of handled) {
      const args = good[channel] ?? [];
      expect(() =>
        listener(from({ mainFrame: { url: "https://evil.example" } }, { url: "https://evil.example" }), ...args),
      ).toThrow(/EDENIED/);
      expect(() => listener(from(win, { url: "app://own/iframe" }), ...args)).toThrow(/EDENIED/);
      expect(() => listener(from(win, null), ...args)).toThrow(/EDENIED/);
    }
  });

  it("refuses the window's and the menu's channels to the app's own page in another window", () => {
    serveAll(createServer(isOwnPage), page());
    const other = page();
    for (const [channel, listener] of handled) {
      const call = () => listener(from(other), ...(good[channel] ?? []));
      if (channel.startsWith("window:") || channel.startsWith("menu:")) expect(call).toThrow(/EDENIED/);
      else expect(call).not.toThrow();
    }
  });

  it("refuses arguments the table does not declare, on every channel, before the implementation is called", () => {
    const win = page();
    serveAll(createServer(isOwnPage), win);
    for (const [channel, listener] of handled)
      expect(() => listener(from(win), ...(good[channel] ?? []), "/etc/passwd")).toThrow(TypeError);
  });

  it("stops answering a window's sections when it is gone", () => {
    const win = page();
    const server = createServer(isOwnPage);
    const stop = server.serve("menu", { calls: { askable: async () => undefined } }, win as never);
    expect(handled.has("menu:askable")).toBe(true);
    stop();
    expect(handled.has("menu:askable")).toBe(false);
  });

  it("hears the close hand-over only from the window's own page", () => {
    const win = page();
    const run = vi.fn();
    const stop = createServer(isOwnPage).heard(CLOSE_DONE, run, win as never);
    const listener = heard.get(CLOSE_DONE)!;
    listener(from(page()));
    listener(from(win, { url: "app://own/iframe" }));
    expect(run).not.toHaveBeenCalled();
    listener(from(win));
    expect(run).toHaveBeenCalledOnce();
    stop();
    expect(heard.has(CLOSE_DONE)).toBe(false);
  });
});
