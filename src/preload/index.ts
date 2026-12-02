/**
 * The preload: the ONE object the renderer gets, `window.jukpo`, which is the
 * platform port itself: the two file roots, `machine`, the models, the shell and the updates are
 * carried over IPC to the desktop adapter; the clock and random bytes are the
 * renderer's own. A reply's text comes back as `models:text` events tied to a
 * request id, which `complete` turns into its `onText`.
 * Built from the bridge's table of sections (`expose`), so it exposes exactly
 * what the table lists. The renderer has no Node and no ipcRenderer; it can only call what
 * the port names.
 */
import { contextBridge, ipcRenderer } from "electron";
import {
  ABOUT_SELECTION_CHOSEN,
  CLOSE_ASK,
  CLOSE_DONE,
  MAXIMIZED,
  methodsOf,
  type Calls,
  type ReplyEvents,
  type Section,
  type Streams,
} from "../desktop/bridge";
import { isObject } from "../core/record/schema";
import type { CompleteRequest, Completion, ModelStatus, Port } from "../core/port";

/**
 * One section of the port, carried over IPC: each method in the bridge's table for it becomes a call on its channel,
 * and nothing else does. Its calls come typed as the port's, its streams as they cross. The overload's promise is the
 * one thing taken on trust: that the main process answers each channel as the port says, which its handler (serve.ts,
 * checked against the same table) does.
 */
function expose<S extends Section>(section: S): { calls: Calls<S>; streams: Streams<S> };
function expose(section: Section): { calls: object; streams: object } {
  const carried = (streamed: boolean) =>
    Object.fromEntries(
      methodsOf(section)
        .filter((m) => m.streamed === streamed)
        .map((m) => [m.name, (...args: unknown[]) => ipcRenderer.invoke(m.channel, ...args)]),
    );
  return { calls: carried(false), streams: carried(true) };
}

/**
 * Listens for one reply event main sends, with the arguments the bridge's table says it carries (anything else is
 * dropped).
 */
function listen<C extends keyof ReplyEvents>(
  channel: C,
  handler: (...args: ReplyEvents[C]) => void,
  accepts: (args: unknown[]) => args is ReplyEvents[C],
): () => void {
  const listener = (_event: unknown, ...args: unknown[]) => {
    if (accepts(args)) handler(...args);
  };
  ipcRenderer.on(channel, listener);
  return () => void ipcRenderer.removeListener(channel, listener);
}

const isText = (args: unknown[]): args is ReplyEvents["models:text"] =>
  typeof args[0] === "string" && typeof args[1] === "string";
const isStatus = (args: unknown[]): args is ReplyEvents["models:status"] => {
  const s = args[1];
  return (
    typeof args[0] === "string" &&
    isObject(s) &&
    (s.phase === "thinking" || s.phase === "working" || s.phase === "writing") &&
    typeof s.seconds === "number"
  );
};
const isMaximized = (args: unknown[]): args is ReplyEvents["window:maximized"] => typeof args[0] === "boolean";
const isAbout = (args: unknown[]): args is ReplyEvents["menu:about-selection"] =>
  args[0] === "ask" || args[0] === "explain";

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const models = expose("models");

/**
 * One reply: the request id names it for the events and for `stop`; the listeners live exactly as long as the reply.
 */
function complete(
  request: CompleteRequest,
  onText: (text: string) => void,
  onStatus?: (status: ModelStatus) => void,
): Completion {
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  const stopText = listen("models:text", (got, text) => got === id && onText(text), isText);
  const stopStatus = listen(
    "models:status",
    (got, status) => {
      if (got === id)
        onStatus?.({
          phase: status.phase,
          seconds: status.seconds,
          ...(typeof status.thoughts === "string" ? { thoughts: status.thoughts } : {}),
        });
    },
    isStatus,
  );
  const result = models.streams.complete(id, request).finally(() => {
    stopText();
    stopStatus();
  });
  return { result, stop: () => void models.streams.stop(id).catch(() => undefined) };
}

// Time and randomness are the renderer's own: Web Crypto for ids, the system clock for time.
// The window asks before it closes: what was registered runs (saving what was typed), then it says it is ready.
const closers: (() => Promise<void>)[] = [];
ipcRenderer.on(CLOSE_ASK, () => {
  void Promise.allSettled(closers.map((run) => run())).finally(() => ipcRenderer.send(CLOSE_DONE));
});

const port: Port = {
  window: {
    ...expose("window").calls,
    beforeClose: (handler) => void closers.push(handler),
    onMaximized: (handler) => listen(MAXIMIZED, handler, isMaximized),
  },
  menu: {
    ...expose("menu").calls,
    onAboutSelection: (handler) => listen(ABOUT_SELECTION_CHOSEN, handler, isAbout),
  },
  record: expose("record").calls,
  device: expose("device").calls,
  ...expose("port").calls,
  models: { ...models.calls, complete },
  shell: expose("shell").calls,
  updates: expose("updates").calls,
  clock: { now: () => Date.now(), utcOffset: (at: number) => -new Date(at).getTimezoneOffset() },
  random: { bytes: (count: number) => crypto.getRandomValues(new Uint8Array(count)) },
};

contextBridge.exposeInMainWorld("jukpo", port);
