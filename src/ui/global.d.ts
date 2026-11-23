/// <reference types="vite/client" />
import type { Port } from "../core/port";

declare global {
  interface Window {
    /** The platform port, supplied by the preload. */
    readonly jukpo: Port;
  }
}
export {};

declare module "*.png" {
  const url: string;
  export default url;
}

declare module "lucide-static/icon-nodes.json" {
  const nodes: Record<string, [string, Record<string, string>][]>;
  export default nodes;
}
