// In-process Capacitor Bridge wiring the shared client engine to native mobile storage and fetch.
import type { Bridge } from "../bridge";
import { createAuthClient } from "../client/auth-client";
import type { HttpClient, SecretStore } from "../client/ports";
import { createMobileSecretStore } from "./secret-store";

export function createMobileBridge(
  secrets: SecretStore = createMobileSecretStore(),
  fetch: HttpClient = (url, init) => globalThis.fetch(url, init),
): Bridge {
  return createAuthClient({ secrets, fetch });
}
