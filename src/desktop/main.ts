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
import { checkArgs, DEVICE_METHOD_NAMES, MODELS_METHOD_NAMES, PORT_METHOD_NAMES, RECORD_METHOD_NAMES } from "./bridge";
import { clearTemp, createDeviceFiles, createRecordFiles, refusingRecordFiles } from "./files";
import { machine } from "./machine";
import { homedir } from "node:os";
import type { Completion } from "../core/port";
import { createModelsAdapter, type ModelsAdapter } from "./models/adapter";
import { resolvePlaces } from "./places";

app.setName("Jukpo");

const devUrl = process.env["ELECTRON_RENDERER_URL"];
const pagePath = join(__dirname, "../renderer/index.html");
const pageUrl = devUrl ?? pathToFileURL(pagePath).href;

/**
 * The diagnostics page (providers' states and a one-shot prompt box) is for
 * developers and the e2e test: only an unpackaged app, started with
 * JUKPO_DIAGNOSTICS=1, opens it. It is the page's query, so a packaged app's
 * window can never be told to show it.
 */
const diagnostics = !app.isPackaged && process.env["JUKPO_DIAGNOSTICS"] === "1";

/** True only for a call from the top frame of the app's own page (whatever its query). */
function isOwnPage(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame) return false;
  const url = frame.url.split(/[?#]/)[0] ?? "";
  return devUrl ? url.startsWith(devUrl.split(/[?#]/)[0] ?? devUrl) : url === pageUrl;
}

/** Replies under way, by the renderer's request id, so that `models:stop` can end one. */
const MOST_REPLIES = 8;
let models: ModelsAdapter | null = null;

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
  const adapter = createModelsAdapter({ device: places.device, home: homedir(), platform: process.platform, version: app.getVersion(), env: process.env });
  models = adapter;
  for (const m of MODELS_METHOD_NAMES.filter((name) => name !== "complete")) handlers[`models:${m}`] = adapter[m] as (...args: never[]) => unknown;
  for (const [channel, run] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isOwnPage(event)) throw new Error("EDENIED: not the app's own page");
      checkArgs(channel, args);
      return (run as (...a: unknown[]) => unknown)(...args);
    });
  }
  registerReplies(adapter);
}

/** `models:complete` and `models:stop`: a reply's pieces go back to the asking window as events tied to its request id. */
function registerReplies(adapter: ModelsAdapter): void {
  const running = new Map<string, Completion>();
  ipcMain.handle("models:complete", async (event, ...args: unknown[]) => {
    if (!isOwnPage(event)) throw new Error("EDENIED: not the app's own page");
    checkArgs("models:complete", args);
    const [id, request] = args as [string, Parameters<typeof adapter.complete>[0]];
    if (running.has(id)) throw new Error("INVALID: that request id is already in use");
    if (running.size >= MOST_REPLIES) throw new Error("FAILED: too many replies at once");
    const sender = event.sender;
    const reply = adapter.complete(request, (text) => {
      if (!sender.isDestroyed()) sender.send("models:text", id, text);
    });
    running.set(id, reply);
    sender.once("destroyed", () => reply.stop());
    try {
      return await reply.result;
    } finally {
      running.delete(id);
    }
  });
  ipcMain.handle("models:stop", (event, ...args: unknown[]) => {
    if (!isOwnPage(event)) throw new Error("EDENIED: not the app's own page");
    checkArgs("models:stop", args);
    running.get(args[0] as string)?.stop();
  });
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
  if (devUrl) void win.loadURL(diagnostics ? `${devUrl}?diagnostics` : devUrl);
  else void win.loadFile(pagePath, diagnostics ? { query: { diagnostics: "1" } } : {});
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

// No CLI process is left behind: every reply is stopped and every child killed at quit.
app.on("before-quit", () => models?.shutdown());

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
