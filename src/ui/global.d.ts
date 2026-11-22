/// <reference types="vite/client" />
import type { Port } from "../core/port";

declare global {
  interface Window {
    /** The platform port, supplied by the preload. */
    readonly jukpo: Port;
  }
}
export {};
