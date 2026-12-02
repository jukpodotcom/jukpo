/**
 * What every capture of a screen shares: the two themes it is taken in (the colour scheme the window is told, and the
 * theme's name in the file), and the size and scale the window is drawn at, so pictures from different specs compare.
 */
import type { ElectronApplication, Page } from "@playwright/test";

/** Graphite is the dark scheme and Paper the light one; a capture is taken in each, in this order. */
export const THEMES = [
  ["dark", "graphite"],
  ["light", "paper"],
] as const;

/**
 * The window at 1440×900 (unless told otherwise), drawn at 1.165 scale for the capture only: the app itself is never
 * zoomed.
 */
export async function scaled(app: ElectronApplication, win: Page, width = 1440, height = 900) {
  await win.setViewportSize({ width, height });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(1.165));
}
