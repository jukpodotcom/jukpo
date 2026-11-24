/**
 * The preload: the ONE object the renderer gets, `window.jukpo`, which is the
 * platform port itself: the two file roots, `machine`, the models, the shell and the updates are
 * carried over IPC to the desktop adapter; the clock and random bytes are the
 * renderer's own. A reply's text comes back as `models:text` events tied to a
 * request id, which `complete` turns into its `onText`.
 * Built from the bridge's method table, so it exposes exactly what the table
 * lists. The renderer has no Node and no ipcRenderer; it can only call what
 * the port names.
 */
import { contextBridge, ipcRenderer } from "electron";
import { CLOSE_ASK, CLOSE_DONE, DEVICE_METHOD_NAMES, MAXIMIZED, MODELS_METHOD_NAMES, RECORD_METHOD_NAMES, SHELL_METHOD_NAMES, UPDATES_METHOD_NAMES, WINDOW_METHOD_NAMES } from "../desktop/bridge";
import type { CompleteRequest, Completion, ModelStatus, Port } from "../core/port";

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
const root = (name: "record" | "device", methods: readonly string[]) => Object.fromEntries(methods.map((m) => [m, call(`${name}:${m}`)]));

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** One reply: the request id names it for the events and for `stop`; the listener lives exactly as long as the reply. */
function complete(request: CompleteRequest, onText: (text: string) => void, onStatus?: (status: ModelStatus) => void): Completion {
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  const listener = (_event: unknown, got: unknown, text: unknown) => {
    if (got === id && typeof text === "string") onText(text);
  };
  const statusListener = (_event: unknown, got: unknown, status: unknown) => {
    const s = status as Partial<ModelStatus> | null;
    if (got === id && s && (s.phase === "thinking" || s.phase === "working" || s.phase === "writing") && typeof s.seconds === "number") onStatus?.({ phase: s.phase, seconds: s.seconds, ...(typeof s.thoughts === "string" ? { thoughts: s.thoughts } : {}) });
  };
  ipcRenderer.on("models:text", listener);
  ipcRenderer.on("models:status", statusListener);
  const result = (ipcRenderer.invoke("models:complete", id, request) as Promise<string>).finally(() => {
    ipcRenderer.removeListener("models:text", listener);
    ipcRenderer.removeListener("models:status", statusListener);
  });
  return { result, stop: () => void ipcRenderer.invoke("models:stop", id).catch(() => undefined) };
}

const models = { ...Object.fromEntries(MODELS_METHOD_NAMES.filter((m) => m !== "complete").map((m) => [m, call(`models:${m}`)])), complete };

// Time and randomness are the renderer's own: Web Crypto for ids, the system clock for time.
// The window asks before it closes: what was registered runs (saving what was typed), then it says it is ready.
const closers: (() => Promise<void>)[] = [];
ipcRenderer.on(CLOSE_ASK, () => {
  void Promise.allSettled(closers.map((run) => run())).finally(() => ipcRenderer.send(CLOSE_DONE));
});

const port = {
  window: {
    beforeClose: (handler: () => Promise<void>) => void closers.push(handler),
    ...Object.fromEntries(WINDOW_METHOD_NAMES.map((m) => [m, call(`window:${m}`)])),
    onMaximized: (handler: (maximized: boolean) => void) => {
      const listener = (_event: unknown, maximized: unknown) => {
        if (typeof maximized === "boolean") handler(maximized);
      };
      ipcRenderer.on(MAXIMIZED, listener);
      return () => void ipcRenderer.removeListener(MAXIMIZED, listener);
    },
  },
  record: root("record", RECORD_METHOD_NAMES),
  device: root("device", DEVICE_METHOD_NAMES),
  machine: call("port:machine"),
  models,
  shell: Object.fromEntries(SHELL_METHOD_NAMES.map((m) => [m, call(`shell:${m}`)])),
  updates: Object.fromEntries(UPDATES_METHOD_NAMES.map((m) => [m, call(`updates:${m}`)])),
  clock: { now: () => Date.now(), utcOffset: (at: number) => -new Date(at).getTimezoneOffset() },
  random: { bytes: (count: number) => crypto.getRandomValues(new Uint8Array(count)) },
} as unknown as Port;

contextBridge.exposeInMainWorld("jukpo", port);
