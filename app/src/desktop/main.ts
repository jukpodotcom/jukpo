// Electron main process: one sandboxed window, strict IPC origin and argument guards, safeStorage, SQLite, net.fetch.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isInviteToken, isUsername, isUuid } from "@jukpo/core";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  net,
  protocol,
  safeStorage,
  session,
  shell,
  type IpcMainEvent,
  type WebContents,
} from "electron";
import {
  CLOSE_FLUSH_BUDGET_MS,
  isCommentAnchor,
  isCommentStatus,
  isMemberChanges,
  isNewAttachment,
  isNewcomer,
  isNonEmptyBytes,
  isNonEmptyString,
  isNullableId,
  isNullableItemIcon,
  isOptionalBaseQueryOptions,
  isOptionalNonEmptyString,
  isOptionalNoteKind,
  isOptionalPositiveInteger,
  isOptionalRecentPageFilter,
  isOptionalSpaceLook,
  isOptionalString,
  isOrigin,
  isRecoveryWords,
  isServerSetup,
  isSpaceLookChange,
  isTreeItem,
  isUserChange,
  isWebAddress,
  type Bridge,
  type SaveFileResult,
  type WorkspaceEvent,
} from "../bridge";
import { createAppClient } from "../client/app-client";
import { safeMarkdownFilename } from "../safe-extensions";
import { createDesktopAttachmentStore } from "./attachment-store";
import { createDesktopAttachments } from "./attachments";
import { FILE_SCHEME, fileSchemePrivileges, registerFileProtocol } from "./file-protocol";
import { guardImageRequests } from "./image-requests";
import { createPdfPreview } from "./pdf-preview";
import { createDesktopSecretStore } from "./secret-store";
import { createDesktopSqlDriver } from "./sql-driver";

const devServer = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const pageUrl = new URL(devServer ?? pathToFileURL(path.join(import.meta.dirname, "../renderer/index.html"))).href;

type Untrusted<Args extends unknown[]> = { [Index in keyof Args]: unknown };
type IpcBridge = Omit<Bridge, "onWorkspaceEvent" | "onBeforeClose">;

type Handlers = {
  [Group in keyof IpcBridge]: {
    [Verb in keyof IpcBridge[Group]]: IpcBridge[Group][Verb] extends (...args: infer Args) => infer Result
      ? (...args: Untrusted<Args>) => Result
      : never;
  };
};

