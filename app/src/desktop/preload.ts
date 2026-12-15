// Sandboxed Electron preload script exposing the typed Bridge on window.jukpo.
import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../bridge";
import { isWorkspaceEvent, type WorkspaceEvent } from "../workspace-events";

type IpcBridge = Omit<Bridge, "onWorkspaceEvent" | "onBeforeClose">;

const beforeClose = new Set<() => Promise<void>>();
ipcRenderer.on("window.before-close", () => {
  void Promise.allSettled([...beforeClose].map(async (task) => task())).then(() => {
    ipcRenderer.send("window.close-ready");
  });
});

type MethodCall<Fn> = Fn extends (...args: infer Args) => infer Result ? { args: Args; result: Result } : never;

function invoke<Group extends keyof IpcBridge, Verb extends keyof IpcBridge[Group] & string>(
  group: Group,
  verb: Verb,
  ...args: MethodCall<IpcBridge[Group][Verb]>["args"]
): MethodCall<IpcBridge[Group][Verb]>["result"] {
  return ipcRenderer.invoke(`${group}.${verb}`, ...args).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, ""));
  });
}

const bridge: Bridge = {
  servers: {
    lookUp: (origin) => invoke("servers", "lookUp", origin),
    checkSetupCode: (origin, setupCode) => invoke("servers", "checkSetupCode", origin, setupCode),
    setUp: (origin, setup) => invoke("servers", "setUp", origin, setup),
    logIn: (origin, username, password) => invoke("servers", "logIn", origin, username, password),
    reset: (origin, username, recoveryKey, password) =>
      invoke("servers", "reset", origin, username, recoveryKey, password),
    lookUpInvite: (origin, token) => invoke("servers", "lookUpInvite", origin, token),
    availability: (origin, token, username) => invoke("servers", "availability", origin, token, username),
    join: (origin, token, newcomer) => invoke("servers", "join", origin, token, newcomer),
  },
  accounts: {
    list: () => invoke("accounts", "list"),
    logOut: (origin, username) => invoke("accounts", "logOut", origin, username),
    unlock: (origin, username, password) => invoke("accounts", "unlock", origin, username, password),
    changePassword: (origin, username, currentPassword, newPassword) =>
      invoke("accounts", "changePassword", origin, username, currentPassword, newPassword),
    replaceRecoveryKey: (origin, username, password, words) =>
      invoke("accounts", "replaceRecoveryKey", origin, username, password, words),
    createInvite: (origin, username) => invoke("accounts", "createInvite", origin, username),
    revokeInvite: (origin, username, token) => invoke("accounts", "revokeInvite", origin, username, token),
  },
  workspace: {
    catalog: () => invoke("workspace", "catalog"),
    createSpace: (accountId, name, look) => invoke("workspace", "createSpace", accountId, name, look),
    updateSpaceLook: (accountId, spaceId, change) => invoke("workspace", "updateSpaceLook", accountId, spaceId, change),
    loadSpace: (spaceId) => invoke("workspace", "loadSpace", spaceId),
    loadNote: (spaceId, noteId) => invoke("workspace", "loadNote", spaceId, noteId),
    linkedFrom: (spaceId, noteId) => invoke("workspace", "linkedFrom", spaceId, noteId),
    listTasks: (spaceId) => invoke("workspace", "listTasks", spaceId),
    recentPages: (limit, filter) => invoke("workspace", "recentPages", limit, filter),
    search: (spaceId, query, limit, folderId) => invoke("workspace", "search", spaceId, query, limit, folderId),
    createFolder: (accountId, spaceId, parentId, name) =>
      invoke("workspace", "createFolder", accountId, spaceId, parentId, name),
    renameFolder: (accountId, spaceId, folderId, name) =>
      invoke("workspace", "renameFolder", accountId, spaceId, folderId, name),
    createNote: (accountId, spaceId, parentId, title) =>
      invoke("workspace", "createNote", accountId, spaceId, parentId, title),
    saveNoteUpdate: (accountId, spaceId, noteId, update) =>
      invoke("workspace", "saveNoteUpdate", accountId, spaceId, noteId, update),
    moveItem: (accountId, spaceId, item, parentId) =>
      invoke("workspace", "moveItem", accountId, spaceId, item, parentId),
    setItemIcon: (accountId, spaceId, item, icon) => invoke("workspace", "setItemIcon", accountId, spaceId, item, icon),
    deleteItem: (accountId, spaceId, item) => invoke("workspace", "deleteItem", accountId, spaceId, item),
    listTrash: (spaceId) => invoke("workspace", "listTrash", spaceId),
    listPropertyKeys: (spaceId) => invoke("workspace", "listPropertyKeys", spaceId),
    listTags: (spaceId, excludeNoteId) => invoke("workspace", "listTags", spaceId, excludeNoteId),
    restoreItem: (accountId, spaceId, item) => invoke("workspace", "restoreItem", accountId, spaceId, item),
    eraseItem: (accountId, spaceId, item) => invoke("workspace", "eraseItem", accountId, spaceId, item),
    emptyTrash: (accountId, spaceId) => invoke("workspace", "emptyTrash", accountId, spaceId),
  },
  attachments: {
    add: (accountId, spaceId, noteId, file) => invoke("attachments", "add", accountId, spaceId, noteId, file),
    get: (spaceId, attachmentId) => invoke("attachments", "get", spaceId, attachmentId),
    url: (spaceId, attachmentId) => invoke("attachments", "url", spaceId, attachmentId),
    pdfThumbnailUrl: (spaceId, attachmentId) => invoke("attachments", "pdfThumbnailUrl", spaceId, attachmentId),
    open: (spaceId, attachmentId) => invoke("attachments", "open", spaceId, attachmentId),
    saveAs: (spaceId, attachmentId) => invoke("attachments", "saveAs", spaceId, attachmentId),
    discard: (spaceId, attachmentId) => invoke("attachments", "discard", spaceId, attachmentId),
  },
  clipboard: {
    readText: () => invoke("clipboard", "readText"),
  },
  web: {
    open: (url) => invoke("web", "open", url),
  },
  onWorkspaceEvent(listener: (event: WorkspaceEvent) => void): () => void {
    const handler = (_ipcEvent: unknown, payload: unknown): void => {
      if (isWorkspaceEvent(payload)) {
        listener(payload);
      }
    };
    ipcRenderer.on("workspace.event", handler);
    return () => {
      ipcRenderer.off("workspace.event", handler);
    };
  },
  onBeforeClose(task: () => Promise<void>): () => void {
    beforeClose.add(task);
    return () => {
      beforeClose.delete(task);
    };
  },
};

contextBridge.exposeInMainWorld("jukpo", bridge);

if (process.platform === "darwin") {
  const markMac = (): void => {
    if (document.documentElement !== null) {
      document.documentElement.dataset.platform = "mac";
    }
  };
  if (document.documentElement !== null) {
    markMac();
  } else {
    window.addEventListener("DOMContentLoaded", markMac, { once: true });
  }
}
