// Electron main process: single sandboxed window, strict IPC origin and argument guards, safeStorage, SQLite, net.fetch.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isInviteToken, isUsername, isUuid } from "@jukpo/core";
import {
  app,
  BrowserWindow,
  clipboard,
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
  isNewAttachment,
  isNewcomer,
  isNonEmptyBytes,
  isNonEmptyString,
  isNullableId,
  isNullableItemIcon,
  isOptionalNonEmptyString,
  isOptionalPositiveInteger,
  isOptionalRecentPageFilter,
  isOptionalSpaceLook,
  isOptionalString,
  isOrigin,
  isRecoveryWords,
  isServerSetup,
  isSpaceLookChange,
  isTreeItem,
  isWebAddress,
  type Bridge,
  type WorkspaceEvent,
} from "../bridge";
import { createAppClient } from "../client/app-client";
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
    },
    workspace: {
      catalog: () => bridge.workspace.catalog(),
      createSpace: (accountId, name, look) =>
        bridge.workspace.createSpace(
          parse(accountId, isNonEmptyString),
          parse(name, isString),
          parse(look, isOptionalSpaceLook),
        ),
      updateSpaceLook: (accountId, spaceId, change) =>
        bridge.workspace.updateSpaceLook(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(change, isSpaceLookChange),
        ),
      loadSpace: (spaceId) => bridge.workspace.loadSpace(parse(spaceId, isNonEmptyString)),
      loadNote: (spaceId, noteId) =>
        bridge.workspace.loadNote(parse(spaceId, isNonEmptyString), parse(noteId, isNonEmptyString)),
      linkedFrom: (spaceId, noteId) =>
        bridge.workspace.linkedFrom(parse(spaceId, isNonEmptyString), parse(noteId, isNonEmptyString)),
      listTasks: (spaceId) => bridge.workspace.listTasks(parse(spaceId, isNonEmptyString)),
      recentPages: (limit, filter) =>
        bridge.workspace.recentPages(
          parse(limit, isOptionalPositiveInteger),
          parse(filter, isOptionalRecentPageFilter),
        ),
      search: (spaceId, query, limit, folderId) =>
        bridge.workspace.search(
          parse(spaceId, isNonEmptyString),
          parse(query, isString),
          parse(limit, isOptionalPositiveInteger),
          parse(folderId, isOptionalNonEmptyString),
        ),
      createFolder: (accountId, spaceId, parentId, name) =>
        bridge.workspace.createFolder(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(parentId, isNullableId),
          parse(name, isString),
        ),
      renameFolder: (accountId, spaceId, folderId, name) =>
        bridge.workspace.renameFolder(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(folderId, isNonEmptyString),
          parse(name, isString),
        ),
      createNote: (accountId, spaceId, parentId, title) =>
        bridge.workspace.createNote(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(parentId, isNullableId),
          parse(title, isOptionalString),
        ),
      saveNoteUpdate: (accountId, spaceId, noteId, update) =>
        bridge.workspace.saveNoteUpdate(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(noteId, isNonEmptyString),
          parse(update, isNonEmptyBytes),
        ),
      moveItem: (accountId, spaceId, item, parentId) =>
        bridge.workspace.moveItem(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(item, isTreeItem),
          parse(parentId, isNullableId),
        ),
      setItemIcon: (accountId, spaceId, item, icon) =>
        bridge.workspace.setItemIcon(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(item, isTreeItem),
          parse(icon, isNullableItemIcon),
        ),
      deleteItem: (accountId, spaceId, item) =>
        bridge.workspace.deleteItem(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(item, isTreeItem),
        ),
      listTrash: (spaceId) => bridge.workspace.listTrash(parse(spaceId, isNonEmptyString)),
      listPropertyKeys: (spaceId) => bridge.workspace.listPropertyKeys(parse(spaceId, isNonEmptyString)),
      listTags: (spaceId, excludeNoteId) =>
        bridge.workspace.listTags(
          parse(spaceId, isNonEmptyString),
          excludeNoteId === undefined ? undefined : parse(excludeNoteId, isNonEmptyString),
        ),
      restoreItem: (accountId, spaceId, item) =>
        bridge.workspace.restoreItem(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(item, isTreeItem),
        ),
      eraseItem: (accountId, spaceId, item) =>
        bridge.workspace.eraseItem(
          parse(accountId, isNonEmptyString),
          parse(spaceId, isNonEmptyString),
          parse(item, isTreeItem),
        ),
      emptyTrash: (accountId, spaceId) =>
        bridge.workspace.emptyTrash(parse(accountId, isNonEmptyString), parse(spaceId, isNonEmptyString)),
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
        workspace: client.workspace,
        attachments: attachments.bridge,
        clipboard: {
          readText: async () => clipboard.readText(),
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
