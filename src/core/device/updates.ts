/**
 * Updating the app, as About says it: every status the updates port gives comes back as one line and what the buttons
 * may do. Hides the statuses themselves, and that a look that fails reads as a line, never as an error.
 */
import type { UpdateStatus, UpdatesOff, UpdatesPort } from "../port";

const OFF: Record<UpdatesOff, string> = {
  unpackaged: "this copy is running from source",
  unsigned: "this build is not signed",
  "linux-off": "updates are not switched on for this Linux build; install new versions by hand",
  "updater-missing": "the updater could not be loaded; please report this",
  "package-type": "this install type cannot update itself; use the AppImage, or install the new version by hand",
};

export interface UpdateLine {
  /** The sentence to show. */
  readonly text: string;
  /** Why updates are off, said under the row's title; null when they are not. */
  readonly help: string | null;
  /** Why "Check for updates" is disabled, or null when it can be pressed. */
  readonly checkDisabled: string | null;
  /** The version a restart would install, when there is one. */
  readonly restartTo: string | null;
  /** True while the status will change by itself, so the page should look again soon. */
  readonly moving: boolean;
}

function updateLine(status: UpdateStatus): UpdateLine {
  switch (status.state) {
    case "off": {
      const why = `Updates are off: ${OFF[status.why]}.`;
      return { text: "Updates are off in this build", help: why, checkDisabled: why, restartTo: null, moving: false };
    }
    case "idle":
      return {
        text: "Jukpo has not looked for updates yet",
        help: null,
        checkDisabled: null,
        restartTo: null,
        moving: false,
      };
    case "checking":
      return {
        text: "Looking for updates…",
        help: null,
        checkDisabled: "Already looking.",
        restartTo: null,
        moving: true,
      };
    case "current":
      return { text: "Jukpo is up to date", help: null, checkDisabled: null, restartTo: null, moving: false };
    case "downloading":
      return {
        text: `Downloading ${status.version}…`,
        help: null,
        checkDisabled: "An update is downloading.",
        restartTo: null,
        moving: true,
      };
    case "ready":
      return {
        text: `${status.version} is ready. It installs when Jukpo restarts`,
        help: null,
        checkDisabled: null,
        restartTo: status.version,
        moving: false,
      };
    case "failed":
      return {
        text: "Jukpo could not look for updates. Try again later",
        help: null,
        checkDisabled: null,
        restartTo: null,
        moving: false,
      };
  }
}

/** Updating the app, each status as its line. */
export interface Updates {
  /** How updating stands now. */
  status(): Promise<UpdateLine>;
  /** Looks for an update: `show` gets Looking for updates… at once, then how the look went, a failure included. */
  check(show: (line: UpdateLine) => void): void;
  /** Restarts into the downloaded version; does nothing unless one is ready. */
  restart(): Promise<void>;
}

export function createUpdates(port: UpdatesPort): Updates {
  return {
    status: async () => updateLine(await port.status()),
    check(show) {
      show(updateLine({ state: "checking" }));
      void port.check().then(
        (status) => show(updateLine(status)),
        () => show(updateLine({ state: "failed" })),
      );
    },
    restart: () => port.restart(),
  };
}
