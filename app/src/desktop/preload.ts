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
    serverDirectory: (origin, username) => invoke("accounts", "serverDirectory", origin, username),
    changeDisplayName: (origin, username, displayName) =>
      invoke("accounts", "changeDisplayName", origin, username, displayName),
    renameServer: (origin, username, name) => invoke("accounts", "renameServer", origin, username, name),
    changeUser: (origin, username, targetUsername, change) =>
      invoke("accounts", "changeUser", origin, username, targetUsername, change),
  },
  spaces: {
    catalog: () => invoke("spaces", "catalog"),
    create: (accountId, name, look) => invoke("spaces", "create", accountId, name, look),
    updateLook: (accountId, spaceId, change) => invoke("spaces", "updateLook", accountId, spaceId, change),
    load: (spaceId) => invoke("spaces", "load", spaceId),
    members: (spaceId) => invoke("spaces", "members", spaceId),
    people: (accountId) => invoke("spaces", "people", accountId),
    updateMembers: (accountId, spaceId, changes) => invoke("spaces", "updateMembers", accountId, spaceId, changes),
    handOver: (accountId, spaceId, toUsername) => invoke("spaces", "handOver", accountId, spaceId, toUsername),
    leave: (accountId, spaceId) => invoke("spaces", "leave", accountId, spaceId),
    remove: (accountId, spaceId) => invoke("spaces", "remove", accountId, spaceId),
    unlockOffline: (accountId, password) => invoke("spaces", "unlockOffline", accountId, password),
    refusedEdits: (accountId, spaceId) => invoke("spaces", "refusedEdits", accountId, spaceId),
    dropRefusedEdits: (accountId, spaceId, noteId) => invoke("spaces", "dropRefusedEdits", accountId, spaceId, noteId),
  },
  notes: {
    create: (accountId, spaceId, parentId, title, kind) =>
      invoke("notes", "create", accountId, spaceId, parentId, title, kind),
    load: (spaceId, noteId) => invoke("notes", "load", spaceId, noteId),
    saveUpdate: (accountId, spaceId, noteId, update) =>
      invoke("notes", "saveUpdate", accountId, spaceId, noteId, update),
  },
  tree: {
    createFolder: (accountId, spaceId, parentId, name) =>
      invoke("tree", "createFolder", accountId, spaceId, parentId, name),
    renameFolder: (accountId, spaceId, folderId, name) =>
      invoke("tree", "renameFolder", accountId, spaceId, folderId, name),
    move: (accountId, spaceId, item, parentId) => invoke("tree", "move", accountId, spaceId, item, parentId),
    setIcon: (accountId, spaceId, item, icon) => invoke("tree", "setIcon", accountId, spaceId, item, icon),
  },
  trash: {
    add: (accountId, spaceId, item) => invoke("trash", "add", accountId, spaceId, item),
    list: (spaceId) => invoke("trash", "list", spaceId),
    restore: (accountId, spaceId, item) => invoke("trash", "restore", accountId, spaceId, item),
    erase: (accountId, spaceId, item) => invoke("trash", "erase", accountId, spaceId, item),
    empty: (accountId, spaceId) => invoke("trash", "empty", accountId, spaceId),
  },
  index: {
    search: (spaceId, query, limit, folderId) => invoke("index", "search", spaceId, query, limit, folderId),
    recentPages: (limit, filter) => invoke("index", "recentPages", limit, filter),
    tasks: (spaceId) => invoke("index", "tasks", spaceId),
    linkedFrom: (spaceId, noteId) => invoke("index", "linkedFrom", spaceId, noteId),
    propertyKeys: (spaceId) => invoke("index", "propertyKeys", spaceId),
    tags: (spaceId, excludeNoteId) => invoke("index", "tags", spaceId, excludeNoteId),
    queryBase: (spaceId, source, options) => invoke("index", "queryBase", spaceId, source, options),
  },
  comments: {
    list: (accountId, spaceId, noteId) => invoke("comments", "list", accountId, spaceId, noteId),
    create: (accountId, spaceId, noteId, anchor, body) =>
      invoke("comments", "create", accountId, spaceId, noteId, anchor, body),
    reply: (accountId, spaceId, noteId, threadId, body) =>
      invoke("comments", "reply", accountId, spaceId, noteId, threadId, body),
    setStatus: (accountId, spaceId, noteId, threadId, status) =>
      invoke("comments", "setStatus", accountId, spaceId, noteId, threadId, status),
    edit: (accountId, spaceId, noteId, threadId, commentId, body) =>
      invoke("comments", "edit", accountId, spaceId, noteId, threadId, commentId, body),
    delete: (accountId, spaceId, noteId, threadId, commentId) =>
      invoke("comments", "delete", accountId, spaceId, noteId, threadId, commentId),
  },
  versions: {
    list: (accountId, spaceId, noteId) => invoke("versions", "list", accountId, spaceId, noteId),
    read: (accountId, spaceId, noteId, versionId) => invoke("versions", "read", accountId, spaceId, noteId, versionId),
    save: (accountId, spaceId, noteId) => invoke("versions", "save", accountId, spaceId, noteId),
    flush: (accountId, spaceId, noteId) => invoke("versions", "flush", accountId, spaceId, noteId),
    restore: (accountId, spaceId, noteId, versionId) =>
      invoke("versions", "restore", accountId, spaceId, noteId, versionId),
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
  files: {
    saveMarkdown: (suggestedName, markdown) => invoke("files", "saveMarkdown", suggestedName, markdown),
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
