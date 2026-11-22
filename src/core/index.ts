/**
 * The core's public face. The UI imports from here only. The core holds the
 * learning record and its rules (from E1 on) and reaches the outside world
 * only through the `Port` it is given.
 */
import { summariseHome, type HomeSummary } from "./home";
import type { Port } from "./port";

export interface Core {
  homeSummary(): Promise<HomeSummary>;
}

export function createCore(port: Port): Core {
  return { homeSummary: () => summariseHome(port) };
}

export type { HomeSummary } from "./home";
export type { Port, DirEntry } from "./port";
