/**
 * The desktop adapter's entry: Electron's main process. Opens the window,
 * answers the bridge's channels with the file adapter rooted at the home
 * folder. Everything else (rules, record) lives in the core, in the renderer.
 */
import { app, BrowserWindow, ipcMain } from "electron";
import { join } from "node:path";
import { createFiles } from "./files";
import { homeFolder } from "./home";
import { CHANNELS } from "./ipc";

app.setName("Jukpo");

function registerPort(): void {
  const files = createFiles(homeFolder(process.env, app.getPath("userData")));
  ipcMain.handle(CHANNELS.readText, (_e, path: string) => files.readText(path));
  ipcMain.handle(CHANNELS.writeText, (_e, path: string, text: string) => files.writeText(path, text));
  ipcMain.handle(CHANNELS.list, (_e, path: string) => files.list(path));
  ipcMain.handle(CHANNELS.remove, (_e, path: string) => files.remove(path));
  ipcMain.handle(CHANNELS.exists, (_e, path: string) => files.exists(path));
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
  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(__dirname, "../renderer/index.html"));
}

void app.whenReady().then(() => {
  registerPort();
  openWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
