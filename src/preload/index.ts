/**
 * The preload: the ONE object the renderer gets, `window.jukpo`, which is the
 * platform port itself: the two file roots and `machine` are carried over IPC
 * to the desktop adapter; the clock and random bytes are the renderer's own.
 * Built from the bridge's method table, so it exposes exactly what the table
 * lists. The renderer has no Node and no ipcRenderer; it can only call what
 * the port names.
 */
import { contextBridge, ipcRenderer } from "electron";
import { DEVICE_METHOD_NAMES, RECORD_METHOD_NAMES } from "../desktop/bridge";
import type { Port } from "../core/port";

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
const root = (name: "record" | "device", methods: readonly string[]) => Object.fromEntries(methods.map((m) => [m, call(`${name}:${m}`)]));

// Time and randomness are the renderer's own: Web Crypto for ids, the system clock for time.
const port = {
  record: root("record", RECORD_METHOD_NAMES),
  device: root("device", DEVICE_METHOD_NAMES),
  machine: call("port:machine"),
  clock: { now: () => Date.now(), utcOffset: (at: number) => -new Date(at).getTimezoneOffset() },
  random: { bytes: (count: number) => crypto.getRandomValues(new Uint8Array(count)) },
} as unknown as Port;

contextBridge.exposeInMainWorld("jukpo", port);
