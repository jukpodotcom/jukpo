// Reactive per-Account directory cache hiding request ordering, refusal eviction, sibling projection, and polling.
import { untrack } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import type { AccountCatalog, Bridge, ServerDirectory } from "../bridge";
import { adminAccountFor, directoryForSibling, managesServer, type DirectoryState } from "./server-admin";

const directoryRefreshMs = 5_000;

export type ActingAccount = { readonly accountId: string; readonly serverAddress: string };
export type DirectoryActionTicket = ActingAccount & { readonly startedSeq: number };

export type SettingsDirectories = {
  readonly states: ReadonlyMap<string, DirectoryState>;
  readonly ready: ReadonlyMap<string, ServerDirectory>;
  load(entry: AccountCatalog): Promise<string | undefined>;
  beginAction(acting: ActingAccount): DirectoryActionTicket;
  apply(ticket: DirectoryActionTicket, next: ServerDirectory): void;
  applySelf(ticket: DirectoryActionTicket, next: ServerDirectory): void;
  refresh(acting: ActingAccount): Promise<string | undefined>;
  startPolling(getTargets: () => readonly AccountCatalog[]): () => void;
};

export function createSettingsDirectories(
  bridge: Pick<Bridge, "accounts">,
  getCatalog: () => readonly AccountCatalog[],
): SettingsDirectories {
  const states = new SvelteMap<string, DirectoryState>();
  const loadedKeys: Record<string, string> = {};
  const loadVersions: Record<string, number> = {};
  const serverVersions: Record<string, number> = {};
  const inFlight: Record<string, number> = {};
  let versionSeq = 0;

  const ready = $derived(
    new SvelteMap(
      [...states].flatMap(([accountId, state]) =>
        state.kind === "ready" ? [[accountId, state.directory] as const] : [],
      ),
    ),
  );

  const accountKey = (entry: AccountCatalog): string => `${entry.account.role}:${entry.connection}`;
  const syncFingerprint = $derived(
    getCatalog()
      .map((entry) => `${entry.accountId}:${accountKey(entry)}`)
      .join(" "),
  );

  function nextVersion(accountId: string): number {
    const version = ++versionSeq;
    loadVersions[accountId] = version;
    return version;
  }

  async function load(entry: AccountCatalog): Promise<string | undefined> {
    const version = nextVersion(entry.accountId);
    inFlight[entry.accountId] = (inFlight[entry.accountId] ?? 0) + 1;
    if (!states.has(entry.accountId)) {
      states.set(entry.accountId, { kind: "loading" });
    }
    const { serverAddress, username } = entry.account;
    try {
      const directory = await bridge.accounts.serverDirectory(serverAddress, username);
      if (loadVersions[entry.accountId] !== version) return undefined;
      serverVersions[serverAddress] = Math.max(serverVersions[serverAddress] ?? 0, version);
      states.set(entry.accountId, { kind: "ready", directory });
      return undefined;
    } catch (error: unknown) {
      if (loadVersions[entry.accountId] !== version) return undefined;
      const message = error instanceof Error ? error.message : String(error);
      const previous = states.get(entry.accountId);
      if (previous?.kind === "ready") {
        // Retain prior snapshot (including authoritative refusals and deleted deadlines) across transient failures.
        states.set(entry.accountId, { kind: "ready", directory: previous.directory, refreshError: message });
      } else {
        states.set(entry.accountId, { kind: "error", message });
      }
      return message;
    } finally {
      const remaining = (inFlight[entry.accountId] ?? 1) - 1;
      if (remaining <= 0) delete inFlight[entry.accountId];
      else inFlight[entry.accountId] = remaining;
    }
  }

  function replacementAdminFor(serverAddress: string, excludeAccountId: string): AccountCatalog | undefined {
    const entries = getCatalog().filter(
      (entry) => entry.account.serverAddress === serverAddress && entry.accountId !== excludeAccountId,
    );
    return adminAccountFor({ serverAddress, serverName: "", entries }, ready);
  }

  function beginAction(acting: ActingAccount): DirectoryActionTicket {
    return { ...acting, startedSeq: ++versionSeq };
  }

  function apply(ticket: DirectoryActionTicket, next: ServerDirectory): void {
    const acting = getCatalog().find((entry) => entry.accountId === ticket.accountId);
    if (acting === undefined || !managesServer(acting, ready)) {
      const replacement = replacementAdminFor(ticket.serverAddress, ticket.accountId);
      if (replacement !== undefined) void load(replacement);
      return;
    }
    if ((serverVersions[ticket.serverAddress] ?? 0) > ticket.startedSeq) {
      // A fresher /people response for this Server settled after this write started; refetch instead of reverting it.
      void load(acting);
      return;
    }
    const appliedVersion = nextVersion(acting.accountId);
    serverVersions[ticket.serverAddress] = Math.max(serverVersions[ticket.serverAddress] ?? 0, appliedVersion);
    states.set(acting.accountId, { kind: "ready", directory: next });
    if (next.kind !== "user") return;
    for (const sibling of getCatalog()) {
      if (sibling.accountId === acting.accountId || sibling.account.serverAddress !== acting.account.serverAddress) {
        continue;
      }
      nextVersion(sibling.accountId);
      const projected = directoryForSibling(next, sibling.account.username);
      if (projected === undefined) states.delete(sibling.accountId);
      else states.set(sibling.accountId, { kind: "ready", directory: projected });
    }
  }

  function applySelf(ticket: DirectoryActionTicket, next: ServerDirectory): void {
    const acting = getCatalog().find((entry) => entry.accountId === ticket.accountId);
    if (acting === undefined) return;
    if ((serverVersions[ticket.serverAddress] ?? 0) > ticket.startedSeq) {
      void load(acting);
      return;
    }
    const appliedVersion = nextVersion(acting.accountId);
    serverVersions[ticket.serverAddress] = Math.max(serverVersions[ticket.serverAddress] ?? 0, appliedVersion);
    states.set(acting.accountId, { kind: "ready", directory: next });
  }

  function refresh(target: ActingAccount): Promise<string | undefined> {
    const acting = getCatalog().find((entry) => entry.accountId === target.accountId);
    if (acting !== undefined && managesServer(acting, ready)) return load(acting);
    const replacement = replacementAdminFor(target.serverAddress, target.accountId);
    return replacement !== undefined ? load(replacement) : Promise.resolve(undefined);
  }

  $effect(() => {
    void syncFingerprint;
    untrack(() => {
      const catalog = getCatalog();
      for (const id of Object.keys(loadedKeys)) {
        if (!catalog.some((entry) => entry.accountId === id)) {
          delete loadedKeys[id];
          nextVersion(id);
          states.delete(id);
        }
      }
      for (const entry of catalog) {
        const key = accountKey(entry);
        const previousKey = loadedKeys[entry.accountId];
        if (previousKey === key) continue;
        loadedKeys[entry.accountId] = key;
        const [previousRole, previousConnection] = previousKey?.split(":") ?? [];
        const roleChanged = previousRole !== undefined && previousRole !== entry.account.role;
        const deletedChanged =
          previousConnection !== undefined && (previousConnection === "deleted") !== (entry.connection === "deleted");
        if (roleChanged || deletedChanged) states.delete(entry.accountId);
        if (previousKey === undefined || roleChanged || deletedChanged || entry.connection === "connected") {
          void load(entry);
        }
      }
    });
  });

  function startPolling(getTargets: () => readonly AccountCatalog[]): () => void {
    const timer = window.setInterval(() => {
      for (const target of getTargets()) {
        if (target.connection === "connected" && (inFlight[target.accountId] ?? 0) === 0) void load(target);
      }
    }, directoryRefreshMs);
    return () => window.clearInterval(timer);
  }

  return {
    get states() {
      return states;
    },
    get ready() {
      return ready;
    },
    load,
    beginAction,
    apply,
    applySelf,
    refresh,
    startPolling,
  };
}
