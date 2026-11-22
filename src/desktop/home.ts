/**
 * Where the home folder is: JUKPO_HOME if set and non-empty, else `record/`
 * inside Electron's per-user data folder. Never `userData` itself: that holds
 * Chromium's own files (caches, cookies, logs), which must not look like the
 * learning record. (E1 may let the user pick another folder.)
 */
import { join } from "node:path";

export function homeFolder(env: NodeJS.ProcessEnv, userData: string): string {
  const fromEnv = env["JUKPO_HOME"];
  return fromEnv ? fromEnv : join(userData, "record");
}
