/**
 * The preload: the ONE object the renderer gets, `window.jukpo`, which is the
 * platform port itself, carried over IPC to the desktop adapter. Built from
 * the bridge's method table, so it exposes exactly what the table lists. The
 * renderer has no Node and no ipcRenderer; it can only call what the port names.
 */
import { contextBridge, ipcRenderer } from "electron";
import { channelOf, filesMethods } from "../desktop/bridge";
import type { FilesPort, Port } from "../core/port";

const files = Object.fromEntries(
  filesMethods.map((method) => [method, (...args: unknown[]) => ipcRenderer.invoke(channelOf(method), ...args)]),
) as unknown as FilesPort;

const port: Port = { files, clock: { now: () => Date.now() } };

contextBridge.exposeInMainWorld("jukpo", port);
