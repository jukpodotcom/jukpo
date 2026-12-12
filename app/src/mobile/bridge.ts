// In-process Capacitor Bridge wiring the shared client engine to native mobile storage and fetch.
import { isWebAddress, type Bridge } from "../bridge";
import { createAuthClient } from "../client/auth-client";
import type { HttpClient, SecretStore } from "../client/ports";
import { createMobileSecretStore } from "./secret-store";

export function createMobileBridge(
  secrets: SecretStore = createMobileSecretStore(),
  fetch: HttpClient = (url, init) => globalThis.fetch(url, init),
): Bridge {
  const client = createAuthClient({ secrets, fetch });
  return {
    servers: client.servers,
    accounts: client.accounts,
    clipboard: {
      readText: () => navigator.clipboard.readText(),
    },
    web: {
      open: async (url) => {
        if (!isWebAddress(url)) throw new TypeError("Only https:// links can be opened.");
        window.open(url, "_blank", "noopener,noreferrer");
      },
    },
  };
}