function registerBridge(bridge: IpcBridge, window: BrowserWindow): void {
  const handlers: Handlers = {
    servers: {
      lookUp: (origin) => bridge.servers.lookUp(parse(origin, isOrigin)),
      checkSetupCode: (origin, setupCode) =>
        bridge.servers.checkSetupCode(parse(origin, isOrigin), parse(setupCode, isString)),
      setUp: (origin, setup) => bridge.servers.setUp(parse(origin, isOrigin), parse(setup, isServerSetup)),
      logIn: (origin, username, password) =>
        bridge.servers.logIn(parse(origin, isOrigin), parse(username, isString), parse(password, isString)),
      reset: (origin, username, recoveryKey, password) =>
        bridge.servers.reset(
          parse(origin, isOrigin),
          parse(username, isString),
          parse(recoveryKey, isString),
          parse(password, isString),
        ),
      lookUpInvite: (origin, token) => bridge.servers.lookUpInvite(parse(origin, isOrigin), parse(token, isString)),
      availability: (origin, token, username) =>
        bridge.servers.availability(parse(origin, isOrigin), parse(token, isString), parse(username, isString)),
      join: (origin, token, newcomer) =>
        bridge.servers.join(parse(origin, isOrigin), parse(token, isString), parse(newcomer, isNewcomer)),
    },
    accounts: {
      list: () => bridge.accounts.list(),
      logOut: (origin, username) => bridge.accounts.logOut(parse(origin, isOrigin), parse(username, isValidUsername)),
      unlock: (origin, username, password) =>
        bridge.accounts.unlock(parse(origin, isOrigin), parse(username, isValidUsername), parse(password, isString)),
      changePassword: (origin, username, currentPassword, newPassword) =>
        bridge.accounts.changePassword(
          parse(origin, isOrigin),
          parse(username, isValidUsername),
          parse(currentPassword, isString),
          parse(newPassword, isString),
        ),
      replaceRecoveryKey: (origin, username, password, words) =>
        bridge.accounts.replaceRecoveryKey(
          parse(origin, isOrigin),
          parse(username, isValidUsername),
          parse(password, isString),
          parse(words, isRecoveryWords),
        ),
      createInvite: (origin, username) =>
        bridge.accounts.createInvite(parse(origin, isOrigin), parse(username, isValidUsername)),
      revokeInvite: (origin, username, token) =>
        bridge.accounts.revokeInvite(
          parse(origin, isOrigin),
          parse(username, isValidUsername),
          parse(token, isValidInviteToken),
        ),
      serverDirectory: (origin, username) =>
        bridge.accounts.serverDirectory(parse(origin, isOrigin), parse(username, isValidUsername)),
      changeDisplayName: (origin, username, displayName) =>
        bridge.accounts.changeDisplayName(
          parse(origin, isOrigin),
          parse(username, isValidUsername),
          parse(displayName, isString),
        ),
      renameServer: (origin, username, name) =>
        bridge.accounts.renameServer(parse(origin, isOrigin), parse(username, isValidUsername), parse(name, isString)),
      changeUser: (origin, username, targetUsername, change) =>
        bridge.accounts.changeUser(
          parse(origin, isOrigin),
          parse(username, isValidUsername),
          parse(targetUsername, isValidUsername),
          parse(change, isUserChange),
        ),
    },
    spaces: {
      catalog: () => bridge.spaces.catalog(),
      create: (accountId, name, look) =>
        bridge.spaces.create(
          parse(accountId, isNonEmptyString),
          parse(name, isString),
          parse(look, isOptionalSpaceLook),
        ),
      updateLook: (accountId, spaceId, change) =>
        bridge.spaces.updateLook(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(change, isSpaceLookChange),
        ),
      load: (spaceId) => bridge.spaces.load(parse(spaceId, isNonEmptyString)),
      members: (spaceId) => bridge.spaces.members(parse(spaceId, isNonEmptyString)),
      people: (accountId) => bridge.spaces.people(parse(accountId, isNonEmptyString)),
      updateMembers: (accountId, spaceId, changes) =>
        bridge.spaces.updateMembers(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(changes, isMemberChanges),
        ),
      handOver: (accountId, spaceId, toUsername) =>
        bridge.spaces.handOver(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(toUsername, isValidUsername),
        ),
      leave: (accountId, spaceId) =>
        bridge.spaces.leave(parse(accountId, isNonEmptyString), parse(spaceId, isNonEmptyString)),
      remove: (accountId, spaceId) =>
        bridge.spaces.remove(parse(accountId, isNonEmptyString), parse(spaceId, isNonEmptyString)),
      unlockOffline: (accountId, password) =>
        bridge.spaces.unlockOffline(parse(accountId, isNonEmptyString), parse(password, isString)),
      refusedEdits: (accountId, spaceId) =>
        bridge.spaces.refusedEdits(parse(accountId, isNonEmptyString), parse(spaceId, isNonEmptyString)),
      dropRefusedEdits: (accountId, spaceId, noteId) =>
        bridge.spaces.dropRefusedEdits(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(noteId, isOptionalNonEmptyString),
        ),
    },
    notes: {
      create: (accountId, spaceId, parentId, title, kind) =>
        bridge.notes.create(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(parentId, isNullableId),
          parse(title, isOptionalString),
          parse(kind, isOptionalNoteKind),
        ),
      load: (spaceId, noteId) => bridge.notes.load(parse(spaceId, isNonEmptyString), parse(noteId, isNonEmptyString)),
      saveUpdate: (accountId, spaceId, noteId, update) =>
        bridge.notes.saveUpdate(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(noteId, isNonEmptyString),
          parse(update, isNonEmptyBytes),
        ),
    },
    tree: {
      createFolder: (accountId, spaceId, parentId, name) =>
        bridge.tree.createFolder(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(parentId, isNullableId),
          parse(name, isString),
        ),
      renameFolder: (accountId, spaceId, folderId, name) =>
        bridge.tree.renameFolder(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(folderId, isNonEmptyString),
          parse(name, isString),
        ),
      move: (accountId, spaceId, item, parentId) =>
        bridge.tree.move(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(item, isTreeItem),
          parse(parentId, isNullableId),
        ),
      setIcon: (accountId, spaceId, item, icon) =>
        bridge.tree.setIcon(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(item, isTreeItem),
          parse(icon, isNullableItemIcon),
        ),
    },
    trash: {
      add: (accountId, spaceId, item) =>
        bridge.trash.add(parse(accountId, isNonEmptyString), parse(spaceId, isNonEmptyString), parse(item, isTreeItem)),
      list: (spaceId) => bridge.trash.list(parse(spaceId, isNonEmptyString)),
      restore: (accountId, spaceId, item) =>
        bridge.trash.restore(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(item, isTreeItem),
        ),
      erase: (accountId, spaceId, item) =>
        bridge.trash.erase(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(item, isTreeItem),
        ),
      empty: (accountId, spaceId) =>
        bridge.trash.empty(parse(accountId, isNonEmptyString), parse(spaceId, isNonEmptyString)),
    },
    index: {
      search: (spaceId, query, limit, folderId) =>
        bridge.index.search(
          parse(spaceId, isNonEmptyString),
          parse(query, isString),
          parse(limit, isOptionalPositiveInteger),
          parse(folderId, isOptionalNonEmptyString),
        ),
      recentPages: (limit, filter) =>
        bridge.index.recentPages(parse(limit, isOptionalPositiveInteger), parse(filter, isOptionalRecentPageFilter)),
      tasks: (spaceId) => bridge.index.tasks(parse(spaceId, isNonEmptyString)),
      linkedFrom: (spaceId, noteId) =>
        bridge.index.linkedFrom(parse(spaceId, isNonEmptyString), parse(noteId, isNonEmptyString)),
      propertyKeys: (spaceId) => bridge.index.propertyKeys(parse(spaceId, isNonEmptyString)),
      tags: (spaceId, excludeNoteId) =>
        bridge.index.tags(parse(spaceId, isNonEmptyString), parse(excludeNoteId, isOptionalNonEmptyString)),
      queryBase: (spaceId, source, options) =>
        bridge.index.queryBase(
          parse(spaceId, isNonEmptyString),
          parse(source, isString),
          parse(options, isOptionalBaseQueryOptions),
        ),
    },
    comments: {
      list: (accountId, spaceId, noteId) =>
        bridge.comments.list(parse(accountId, isNonEmptyString), parse(spaceId, isUuid), parse(noteId, isUuid)),
      create: (accountId, spaceId, noteId, anchor, body) =>
        bridge.comments.create(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isUuid),
          parse(noteId, isUuid),
          parse(anchor, isCommentAnchor),
          parse(body, isString),
        ),
      reply: (accountId, spaceId, noteId, threadId, body) =>
        bridge.comments.reply(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isUuid),
          parse(noteId, isUuid),
          parse(threadId, isUuid),
          parse(body, isString),
        ),
      setStatus: (accountId, spaceId, noteId, threadId, status) =>
        bridge.comments.setStatus(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isUuid),
          parse(noteId, isUuid),
          parse(threadId, isUuid),
          parse(status, isCommentStatus),
        ),
      edit: (accountId, spaceId, noteId, threadId, commentId, body) =>
        bridge.comments.edit(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isUuid),
          parse(noteId, isUuid),
          parse(threadId, isUuid),
          parse(commentId, isUuid),
          parse(body, isString),
        ),
      delete: (accountId, spaceId, noteId, threadId, commentId) =>
        bridge.comments.delete(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isUuid),
          parse(noteId, isUuid),
          parse(threadId, isUuid),
          parse(commentId, isUuid),
        ),
    },
    versions: {
      list: (accountId, spaceId, noteId) =>
        bridge.versions.list(parse(accountId, isNonEmptyString), parse(spaceId, isUuid), parse(noteId, isUuid)),
      read: (accountId, spaceId, noteId, versionId) =>
        bridge.versions.read(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isUuid),
          parse(noteId, isUuid),
          parse(versionId, isUuid),
        ),
      save: (accountId, spaceId, noteId) =>
        bridge.versions.save(parse(accountId, isNonEmptyString), parse(spaceId, isUuid), parse(noteId, isUuid)),
      flush: (accountId, spaceId, noteId) =>
        bridge.versions.flush(parse(accountId, isNonEmptyString), parse(spaceId, isUuid), parse(noteId, isUuid)),
      restore: (accountId, spaceId, noteId, versionId) =>
        bridge.versions.restore(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isUuid),
          parse(noteId, isUuid),
          parse(versionId, isUuid),
        ),
    },
    attachments: {
      add: (accountId, spaceId, noteId, file) =>
        bridge.attachments.add(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isUuid),
          parse(noteId, isUuid),
          parse(file, isNewAttachment),
        ),
      get: (spaceId, attachmentId) => bridge.attachments.get(parse(spaceId, isUuid), parse(attachmentId, isUuid)),
      url: (spaceId, attachmentId) => bridge.attachments.url(parse(spaceId, isUuid), parse(attachmentId, isUuid)),
      pdfThumbnailUrl: (spaceId, attachmentId) =>
        bridge.attachments.pdfThumbnailUrl(parse(spaceId, isUuid), parse(attachmentId, isUuid)),
      open: (spaceId, attachmentId) => bridge.attachments.open(parse(spaceId, isUuid), parse(attachmentId, isUuid)),
      saveAs: (spaceId, attachmentId) => bridge.attachments.saveAs(parse(spaceId, isUuid), parse(attachmentId, isUuid)),
      discard: (spaceId, attachmentId) =>
        bridge.attachments.discard(parse(spaceId, isUuid), parse(attachmentId, isUuid)),
    },
    clipboard: {
      readText: () => bridge.clipboard.readText(),
    },
    files: {
      saveMarkdown: (suggestedName, markdown) =>
        bridge.files.saveMarkdown(parse(suggestedName, isNonEmptyString), parse(markdown, isMarkdownText)),
    },
    web: {
      open: (url) => bridge.web.open(parse(url, isWebAddress)),
    },
  };

  for (const [group, verbs] of Object.entries(handlers)) {
    for (const [verb, handler] of Object.entries<(...args: unknown[]) => unknown>(verbs)) {
      const channel = `${group}.${verb}`;
      ipcMain.handle(channel, (event, ...args: unknown[]) => {
        if (
          event.sender !== window.webContents ||
          event.senderFrame === null ||
          event.senderFrame !== window.webContents.mainFrame ||
          event.senderFrame.url !== pageUrl
        ) {
          throw new Error(`Refused ${channel} from another page.`);
        }
        return handler(...args);
      });
    }
  }
}

