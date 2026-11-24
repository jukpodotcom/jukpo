/**
 * The desktop adapter's entry: Electron's main process. Opens the window,
 * answers the bridge's channels with file adapters rooted at the record and
 * device folders, and locks the window down. Everything else (rules, record) lives in
 * the core, in the renderer. It is the composition root: the parts it wires
 * live in `bridge.ts` (what crosses), `files/` (the two folders), `window/`
 * (what the window does once made), `models/` (the providers and replies),
 * `shell.ts`, `updates.ts` and `machine.ts`.
 *
 * Trust: the renderer is treated as untrusted. It may call only the bridge's
 * methods, from the app's own page, with validated arguments; it cannot
 * navigate away, open windows, or hold any permission.
 */
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen, session, shell, type IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { CLOSE_ASK, CLOSE_DONE, MAXIMIZED, WINDOW_METHOD_NAMES, checkArgs, DEVICE_METHOD_NAMES, MODELS_METHOD_NAMES, PORT_METHOD_NAMES, RECORD_METHOD_NAMES, SHELL_METHOD_NAMES, UPDATES_METHOD_NAMES } from "./bridge";
import { clearTemp, createDeviceFiles, createRecordFiles, refusingRecordFiles } from "./files/files";
import { machine } from "./machine";
import { homedir } from "node:os";
import type { CompleteRequest } from "../core/port";
import { DEVICE_FILES, DEVICE_VISIBLE } from "../core/device/device-files";
import { createReplies } from "./models/replies";
import { createModelsAdapter, type ModelsAdapter } from "./models/adapter";
import { createClosing } from "./window/closing";
import { canPlaceWindows, startFrom, watchWindow, WINDOW_FILE } from "./window/window-state";
import { createWindowControls, frameFor } from "./window/window-controls";
import { readFile } from "node:fs/promises";
import { contextMenuFor } from "./window/context-menu";
import { resolvePlaces } from "./files/places";
import { createShell } from "./shell";
import { createUpdates, offUpdates, updatesOff, type Updater } from "./updates";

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

let models: ModelsAdapter | null = null;

/**
 * What the renderer may reach in the device folder is the core's own list
 * (DEVICE_VISIBLE): not Chromium's files, not the adapter's secrets, and not
 * settings.json, which says where the record is (only the adapter changes that,
 * so the renderer cannot redirect the record).
 */

/** Returns the device folder, where the window finds the learner's choice of frame before it is made. */
async function registerPort(): Promise<string> {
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
  const adapter = createModelsAdapter({ device: places.device, home: homedir(), platform: process.platform, version: app.getVersion(), env: process.env, log: (line) => console.info(line) });
  models = adapter;
  for (const m of MODELS_METHOD_NAMES.filter((name) => name !== "complete")) handlers[`models:${m}`] = adapter[m] as (...args: never[]) => unknown;
  const theShell = createShell({
    version: app.getVersion(),
    platform: process.platform,
    device: places.device,
    record: places.record,
    problem: places.problem,
    notice: places.notice,
    fixedBy: process.env["JUKPO_HOME"] ? "JUKPO_HOME" : null,
    clipboardWrite: (text) => clipboard.writeText(text),
    openExternal: (url) => shell.openExternal(url),
    openPath: async (path) => {
      if ((await shell.openPath(path)) !== "") throw new Error("EOPEN: the folder could not be opened");
    },
    pickFolder: async (title) => {
      const win = BrowserWindow.getAllWindows()[0];
      const options = { title, properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
      const answer = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      return answer.canceled ? null : (answer.filePaths[0] ?? null);
    },
  });
  for (const m of SHELL_METHOD_NAMES) handlers[`shell:${m}`] = theShell[m] as (...args: never[]) => unknown;
  const updates = await createUpdatesPort(adapter);
  for (const m of UPDATES_METHOD_NAMES) handlers[`updates:${m}`] = updates[m] as (...args: never[]) => unknown;
  for (const [channel, run] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isOwnPage(event)) throw new Error("EDENIED: not the app's own page");
      checkArgs(channel, args);
      return (run as (...a: unknown[]) => unknown)(...args);
    });
  }
  registerReplies(adapter);
  return places.device;
}

/**
 * Updating, off unless this build may (see updates.ts). The updater library is
 * loaded only then; it looks once, a little after start, and the learner can
 * look again from About.
 */
async function createUpdatesPort(adapter: ModelsAdapter) {
  const host = { packaged: app.isPackaged, enabled: __JUKPO_UPDATES__, platform: process.platform, appImage: Boolean(process.env["APPIMAGE"]) };
  const why = updatesOff(host);
  if (why) {
    console.warn(`updates are off: ${why}`);
    return offUpdates(why);
  }
  const loaded = (await import("electron-updater")) as unknown as { autoUpdater?: Updater; default?: { autoUpdater: Updater } };
  const updater = loaded.autoUpdater ?? loaded.default?.autoUpdater;
  if (!updater) return offUpdates("updater-missing");
  const updates = createUpdates(updater, async () => {
    await adapter.shutdown();
    shutDown = true;
  });
  setTimeout(() => void updates.check(), 15_000);
  return updates;
}

/** `models:complete` and `models:stop`; see replies.ts. */
function registerReplies(adapter: ModelsAdapter): void {
  const replies = createReplies(adapter);
  ipcMain.handle("models:complete", (event, ...args: unknown[]) => {
    if (!isOwnPage(event)) throw new Error("EDENIED: not the app's own page");
    checkArgs("models:complete", args);
    return replies.start(event.sender, args[0] as string, args[1] as CompleteRequest);
  });
  ipcMain.handle("models:stop", (event, ...args: unknown[]) => {
    if (!isOwnPage(event)) throw new Error("EDENIED: not the app's own page");
    checkArgs("models:stop", args);
    replies.stop(event.sender, args[0] as string);
  });
}

