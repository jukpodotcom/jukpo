// Electron main process: single sandboxed window, strict IPC origin and argument guards, safeStorage, net.fetch.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isInviteToken, isUsername } from "@jukpo/core";
import { app, BrowserWindow, clipboard, ipcMain, net, safeStorage, session, shell, type WebContents } from "electron";
import { isNewcomer, isOrigin, isRecoveryWords, isServerSetup, isWebAddress, type Bridge } from "../bridge";
import { createAuthClient } from "../client/auth-client";
import { createDesktopSecretStore } from "./secret-store";

const devServer = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const pageUrl = new URL(devServer ?? pathToFileURL(path.join(import.meta.dirname, "../renderer/index.html"))).href;

type Untrusted<Args extends unknown[]> = { [Index in keyof Args]: unknown };

type Handlers = {
  [Group in keyof Bridge]: {
    [Verb in keyof Bridge[Group]]: Bridge[Group][Verb] extends (...args: infer Args) => infer Result
      ? (...args: Untrusted<Args>) => Result
      : never;
  };
};

function registerBridge(bridge: Bridge, window: BrowserWindow): void {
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
    webPreferences: {
      preload: path.join(import.meta.dirname, "../preload/index.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("web-contents-created", (_event, contents) => lockDown(contents));

  app
    .whenReady()
    .then(() => {
      const allowed = (permission: string) => permission === "clipboard-sanitized-write" || permission === "fullscreen";
      session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) =>
        callback(allowed(permission)),
      );
      session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed(permission));

      const secrets = createDesktopSecretStore(path.join(app.getPath("userData"), "sessions.vault"), safeStorage, {
        allowPlaintextFallback: !app.isPackaged && process.env.JUKPO_ALLOW_PLAINTEXT_VAULT === "1",
      });
      const client = createAuthClient({ secrets, fetch: (url, init) => net.fetch(url, init) });
      const bridge: Bridge = {
        servers: client.servers,
        accounts: client.accounts,
        clipboard: {
          readText: async () => clipboard.readText(),
        },
        web: {
          open: (url) => shell.openExternal(url),
        },
      };
      const window = createWindow();
      registerBridge(bridge, window);
      void window.loadURL(pageUrl);
    })
    .catch((error: unknown) => {
      console.error("Failed to start jukpo desktop shell:", error);
      app.exit(1);
    });
}
