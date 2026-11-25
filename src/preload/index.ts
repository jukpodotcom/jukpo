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
import { ABOUT_SELECTION_CHOSEN, CLOSE_ASK, CLOSE_DONE, DEVICE_METHOD_NAMES, MAXIMIZED, MODELS_METHOD_NAMES, RECORD_METHOD_NAMES, SHELL_METHOD_NAMES, UPDATES_METHOD_NAMES, WINDOW_METHOD_NAMES, MENU_METHOD_NAMES, type ReplyEvents } from "../desktop/bridge";
import type { CompleteRequest, Completion, DeviceFiles, MenuPort, ModelStatus, ModelsPort, Port, RecordFiles, ShellPort, UpdatesPort, WindowPort } from "../core/port";

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args);

/**
 * One section of the port, carried over IPC: each of `names` becomes a call on the channel `prefix:name`. The names are
 * the bridge's table's, typed as keys of the section's interface, so a name the port lacks is a compile error; the
 * one thing taken on trust is that the main process answers each channel as the port says, which its handler (checked
 * against the same table) does.
 */
const carried = <S extends object>(prefix: string, names: readonly (keyof S & string)[]): S => Object.fromEntries(names.map((m) => [m, call(`${prefix}:${m}`)])) as S;

/** Listens for one reply event main sends, with the arguments the bridge's table says it carries (anything else is dropped). */
function listen<C extends keyof ReplyEvents>(channel: C, handler: (...args: ReplyEvents[C]) => void, accepts: (args: unknown[]) => args is ReplyEvents[C]): () => void {
  const listener = (_event: unknown, ...args: unknown[]) => {
    if (accepts(args)) handler(...args);
  };
  ipcRenderer.on(channel, listener);
  return () => void ipcRenderer.removeListener(channel, listener);
}

const isText = (args: unknown[]): args is ReplyEvents["models:text"] => typeof args[0] === "string" && typeof args[1] === "string";
const isStatus = (args: unknown[]): args is ReplyEvents["models:status"] => {
  const s = args[1] as Partial<ModelStatus> | null | undefined;
  return typeof args[0] === "string" && !!s && (s.phase === "thinking" || s.phase === "working" || s.phase === "writing") && typeof s.seconds === "number";
};
const isMaximized = (args: unknown[]): args is ReplyEvents["window:maximized"] => typeof args[0] === "boolean";
const isAbout = (args: unknown[]): args is ReplyEvents["menu:about-selection"] => args[0] === "ask" || args[0] === "explain";

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** One reply: the request id names it for the events and for `stop`; the listeners live exactly as long as the reply. */
function complete(request: CompleteRequest, onText: (text: string) => void, onStatus?: (status: ModelStatus) => void): Completion {
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  const stopText = listen("models:text", (got, text) => got === id && onText(text), isText);
  const stopStatus = listen(
    "models:status",
    (got, status) => {
      if (got === id) onStatus?.({ phase: status.phase, seconds: status.seconds, ...(typeof status.thoughts === "string" ? { thoughts: status.thoughts } : {}) });
    },
    isStatus,
  );
  const result = (ipcRenderer.invoke("models:complete", id, request) as Promise<string>).finally(() => {
    stopText();
    stopStatus();
  });
  return { result, stop: () => void ipcRenderer.invoke("models:stop", id).catch(() => undefined) };
}

const models: ModelsPort = {
  ...carried<Omit<ModelsPort, "complete">>(
    "models",
    MODELS_METHOD_NAMES.filter((m): m is Exclude<keyof ModelsPort, "complete"> => m !== "complete"),
  ),
  complete,
};

// Time and randomness are the renderer's own: Web Crypto for ids, the system clock for time.
// The window asks before it closes: what was registered runs (saving what was typed), then it says it is ready.
const closers: (() => Promise<void>)[] = [];
ipcRenderer.on(CLOSE_ASK, () => {
  void Promise.allSettled(closers.map((run) => run())).finally(() => ipcRenderer.send(CLOSE_DONE));
});

const port: Port = {
  window: {
    ...carried<Omit<WindowPort, "beforeClose" | "onMaximized">>("window", WINDOW_METHOD_NAMES),
    beforeClose: (handler) => void closers.push(handler),
    onMaximized: (handler) => listen(MAXIMIZED, handler, isMaximized),
  },
  menu: {
    ...carried<Omit<MenuPort, "onAboutSelection">>("menu", MENU_METHOD_NAMES),
    onAboutSelection: (handler) => listen(ABOUT_SELECTION_CHOSEN, handler, isAbout),
  },
  record: carried<RecordFiles>("record", RECORD_METHOD_NAMES),
  device: carried<DeviceFiles>("device", DEVICE_METHOD_NAMES),
  machine: call("port:machine") as Port["machine"],
  models,
  shell: carried<ShellPort>("shell", SHELL_METHOD_NAMES),
  updates: carried<UpdatesPort>("updates", UPDATES_METHOD_NAMES),
  clock: { now: () => Date.now(), utcOffset: (at: number) => -new Date(at).getTimezoneOffset() },
  random: { bytes: (count: number) => crypto.getRandomValues(new Uint8Array(count)) },
};

contextBridge.exposeInMainWorld("jukpo", port);
