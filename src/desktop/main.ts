/**
 * The desktop adapter's entry: Electron's main process. Opens the window,
 * answers the bridge's channels with file adapters rooted at the record and
 * device folders, and locks the window down. Everything else (rules, record) lives in
 * the core, in the renderer.
 *
 * Trust: the renderer is treated as untrusted. It may call only the bridge's
 * methods, from the app's own page, with validated arguments; it cannot
 * navigate away, open windows, or hold any permission.
 */
import { app, BrowserWindow, ipcMain, session, type IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkArgs, DEVICE_METHOD_NAMES, PORT_METHOD_NAMES, RECORD_METHOD_NAMES } from "./bridge";
import { clearTemp, createDeviceFiles, createRecordFiles, refusingRecordFiles } from "./files";
import { machine } from "./machine";
import { homedir } from "node:os";
import { resolvePlaces } from "./places";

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

/**
 * What the renderer may reach in the device folder: not Chromium's files, not
 * the adapter's secrets, and not settings.json, which says where the record is
 * (only the adapter changes that, so the renderer cannot redirect the record).
 */
const DEVICE_VISIBLE = ["device.json", "sidebar.json", "rules.json", "drafts", "cache", "orphans", "damaged"];

async function registerPort(): Promise<void> {
  const places = await resolvePlaces({ env: process.env, platform: process.platform, home: homedir(), userData: app.getPath("userData") });
  if (places.notice) console.warn(places.notice);
  // If the record cannot be opened (a chosen folder is missing, settings are damaged), it is refused, never replaced by an empty one.
  if (!places.problem) await clearTemp(places.record);
  await clearTemp(places.device);
  const record = places.problem ? refusingRecordFiles(places.problem.code, places.problem.message) : createRecordFiles(places.record);
  const device = createDeviceFiles(places.device, { visible: DEVICE_VISIBLE });
  const handlers: Record<string, (...args: never[]) => unknown> = {};
  for (const m of RECORD_METHOD_NAMES) handlers[`record:${m}`] = record[m] as (...args: never[]) => unknown;
  for (const m of DEVICE_METHOD_NAMES) handlers[`device:${m}`] = device[m] as (...args: never[]) => unknown;
  const own: Record<(typeof PORT_METHOD_NAMES)[number], () => Promise<string>> = { machine };
  for (const m of PORT_METHOD_NAMES) handlers[`port:${m}`] = own[m];
  for (const [channel, run] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isOwnPage(event)) throw new Error("EDENIED: not the app's own page");
      checkArgs(channel, args);
      return (run as (...a: unknown[]) => unknown)(...args);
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

// One instance per user: two would both append to this device's logs and share one device id, which is
// what the clone check exists to catch. A second launch only brings the first one forward.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  void app.whenReady().then(async () => {
    lockDown();
    await registerPort();
    openWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) openWindow();
    });
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
