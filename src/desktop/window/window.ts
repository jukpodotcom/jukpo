/**
 * The window/ folder is the window: this module makes it and wires to it what it
 * does once made: its remembered size and place (window-state), the buttons of a
 * frameless window (window-controls), saving before it closes (closing) and its
 * right-click menu (context-menu), with its entries for asking about the selection when the page says it may be.
 *
 * Hides: how the window is made (locked down: context isolation, no Node, the
 * sandbox), that it opens as it was left within the screens there are now (and is
 * given a place only on a platform that lets an app place windows), that it never
 * flashes at its normal size before being maximised, and the window's own sections
 * of the bridge: the close hand-over, the five button operations and the menu's one,
 * answered (through the bridge's server) only for this window's own top frame and
 * removed when it is gone.
 *
 * What a caller gives: everything decided elsewhere. main.ts, the composition
 * root, says which page to load and where the preload and icon are, the server that
 * answers the bridge (which knows who counts as the app's own page), and whether a
 * quit is under way.
 */
import { app, BrowserWindow, Menu, screen } from "electron";
import { ABOUT_SELECTION } from "../../core/tutor";
import { ABOUT_SELECTION_CHOSEN, CLOSE_ASK, CLOSE_DONE, MAXIMIZED } from "../bridge";
import type { Server } from "../serve";
import { createClosing } from "./closing";
import { contextMenuFor } from "./context-menu";
import { createWindowControls } from "./window-controls";
import { canPlaceWindows, startFrom, watchWindow, WINDOW_FILE } from "./window-state";

export interface WindowOptions {
  /** The frame chosen once at start (window-controls.ts's `frameFor`). */
  readonly frame: "system" | "own";
  /** The device folder's files, where the window's last size, place and state are kept (window-state.ts). */
  readonly memory: {
    readText(path: string): Promise<string | null>;
    writeText(path: string, text: string): Promise<void>;
  };
  /** The preload script's path. */
  readonly preload: string;
  /** The window's icon, or null where the installer gives it one. */
  readonly icon: string | null;
  /** The page to load: the dev server's address, or the built file with its query. */
  readonly page: { readonly url: string } | { readonly file: string; readonly query?: Record<string, string> };
  /** What answers the bridge: the window's sections are served through it, for this window alone. */
  readonly server: Server;
  /** Whether a quit has begun: a window closed for it asks for the quit again when it is gone. */
  quitting(): boolean;
}

export async function openWindow({
  frame,
  memory,
  preload,
  icon,
  page,
  server,
  quitting,
}: WindowOptions): Promise<void> {
  const area = (d: Electron.Display) => d.workArea;
  const primary = screen.getPrimaryDisplay();
  const screens = [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map(area);
  const placeable = canPlaceWindows(process.platform, process.env, app.commandLine.getSwitchValue("ozone-platform"));
  const start = startFrom(await memory.readText(WINDOW_FILE).catch(() => null), screens, placeable);
  const win = new BrowserWindow({
    // "Jukpo's own" (Linux only, chosen in Settings): no system frame; the app's top bar is the drag region and draws
    // the buttons.
    ...(frame === "own" ? { frame: false } : {}),
    title: "Jukpo",
    width: start.width,
    height: start.height,
    ...(start.at ? { x: start.at.x, y: start.at.y } : {}),
    show: false,
    ...(icon !== null ? { icon } : {}),
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Maximised or full screen before it is shown, so it never flashes at its normal size.
  if (start.maximized) win.maximize();
  if (start.fullscreen) win.setFullScreen(true);
  win.once("ready-to-show", () => win.show());
  // Writes begun and not yet finished: a close waits for them, or a quit would drop the size just saved.
  const writing = new Set<Promise<void>>();
  const watch = watchWindow(
    win,
    {
      write: (text) => {
        const w = memory
          .writeText(WINDOW_FILE, text)
          .catch(() => undefined)
          .finally(() => writing.delete(w));
        writing.add(w);
      },
      later: (run, ms) => void setTimeout(run, ms),
    },
    start.maximized || start.fullscreen
      ? { x: start.at?.x ?? 0, y: start.at?.y ?? 0, width: start.width, height: start.height }
      : null,
  );
  const changed = () => watch.changed();
  win.on("resize", changed);
  win.on("move", changed);
  win.on("maximize", changed);
  win.on("unmaximize", changed);
  win.on("enter-full-screen", changed);
  win.on("leave-full-screen", changed);
  win.on("minimize", changed);
  win.on("restore", changed);
  win.on("close", () => watch.closing());
  // Before the window goes, the renderer saves what was typed (closing.ts).
  const closing = createClosing({
    ask: () => win.webContents.send(CLOSE_ASK),
    closeWindow: () => {
      if (!win.isDestroyed()) win.close();
    },
    quitApp: () => app.quit(),
    quitting,
    unreachable: () => win.webContents.isLoading() || win.webContents.isDestroyed(),
    later: (run, ms) => void setTimeout(run, ms),
    settled: () => Promise.all(writing).then(() => undefined),
  });
  win.on("close", (event) => closing.onClose(event));
  const own = win.webContents;
  const unhear = server.heard(CLOSE_DONE, () => closing.done(), own);
  win.setMenuBarVisibility(false);
  // The buttons of a window with no system frame: five fixed operations, from this window's own top frame only.
  const unserveWindow = server.serve("window", { calls: createWindowControls(win, frame) }, own);
  // Whether the page's selection may be asked about, which the right-click menu reads: one boolean, from the same frame
  // only.
  let askable = false;
  const unserveMenu = server.serve("menu", { calls: { askable: async (on) => void (askable = on) } }, own);
  const tellMaximized = () => !win.isDestroyed() && win.webContents.send(MAXIMIZED, win.isMaximized());
  win.on("maximize", tellMaximized);
  win.on("unmaximize", tellMaximized);
  win.on("closed", () => {
    unhear();
    unserveWindow();
    unserveMenu();
  });
  // Electron draws no right-click menu of its own; this is the one it gets (context-menu.ts says what it holds).
  win.webContents.on("context-menu", (_event, params) => {
    const entries = contextMenuFor(params, askable);
    if (entries.length === 0) return;
    const menu = Menu.buildFromTemplate(
      entries.map((e): Electron.MenuItemConstructorOptions => {
        if (e.kind === "separator") return { type: "separator" };
        if (e.kind === "role") return { role: e.role, enabled: e.enabled };
        if (e.kind === "suggestion") return { label: e.word, click: () => win.webContents.replaceMisspelling(e.word) };
        if (e.kind === "about")
          return {
            label: ABOUT_SELECTION[e.what],
            click: () => !win.isDestroyed() && win.webContents.send(ABOUT_SELECTION_CHOSEN, e.what),
          };
        return {
          label: "Add to dictionary",
          click: () => win.webContents.session.addWordToSpellCheckerDictionary(e.word),
        };
      }),
    );
    menu.popup({ window: win });
  });
  if ("url" in page) void win.loadURL(page.url);
  else void win.loadFile(page.file, page.query ? { query: page.query } : {});
}
