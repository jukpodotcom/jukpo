// In-process Capacitor Bridge wiring the shared client engine to native mobile storage and fetch.
import { isWebAddress, type Bridge, type WorkspaceBridge } from "../bridge";
import { createAuthClient } from "../client/auth-client";
import type { HttpClient, SecretStore } from "../client/ports";
import { createMobileSecretStore } from "./secret-store";

const unavailableMobileWorkspace = (): never => {
  throw new Error("Mobile workspace navigation lands in S2.7b.");
};

const mobileWorkspacePlaceholder: WorkspaceBridge = {
  catalog: async () => [],
  createSpace: async () => unavailableMobileWorkspace(),
  updateSpaceLook: async () => unavailableMobileWorkspace(),
  loadSpace: async () => unavailableMobileWorkspace(),
  createFolder: async () => unavailableMobileWorkspace(),
  renameFolder: async () => unavailableMobileWorkspace(),
  createNote: async () => unavailableMobileWorkspace(),
  moveItem: async () => unavailableMobileWorkspace(),
  setItemIcon: async () => unavailableMobileWorkspace(),
  deleteItem: async () => unavailableMobileWorkspace(),
};

export function createMobileBridge(
  secrets: SecretStore = createMobileSecretStore(),
  fetch: HttpClient = (url, init) => globalThis.fetch(url, init),
): Bridge {
  const client = createAuthClient({ secrets, fetch });
  return {
    servers: client.servers,
    accounts: client.accounts,
    workspace: mobileWorkspacePlaceholder,
    clipboard: {
      readText: () => navigator.clipboard.readText(),
    },
    web: {
      open: async (url) => {
        if (!isWebAddress(url)) throw new TypeError("Only https:// links can be opened.");
        window.open(url, "_blank", "noopener,noreferrer");
      },
    },
    onWorkspaceEvent: () => () => {},
  };
}
