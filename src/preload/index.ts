/**
 * The preload: the ONE object the renderer gets, `window.jukpo`, which is the
 * platform port itself, carried over IPC to the desktop adapter. The renderer
 * has no Node and no ipcRenderer; it can only call what the port names.
 */
import { contextBridge, ipcRenderer } from "electron";
import { CHANNELS } from "../desktop/ipc";
import type { Port } from "../core/port";

const port: Port = {
  files: {
    readText: (path) => ipcRenderer.invoke(CHANNELS.readText, path),
    writeText: (path, text) => ipcRenderer.invoke(CHANNELS.writeText, path, text),
    list: (path) => ipcRenderer.invoke(CHANNELS.list, path),
    remove: (path) => ipcRenderer.invoke(CHANNELS.remove, path),
    exists: (path) => ipcRenderer.invoke(CHANNELS.exists, path),
  },
  clock: { now: () => Date.now() },
};

contextBridge.exposeInMainWorld("jukpo", port);
