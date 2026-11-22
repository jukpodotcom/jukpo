/**
 * The desktop adapter's entry: Electron's main process. Opens the window,
 * answers the bridge's channels with the file adapter rooted at the home
 * folder, and locks the window down. Everything else (rules, record) lives in
 * the core, in the renderer.
 *
 * Trust: the renderer is treated as untrusted. It may call only the bridge's
 * methods, from the app's own page, with validated arguments; it cannot
 * navigate away, open windows, or hold any permission.
 */
import { app, BrowserWindow, ipcMain, session, type IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { channelOf, checkArgs, filesMethods } from "./bridge";
import { clearTemp, createFiles } from "./files";
import { homeFolder } from "./home";

app.setName("Jukpo");

const devUrl = process.env["ELECTRON_RENDERER_URL"];
const pagePath = join(__dirname, "../renderer/index.html");
const pageUrl = devUrl ?? pathToFileURL(pagePath).href;

/** True only for a call from the top frame of the app's own page. */
function isOwnPage(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame) return false;
  return devUrl ? frame.url.startsWith(devUrl) : frame.url === pageUrl;
}

async function registerPort(): Promise<void> {
  const home = homeFolder(process.env, app.getPath("userData"));
  await clearTemp(home);
  const files = createFiles(home);
  for (const method of filesMethods) {
    ipcMain.handle(channelOf(method), (event, ...args: unknown[]) => {
      if (!isOwnPage(event)) throw new Error("EDENIED: not the app's own page");
      checkArgs(method, args);
      return (files[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    });
  }
}

function lockDown(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  app.on("web-contents-created", (_e, contents) => {
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.on("will-attach-webview", (event) => event.preventDefault());
    // Links open in the system browser through a links port (E3), never from the renderer's own say-so.
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
  });
}

function openWindow(): void {
  const win = new BrowserWindow({
    title: "Jukpo",
    width: 960,
    height: 640,
    show: false,
    ...(app.isPackaged ? {} : { icon: join(__dirname, "../../build/icon.png") }), // packaged apps get theirs from the installer
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once("ready-to-show", () => win.show());
  win.setMenuBarVisibility(false);
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(pagePath);
}

void app.whenReady().then(async () => {
  lockDown();
  await registerPort();
  openWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