function parse<T>(value: unknown, guard: (candidate: unknown) => candidate is T): T {
  if (!guard(value)) throw new TypeError(`Unexpected ${typeof value} argument.`);
  return value;
}

const isString = (value: unknown): value is string => typeof value === "string";
const isValidUsername = (value: unknown): value is string => typeof value === "string" && isUsername(value);
const isValidInviteToken = (value: unknown): value is string => typeof value === "string" && isInviteToken(value);

const maxMarkdownBytes = 50 * 1024 * 1024;
const isMarkdownText = (value: unknown): value is string =>
  typeof value === "string" && Buffer.byteLength(value, "utf8") <= maxMarkdownBytes;

async function saveMarkdown(window: BrowserWindow, suggestedName: string, markdown: string): Promise<SaveFileResult> {
  const name = safeMarkdownFilename(suggestedName);
  const chosen = await dialog.showSaveDialog(window, {
    defaultPath: name,
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (chosen.canceled || chosen.filePath === undefined || chosen.filePath === "") return { kind: "cancelled" };
  await writeFile(chosen.filePath, markdown, "utf8");
  return { kind: "saved" };
}

function lockDown(contents: WebContents): void {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-redirect", (event) => event.preventDefault());
}

function createWindow(): BrowserWindow {
  return new BrowserWindow({
    width: 1148,
    height: 720,
    autoHideMenuBar: true,
    icon: path.join(import.meta.dirname, "icon.png"),
    ...(process.platform === "darwin" && {
      titleBarStyle: "hidden",
      trafficLightPosition: { x: 16, y: 17 },
    }),
    webPreferences: {
      preload: path.join(import.meta.dirname, "../preload/index.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
}

const closeWaitMs = CLOSE_FLUSH_BUDGET_MS + 1_000;

function guardClose(window: BrowserWindow): () => Promise<void> {
  let settled: Promise<void> | undefined;
  let closable = false;
  const settle = (): Promise<void> => {
    settled ??= askRenderer(window.webContents).then(() => {
      closable = true;
    });
    return settled;
  };
  window.on("close", (event) => {
    if (closable) return;
    event.preventDefault();
    void settle().then(() => {
      if (!window.isDestroyed()) window.close();
    });
  });
  return settle;
}

function askRenderer(contents: WebContents): Promise<void> {
  if (contents.isDestroyed()) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      ipcMain.off("window.close-ready", onReady);
      contents.off("destroyed", finish);
      contents.off("render-process-gone", finish);
      resolve();
    };
    const onReady = (event: IpcMainEvent): void => {
      if (event.sender === contents) finish();
    };
    const timer = setTimeout(finish, closeWaitMs);
    ipcMain.on("window.close-ready", onReady);
    contents.on("destroyed", finish);
    contents.on("render-process-gone", finish);
    contents.send("window.before-close");
  });
}

let shutdown: (() => Promise<void>) | undefined;
let quitting: Promise<void> | undefined;
let quitReady = false;

// Privileged schemes must be registered before the app is ready.
protocol.registerSchemesAsPrivileged([{ scheme: FILE_SCHEME, privileges: fileSchemePrivileges }]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (shutdown === undefined || quitReady) return;
    event.preventDefault();
    quitting ??= shutdown()
      .catch((error: unknown) => {
        console.error("Failed to close jukpo client cleanly:", error);
      })
      .finally(() => {
        quitReady = true;
        app.quit();
      });
  });
  app.on("web-contents-created", (_event, contents) => lockDown(contents));

  app
    .whenReady()
    .then(async () => {
      // Packaged macOS builds take the dock icon from the bundle's .icns; unpackaged runs would show Electron's.
      if (process.platform === "darwin" && !app.isPackaged) {
        const dockIcon = nativeImage.createFromPath(path.join(import.meta.dirname, "icon-mac.png"));
        if (!dockIcon.isEmpty()) app.dock?.setIcon(dockIcon);
      }
      const allowed = (permission: string) => permission === "clipboard-sanitized-write" || permission === "fullscreen";
      session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) =>
        callback(allowed(permission)),
      );
      session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed(permission));
      guardImageRequests(session.defaultSession.webRequest, pageUrl);

      const userData = app.getPath("userData");
      const secrets = createDesktopSecretStore(path.join(userData, "sessions.vault"), safeStorage, {
        allowPlaintextFallback: !app.isPackaged && process.env.JUKPO_ALLOW_PLAINTEXT_VAULT === "1",
      });
      const sql = createDesktopSqlDriver(path.join(userData, "jukpo.sqlite"));
      const attachmentsDir = path.join(userData, "attachments");
      const window = createWindow();
      const sendEvent = (event: WorkspaceEvent): void => {
        if (!window.isDestroyed()) {
          window.webContents.send("workspace.event", event);
        }
      };

      const preview = createPdfPreview({ rootDir: attachmentsDir, pageUrl: new URL("pdf-thumb.html", pageUrl).href });
      const client = await createAppClient({
        secrets,
        sql,
        attachments: createDesktopAttachmentStore(attachmentsDir),
        fetch: (url, init) => net.fetch(url, init),
        onWorkspaceEvent: sendEvent,
        onSpaceRemoved: (spaceId) => preview.removeSpace(spaceId),
      });
      const settleRenderer = guardClose(window);
      shutdown = async () => {
        await settleRenderer();
        await client.close();
      };

      const attachments = await createDesktopAttachments({
        client: client.attachments,
        preview,
        openedDir: path.join(userData, "opened"),
        window,
      });
      registerFileProtocol(session.defaultSession.protocol, attachments.sources);

      const bridge: IpcBridge = {
        servers: client.servers,
        accounts: client.accounts,
        ...client.workspace,
        attachments: attachments.bridge,
        clipboard: {
          readText: async () => clipboard.readText(),
        },
        files: {
          saveMarkdown: (suggestedName, markdown) => saveMarkdown(window, suggestedName, markdown),
        },
        web: {
          open: (url) => shell.openExternal(url),
        },
      };
      registerBridge(bridge, window);
      void window.loadURL(pageUrl);
    })
    .catch((error: unknown) => {
      console.error("Failed to start jukpo desktop shell:", error);
      app.exit(1);
    });
}
