/**
 * The updates port in the main process: decides whether this build may update
 * itself, and if it may, keeps the status of one updater (electron-updater
 * against the project's GitHub releases).
 *
 * Updates are off unless all of these hold, so a build that cannot update
 * safely never tries: it is packaged, its installer can replace itself (not a
 * .deb: only the AppImage on Linux), and the build says its system's update
 * trust is met (JUKPO_UPDATES; see `UpdatesHost.enabled`). The renderer can
 * ask for three fixed things and name nothing: where updates come from is the
 * updater's own configuration (written into the package at build time), and a
 * failure is reported as "failed" with no cause, which could carry a path or
 * an address.
 *
 * The updater arrives as `Updater`, loaded by the caller only when updates are
 * on, so the rules are tested with a fake and no Electron.
 */
import type { UpdateStatus, UpdatesOff, UpdatesPort } from "../core/port";

/** The part of electron-updater's `autoUpdater` used here. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: "update-available" | "update-downloaded", listener: (info: { version: string }) => void): unknown;
  on(event: "update-not-available" | "error", listener: () => void): unknown;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(): void;
}

export interface UpdatesHost {
  packaged: boolean;
  /**
   * Built with JUKPO_UPDATES=1 (electron.vite.config.ts). The release workflow sets it
   * when this system's update trust is met: macOS and Windows installers signed,
   * Linux when the owner switched it on. A statement the build makes, not something
   * the app can check: whoever builds with it set vouches for it.
   */
  enabled: boolean;
  platform: NodeJS.Platform;
  /** Set by the AppImage runtime; its absence on Linux means a .deb or an unpacked build. */
  appImage: boolean;
}

/** Why updating is off for this build, or null when it may be on. */
export function updatesOff(host: UpdatesHost): UpdatesOff | null {
  if (!host.packaged) return "unpackaged";
  if (host.platform === "linux" && !host.appImage) return "package-type";
  if (!host.enabled) return host.platform === "linux" ? "linux-off" : "unsigned";
  return null;
}

/** An updates port that is off, for a reason. */
export function offUpdates(why: UpdatesOff): UpdatesPort {
  const status: UpdateStatus = { state: "off", why };
  return { status: async () => status, check: async () => status, restart: async () => undefined };
}

/**
 * `beforeRestart` runs before the app quits to install (the main process ends
 * its children there). A look that is already under way is not started twice.
 */
export function createUpdates(updater: Updater, beforeRestart: () => Promise<void>): UpdatesPort {
  let status: UpdateStatus = { state: "idle" };
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on("update-available", (info) => (status = { state: "downloading", version: info.version }));
  updater.on("update-downloaded", (info) => (status = { state: "ready", version: info.version }));
  updater.on("update-not-available", () => (status = { state: "current" }));
  updater.on("error", () => (status = { state: "failed" }));
  let looking: Promise<void> | null = null;

  return {
    async status() {
      return status;
    },
    async check() {
      if (status.state === "downloading" || status.state === "ready") return status;
      looking ??= (async () => {
        status = { state: "checking" };
        try {
          await updater.checkForUpdates();
        } catch {
          status = { state: "failed" };
        } finally {
          looking = null;
        }
      })();
      await looking;
      return status;
    },
    async restart() {
      if (status.state !== "ready") return;
      await beforeRestart();
      updater.quitAndInstall();
    },
  };
}