function lockDown(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  app.on("web-contents-created", (_e, contents) => {
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.on("will-attach-webview", (event) => event.preventDefault());
    // No new window, ever: the only addresses opened are the shell port's fixed ones (an install guide by
    // provider id, in the system browser), never one the renderer chose.
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
  });
}

/** Set when a quit begins (Cmd+Q, Quit): a window closed for it asks for the quit again when it is gone. */
let quitting = false;

/**
 * `memory` is the device folder's files, where the window's last size, place and state are kept (window-state.ts); the window
 * opens as it was left, within the screens there are now, and only a platform that lets an app place windows is given a place.
 */
async function openWindow(frame: "system" | "own", memory: { readText(path: string): Promise<string | null>; writeText(path: string, text: string): Promise<void> }): Promise<void> {
  const area = (d: Electron.Display) => d.workArea;
  const primary = screen.getPrimaryDisplay();
  const screens = [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map(area);
  const placeable = canPlaceWindows(process.platform, process.env, app.commandLine.getSwitchValue("ozone-platform"));
  const start = startFrom(await memory.readText(WINDOW_FILE).catch(() => null), screens, placeable);
  const win = new BrowserWindow({
    // "Jukpo's own" (Linux only, chosen in Settings): no system frame; the app's top bar is the drag region and draws the buttons.
    ...(frame === "own" ? { frame: false } : {}),
    title: "Jukpo",
    width: start.width,
    height: start.height,
    ...(start.at ? { x: start.at.x, y: start.at.y } : {}),
    show: false,
    ...(app.isPackaged ? {} : { icon: join(__dirname, "../../build/icon.png") }), // packaged apps get theirs from the installer
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Maximised or full screen before it is shown, so it never flashes at its normal size.
  if (start.maximized) win.maximize();
  if (start.fullscreen) win.setFullScreen(true);
  win.once("ready-to-show", () => win.show());
  const watch = watchWindow(win, { write: (text) => void memory.writeText(WINDOW_FILE, text).catch(() => undefined), later: (run, ms) => void setTimeout(run, ms) }, start.maximized || start.fullscreen ? { x: start.at?.x ?? 0, y: start.at?.y ?? 0, width: start.width, height: start.height } : null);
  for (const event of ["resize", "move", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "minimize", "restore"] as const) win.on(event as "resize", () => watch.changed());
  win.on("close", () => watch.closing());
  // Before the window goes, the renderer saves what was typed (closing.ts).
  const closing = createClosing({
    ask: () => win.webContents.send(CLOSE_ASK),
    closeWindow: () => {
      if (!win.isDestroyed()) win.close();
    },
    quitApp: () => app.quit(),
    quitting: () => quitting,
    unreachable: () => win.webContents.isLoading() || win.webContents.isDestroyed(),
    later: (run, ms) => void setTimeout(run, ms),
  });
  win.on("close", (event) => closing.onClose(event));
  ipcMain.on(CLOSE_DONE, (event) => {
    if (event.sender === win.webContents && isOwnPage(event as unknown as IpcMainInvokeEvent)) closing.done();
  });
  win.setMenuBarVisibility(false);
  // The buttons of a window with no system frame: four fixed operations, from this window's own top frame only.
  const controls = createWindowControls(win, frame);
  for (const m of WINDOW_METHOD_NAMES) {
    ipcMain.handle(`window:${m}`, (event, ...args: unknown[]) => {
      if (!isOwnPage(event) || event.sender !== win.webContents) throw new Error("EDENIED: not the app's own page");
      checkArgs(`window:${m}`, args);
      return controls[m]();
    });
  }
  const tellMaximized = () => !win.isDestroyed() && win.webContents.send(MAXIMIZED, win.isMaximized());
  win.on("maximize", tellMaximized);
  win.on("unmaximize", tellMaximized);
  win.on("closed", () => {
    for (const m of WINDOW_METHOD_NAMES) ipcMain.removeHandler(`window:${m}`);
  });
  // Electron draws no right-click menu of its own; this is the one it gets (context-menu.ts says what it holds).
  win.webContents.on("context-menu", (_event, params) => {
    const entries = contextMenuFor(params);
    if (entries.length === 0) return;
    const menu = Menu.buildFromTemplate(
      entries.map((e): Electron.MenuItemConstructorOptions => {
        if (e.kind === "separator") return { type: "separator" };
        if (e.kind === "role") return { role: e.role, enabled: e.enabled };
        if (e.kind === "suggestion") return { label: e.word, click: () => win.webContents.replaceMisspelling(e.word) };
        return { label: "Add to dictionary", click: () => win.webContents.session.addWordToSpellCheckerDictionary(e.word) };
      }),
    );
    menu.popup({ window: win });
  });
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
    const device = await registerPort();
    // Made once: a change of the choice applies at the next start.
    const frame = frameFor(process.platform, await readFile(join(device, DEVICE_FILES.appearance), "utf8").catch(() => null));
    const memory = createDeviceFiles(device);
    await openWindow(frame, memory);
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) void openWindow(frame, memory);
    });
  });
}

// No CLI process is left behind: every reply is stopped and every child killed at quit.
let shutDown = false;
app.on("before-quit", (event) => {
  quitting = true;
  if (shutDown || !models) return;
  event.preventDefault();
  void models.shutdown().finally(() => {
    shutDown = true;
    app.quit();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
