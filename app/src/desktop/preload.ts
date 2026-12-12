// Sandboxed Electron preload script exposing the typed Bridge on window.jukpo.
import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../bridge";

type MethodCall<Fn> = Fn extends (...args: infer Args) => infer Result ? { args: Args; result: Result } : never;

function invoke<Group extends keyof Bridge, Verb extends keyof Bridge[Group] & string>(
  group: Group,
  verb: Verb,
  ...args: MethodCall<Bridge[Group][Verb]>["args"]
): MethodCall<Bridge[Group][Verb]>["result"] {
  return ipcRenderer.invoke(`${group}.${verb}`, ...args).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, ""));
  });
}

const bridge: Bridge = {
  servers: {
    lookUp: (origin) => invoke("servers", "lookUp", origin),
    checkSetupCode: (origin, setupCode) => invoke("servers", "checkSetupCode", origin, setupCode),
    setUp: (origin, setup) => invoke("servers", "setUp", origin, setup),
    logIn: (origin, username, password) => invoke("servers", "logIn", origin, username, password),
    reset: (origin, username, recoveryKey, password) =>
      invoke("servers", "reset", origin, username, recoveryKey, password),
    lookUpInvite: (origin, token) => invoke("servers", "lookUpInvite", origin, token),
    availability: (origin, token, username) => invoke("servers", "availability", origin, token, username),
    join: (origin, token, newcomer) => invoke("servers", "join", origin, token, newcomer),
  },
  accounts: {
    list: () => invoke("accounts", "list"),
    logOut: (origin, username) => invoke("accounts", "logOut", origin, username),
    unlock: (origin, username, password) => invoke("accounts", "unlock", origin, username, password),
    changePassword: (origin, username, currentPassword, newPassword) =>
      invoke("accounts", "changePassword", origin, username, currentPassword, newPassword),
    replaceRecoveryKey: (origin, username, password, words) =>
      invoke("accounts", "replaceRecoveryKey", origin, username, password, words),
    createInvite: (origin, username) => invoke("accounts", "createInvite", origin, username),
    revokeInvite: (origin, username, token) => invoke("accounts", "revokeInvite", origin, username, token),
  },
  clipboard: {
    readText: () => invoke("clipboard", "readText"),
  },
  web: {
    open: (url) => invoke("web", "open", url),
  },
};

contextBridge.exposeInMainWorld("jukpo", bridge);
