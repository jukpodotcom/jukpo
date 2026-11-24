// Runs a command (the e2e or screens tests) so that its windows open on a virtual display on Linux when
// xvfb-run is installed, not on the desktop the developer is using. It wraps whenever a desktop session is
// there (CI=1 set by hand included); under CI's own xvfb-run there is none, so nothing is wrapped twice.
// JUKPO_E2E_VISIBLE=1 shows the windows; other systems run it as is.
import { spawnSync } from "node:child_process";

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("usage: node scripts/on-display.mjs <command> [args…]");
  process.exit(2);
}

const found = (program) => spawnSync("sh", ["-c", `command -v ${program}`], { stdio: "ignore" }).status === 0;
const desktop = Boolean(process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE);
const virtual = process.platform === "linux" && desktop && process.env.JUKPO_E2E_VISIBLE !== "1" && found("xvfb-run");

const env = { ...process.env };
if (virtual) {
  // Electron prefers Wayland when it is there; on the virtual display it must use X11.
  delete env.WAYLAND_DISPLAY;
  delete env.ELECTRON_OZONE_PLATFORM_HINT;
  delete env.XDG_SESSION_TYPE;
}
const run = virtual ? ["xvfb-run", ["-a", "-s", "-screen 0 1920x1080x24", command, ...args]] : [command, args];
const result = spawnSync(run[0], run[1], { stdio: "inherit", env, shell: process.platform === "win32" });
process.exit(result.status ?? 1);
