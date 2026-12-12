import type { Bridge } from "../bridge";

declare global {
  interface Window {
    jukpo?: Bridge;
  }
}

export {};
