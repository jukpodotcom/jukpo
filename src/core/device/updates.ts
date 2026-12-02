/**
 * What About says about updating, as words: one status in, one line and what
 * the buttons may do out. The rules live here so the page only draws them and a
 * test can read every sentence. Hides nothing of the platform: the status
 * arrives already decided by the main process.
 */
import type { UpdateStatus, UpdatesOff } from "../port";

const OFF: Record<UpdatesOff, string> = {
  unpackaged: "this copy is running from source",
  unsigned: "this build is not signed",
  "linux-off": "updates are not switched on for this Linux build; install new versions by hand",
  "updater-missing": "the updater could not be loaded; please report this",
  "package-type": "this install type cannot update itself; use the AppImage, or install the new version by hand",
};

interface UpdateLine {
  /** The sentence to show. */
  readonly text: string;
  /** Why "Check for updates" is disabled, or null when it can be pressed. */
  readonly checkDisabled: string | null;
  /** The version a restart would install, when there is one. */
  readonly restartTo: string | null;
  /**
   * True while the status will change by itself (a look or a download is under way), so the page should look again
   * soon.
   */
  readonly moving: boolean;
}

export function updateLine(status: UpdateStatus): UpdateLine {
  switch (status.state) {
    case "off":
      return {
        text: "Updates are off in this build",
        checkDisabled: `Updates are off: ${OFF[status.why]}.`,
        restartTo: null,
        moving: false,
      };
    case "idle":
      return { text: "Jukpo has not looked for updates yet", checkDisabled: null, restartTo: null, moving: false };
    case "checking":
      return { text: "Looking for updates…", checkDisabled: "Already looking.", restartTo: null, moving: true };
    case "current":
      return { text: "Jukpo is up to date", checkDisabled: null, restartTo: null, moving: false };
    case "downloading":
      return {
        text: `Downloading ${status.version}…`,
        checkDisabled: "An update is downloading.",
        restartTo: null,
        moving: true,
      };
    case "ready":
      return {
        text: `${status.version} is ready. It installs when Jukpo restarts`,
        checkDisabled: null,
        restartTo: status.version,
        moving: false,
      };
    case "failed":
      return {
        text: "Jukpo could not look for updates. Try again later",
        checkDisabled: null,
        restartTo: null,
        moving: false,
      };
  }
}
