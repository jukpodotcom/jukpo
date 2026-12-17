<!-- Unified Desktop Settings: signed-in Accounts grouped by Server and ManageServer for Admins. -->
<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import { initialOf, type Account, type AccountCatalog, type Bridge, type ServerDirectory } from "../../bridge";
  import { rememberOpener, scheduleFocusReturn } from "../focus-return";
  import { describeConnection } from "../format";
  import {
    adminAccountFor,
    formatShortDate,
    groupCatalogByServer,
    managesServer,
    personDisplayName,
    resolveSettingsTab,
    type DirectoryState,
    type SettingsTab,
  } from "../server-admin";
  import Icon from "./Icon.svelte";
  import ManageServer from "./ManageServer.svelte";

  let {
    bridge,
    catalog,
    initial,
    onaccountschange,
    onadd,
    onclose,
  }: {
    bridge: Pick<Bridge, "accounts">;
    catalog: readonly AccountCatalog[];
    initial: SettingsTab | undefined;
    onaccountschange: (next: Account[]) => void;
    onadd: () => void;
    onclose: () => void;
  } = $props();

  let selectedTab = $state.raw<SettingsTab | undefined>(undefined);
  const requestedTab = $derived(selectedTab ?? initial);
  const directoryStates = new SvelteMap<string, DirectoryState>();
  const loadedKeys: Record<string, string> = {};
  const loadVersions: Record<string, number> = {};
  let busy = $state(false);
  let problem = $state<string>();
  let dialogEl = $state<HTMLDivElement>();
  const previous = document.activeElement;

  const directories = $derived(
    new SvelteMap(
      [...directoryStates].flatMap(([accountId, state]) =>
        state.kind === "ready" ? [[accountId, state.directory] as const] : [],
      ),
    ),
  );
  const groups = $derived(groupCatalogByServer(catalog));
  const shown = $derived(resolveSettingsTab(requestedTab, catalog, directories));
  const shownEntry = $derived(
    shown?.kind === "account" ? catalog.find((entry) => entry.accountId === shown.accountId) : undefined,
  );
  const shownGroup = $derived(
    shown?.kind === "server" ? groups.find((group) => group.serverAddress === shown.serverAddress) : undefined,
  );
  const shownAdmin = $derived(shownGroup === undefined ? undefined : adminAccountFor(shownGroup, directories));
  const lostServer = $derived.by(() => {
    if (requestedTab?.kind !== "server" || shown?.kind === "server") return undefined;
    return groups.find((group) => group.serverAddress === requestedTab.serverAddress)?.serverName;
  });
  const accountKey = (entry: AccountCatalog): string => `${entry.account.role}:${entry.connection}`;
  const syncFingerprint = $derived(catalog.map((entry) => `${entry.accountId}:${accountKey(entry)}`).join(" "));

  function nextVersion(accountId: string): number {
    const version = (loadVersions[accountId] ?? 0) + 1;
    loadVersions[accountId] = version;
    return version;
  }

  const directoryRefreshMs = 5_000;

  async function loadDirectory(entry: AccountCatalog): Promise<string | undefined> {
    const version = nextVersion(entry.accountId);
    if (!directoryStates.has(entry.accountId)) {
      directoryStates.set(entry.accountId, { kind: "loading" });
    }
    const { serverAddress, username } = entry.account;
    try {
      const directory = await bridge.accounts.serverDirectory(serverAddress, username);
      if (loadVersions[entry.accountId] !== version) return undefined;
      directoryStates.set(entry.accountId, { kind: "ready", directory });
      return undefined;
    } catch (error: unknown) {
      if (loadVersions[entry.accountId] !== version) return undefined;
      const message = error instanceof Error ? error.message : String(error);
      if (directoryStates.get(entry.accountId)?.kind !== "ready") {
        directoryStates.set(entry.accountId, { kind: "error", message });
      }
      return message;
    }
  }

  function applyServerDirectory(acting: AccountCatalog, next: ServerDirectory): void {
    nextVersion(acting.accountId);
    directoryStates.set(acting.accountId, { kind: "ready", directory: next });
    if (next.kind !== "user") return;
    for (const sibling of catalog) {
      if (sibling.accountId === acting.accountId || sibling.account.serverAddress !== acting.account.serverAddress) {
        continue;
      }
      nextVersion(sibling.accountId);
      const deleted = next.deleted.find((user) => user.username === sibling.account.username);
      if (deleted !== undefined) {
        directoryStates.set(sibling.accountId, {
          kind: "ready",
          directory: { kind: "deleted", heldUntil: deleted.heldUntil },
        });
      } else {
        const person = next.users.find((user) => user.username === sibling.account.username);
        if (person === undefined) {
          directoryStates.delete(sibling.accountId);
        } else if (person.role === "admin" && !person.disabled) {
          directoryStates.set(sibling.accountId, { kind: "ready", directory: next });
        } else {
          // A5, A15, I8: non-Admins do not receive disabled Users, deleted Users, or open Invites.
          directoryStates.set(sibling.accountId, {
            kind: "ready",
            directory: {
              kind: "user",
              serverName: next.serverName,
              users: next.users.filter((user) => !user.disabled),
              deleted: [],
              invites: [],
            },
          });
        }
      }
    }
  }

  $effect(() => {
    void syncFingerprint;
    untrack(() => {
      const activeIds = new Set(catalog.map((entry) => entry.accountId));
      for (const id of Object.keys(loadedKeys)) {
        if (!activeIds.has(id)) {
          delete loadedKeys[id];
          delete loadVersions[id];
          directoryStates.delete(id);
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
        if (roleChanged || deletedChanged) directoryStates.delete(entry.accountId);
        if (previousKey === undefined || roleChanged || deletedChanged || entry.connection === "connected") {
          void loadDirectory(entry);
        }
      }
    });
  });

  onMount(() => {
    if (dialogEl !== undefined) rememberOpener(dialogEl, previous);
    dialogEl?.focus();
    const timer = window.setInterval(() => {
      const target = shownEntry ?? shownAdmin;
      if (target !== undefined && target.connection === "connected") void loadDirectory(target);
    }, directoryRefreshMs);
    return () => {
      window.clearInterval(timer);
      scheduleFocusReturn(previous);
    };
  });

  function show(next: SettingsTab): void {
    selectedTab = next;
    problem = undefined;
    if (next.kind === "account") {
      const target = catalog.find((entry) => entry.accountId === next.accountId);
      if (target !== undefined) void loadDirectory(target);
    } else {
      const group = groups.find((candidate) => candidate.serverAddress === next.serverAddress);
      const admin = group === undefined ? undefined : adminAccountFor(group, directories);
      if (admin !== undefined) void loadDirectory(admin);
    }
  }

  async function logOut(account: Account): Promise<void> {
    if (busy) return;
    busy = true;
    problem = undefined;
    try {
      const remaining = await bridge.accounts.logOut(account.serverAddress, account.username);
      onaccountschange(remaining);
      if (remaining.length === 0) onclose();
    } catch (error: unknown) {
      problem = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
      return;
    }
    if (event.key !== "Tab" || dialogEl === undefined) return;
    const focusables = [
      ...dialogEl.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ];
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (first === undefined || last === undefined) return;
    const active = document.activeElement;
    if (!dialogEl.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && (active === first || active === dialogEl)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const hostOf = (origin: string): string => new URL(origin).host;
  const avatarOf = (account: Account): string => initialOf(account.displayName, initialOf(account.username, "?"));
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="backdrop"
  onclick={(event) => {
    if (event.target === event.currentTarget) onclose();
  }}
>
  <div bind:this={dialogEl} class="dialog" role="dialog" aria-modal="true" aria-label="Settings" tabindex="-1">
    <nav class="nav" aria-label="Settings sections">
      <h2 class="nav-title">Settings</h2>
      {#each groups as group (group.serverAddress)}
        <div class="group" role="group" aria-label={group.serverName}>
          <div class="group-label">{group.serverName}</div>
          {#each group.entries as entry (entry.accountId)}
            {@const active = shown?.kind === "account" && shown.accountId === entry.accountId}
            <button
              type="button"
              class="nav-item"
              class:active
              aria-current={active ? "page" : undefined}
              onclick={() => show({ kind: "account", accountId: entry.accountId })}
            >
              <span class="nav-avatar" aria-hidden="true">{avatarOf(entry.account)}</span>
              <span class="nav-name">{personDisplayName(entry.account)}</span>
              <span class="nav-handle">@{entry.account.username}</span>
            </button>
          {/each}
          {#if adminAccountFor(group, directories) !== undefined}
            {@const active = shown?.kind === "server" && shown.serverAddress === group.serverAddress}
            <button
              type="button"
              class="nav-item"
              class:active
              aria-current={active ? "page" : undefined}
              onclick={() => show({ kind: "server", serverAddress: group.serverAddress })}
            >
              <Icon name="server" />
              <span class="nav-name">Manage server</span>
            </button>
          {/if}
        </div>
      {/each}
      <button
        type="button"
        class="nav-item add"
        onclick={() => {
          onclose();
          onadd();
        }}
      >
        <Icon name="plus" />
        <span class="nav-name">Add a server</span>
      </button>
    </nav>

    <section class="pane">
      <header class="pane-head">
        <div class="pane-titles">
          {#if shownEntry !== undefined}
            <h2>{personDisplayName(shownEntry.account)}</h2>
            <p class="pane-sub">{shownEntry.account.serverName} · {hostOf(shownEntry.account.serverAddress)}</p>
          {:else if shownGroup !== undefined && shownAdmin !== undefined}
            <h2>Manage {shownGroup.serverName}</h2>
            <p class="pane-sub">{hostOf(shownGroup.serverAddress)} · as @{shownAdmin.account.username}</p>
          {/if}
        </div>
        <button type="button" class="close" aria-label="Close" onclick={onclose}>
          <Icon name="close" />
        </button>
      </header>

      <div class="pane-body">
        {#if lostServer !== undefined}
          <p class="warning notice" role="status">You're no longer an admin on {lostServer}.</p>
        {/if}
        {#if problem !== undefined}
          <p class="alert" role="alert">{problem}</p>
        {/if}

        {#if shownEntry !== undefined}
          {@const entry = shownEntry}
          {@const account = entry.account}
          {@const directory = directories.get(entry.accountId)}
          {@const connection = describeConnection(entry.connection, account.serverName)}
          {@const admin = managesServer(entry, directories)}
          <div class="account">
            <div class="identity">
              <span class="avatar" aria-hidden="true">{avatarOf(account)}</span>
              <div class="who">
                <strong class="who-name">{personDisplayName(account)}</strong>
                <span class="sub">@{account.username}</span>
              </div>
              {#if admin}<span class="tag admin">Admin</span>{/if}
            </div>
            <dl class="facts">
              <dt>Server</dt>
              <dd>{account.serverName} <span class="mono host">{hostOf(account.serverAddress)}</span></dd>
              <dt>Status</dt>
              <dd><span class="dot {connection.tone}" aria-hidden="true"></span>{connection.statusLabel}</dd>
            </dl>
            {#if directory?.kind === "deleted"}
              <p class="warning notice" role="status">
                An admin deleted this account. They can undo it until {formatShortDate(directory.heldUntil)}.
              </p>
            {/if}
            <div class="account-actions">
              {#if admin}
                <button
                  type="button"
                  class="secondary"
                  onclick={() => show({ kind: "server", serverAddress: account.serverAddress })}
                >
                  Manage server
                </button>
              {/if}
              <button type="button" class="quiet logout" disabled={busy} onclick={() => void logOut(account)}>
                Log out
              </button>
            </div>
          </div>
        {:else if shownAdmin !== undefined}
          {@const admin = shownAdmin}
          {@const state = directoryStates.get(admin.accountId) ?? { kind: "loading" }}
          {#key admin.accountId}
            <ManageServer
              {bridge}
              account={admin.account}
              directoryState={state}
              ondirectory={(next) => applyServerDirectory(admin, next)}
              onrefresh={() => loadDirectory(admin)}
            />
          {/key}
        {/if}
      </div>
    </section>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    background: var(--modal-backdrop);
    backdrop-filter: blur(6px);
  }

  .dialog {
    display: grid;
    grid-template-columns: 220px minmax(0, 1fr);
    width: min(780px, 100% - 32px);
    height: min(580px, 100dvh - 48px);
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 10px;
    box-shadow: var(--dialog-shadow);
    outline: none;
  }

  .nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 0;
    padding: 14px 10px;
    overflow-y: auto;
    background: var(--bg);
  }

  .nav-title {
    margin: 0 8px 10px;
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--tx);
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-bottom: 10px;
  }

  .group-label {
    overflow: hidden;
    padding: 4px 8px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--tx-4);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nav-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 30px;
    padding: 4px 8px;
    font-size: 12.5px;
    color: var(--tx-2);
    text-align: left;
    background: transparent;
  }

  .nav-item:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .nav-item.active {
    color: var(--tx);
    background: var(--bg-3);
    font-weight: 500;
  }

  .nav-avatar {
    display: grid;
    place-items: center;
    flex: none;
    width: 18px;
    height: 18px;
    font-size: 10px;
    font-weight: 600;
    color: var(--tx-2);
    background: var(--bg-4);
    border-radius: 50%;
  }

  .nav-name,
  .nav-handle {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nav-name {
    flex: 0 1 auto;
  }

  .nav-handle {
    flex: 1 1 auto;
    font-size: 11.5px;
    color: var(--tx-4);
  }

  .nav-item.add {
    margin-top: auto;
    color: var(--tx-3);
  }

  .pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .pane-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 20px 8px;
    flex: none;
  }

  .pane-titles {
    min-width: 0;
  }

  .pane-titles h2 {
    margin: 0;
    overflow: hidden;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pane-sub {
    margin: 2px 0 0;
    overflow: hidden;
    font-size: 12px;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .close {
    display: grid;
    place-items: center;
    flex: none;
    width: 24px;
    height: 24px;
    margin-right: -4px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
  }

  .close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .pane-body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    flex: 1;
    min-height: 0;
    padding: 8px 20px 20px;
    overflow-y: auto;
    font-size: 13px;
    line-height: 1.45;
    color: var(--tx-2);
  }

  .notice,
  .alert {
    margin: 0;
  }

  .account {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .identity {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .avatar {
    display: grid;
    place-items: center;
    flex: none;
    width: 40px;
    height: 40px;
    font-size: 16px;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg-4);
    border-radius: 50%;
  }

  .who {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .who-name {
    overflow: hidden;
    font-size: 14px;
    font-weight: 600;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    font-size: 12px;
    color: var(--tx-3);
  }

  .tag {
    flex: none;
    margin-left: auto;
    padding: 2px 8px;
    font-size: 11.5px;
    font-weight: 500;
    border-radius: 5px;
  }

  .tag.admin {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .facts {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 8px 16px;
    margin: 0;
    padding: 12px 14px;
    background: var(--bg-3);
    border-radius: 8px;
  }

  .facts dt {
    color: var(--tx-3);
  }

  .facts dd {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin: 0;
    color: var(--tx);
  }

  .host {
    overflow: hidden;
    font-size: 11.5px;
    color: var(--tx-4);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }

  .dot.ok {
    background: var(--moss-text);
  }

  .dot.pending {
    background: var(--accent);
  }

  .dot.error {
    background: var(--ember-text);
  }

  .account-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .logout {
    margin-left: auto;
  }
</style>
