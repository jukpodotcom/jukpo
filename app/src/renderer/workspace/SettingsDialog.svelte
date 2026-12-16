<!--
  Desktop Settings: every signed-in Account grouped under its Server, ManageServer for the Servers an Account is an
  Admin on, and adding a Server. It reads each Account's Server directory as it opens, so roles shown are current, and
  keeps the open pane valid as Accounts log out or lose their Admin role.
-->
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
    /** The pane to open on; the first Account's when undefined. */
    initial: SettingsTab | undefined;
    onaccountschange: (next: Account[]) => void;
    onadd: () => void;
    onclose: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let tab = $state.raw<SettingsTab | undefined>(initial);
  const directories = new SvelteMap<string, ServerDirectory>();
  let busy = $state(false);
  let problem = $state<string>();
  let dialogEl = $state<HTMLDivElement>();
  const previous = document.activeElement;

  const groups = $derived(groupCatalogByServer(catalog));
  const shown = $derived(resolveSettingsTab(tab, catalog, directories));
  const shownEntry = $derived(
    shown?.kind === "account" ? catalog.find((entry) => entry.accountId === shown.accountId) : undefined,
  );
  const shownGroup = $derived(
    shown?.kind === "server" ? groups.find((group) => group.serverAddress === shown.serverAddress) : undefined,
  );
  const shownAdmin = $derived(shownGroup === undefined ? undefined : adminAccountFor(shownGroup, directories));
  // The Server whose pane was asked for but is no longer this Device's to manage.
  const lostServer = $derived.by(() => {
    const asked = tab;
    if (asked?.kind !== "server" || shown?.kind === "server") return undefined;
    return groups.find((group) => group.serverAddress === asked.serverAddress)?.serverName;
  });
  const accountIds = $derived(catalog.map((entry) => entry.accountId).join(" "));

  async function loadDirectory(entry: AccountCatalog): Promise<void> {
    const { serverAddress, username } = entry.account;
    directories.set(entry.accountId, await bridge.accounts.serverDirectory(serverAddress, username));
  }

  // A directory that fails to load leaves the Account's role at login, and its connection status says why.
  $effect(() => {
    void accountIds;
    untrack(() => {
      for (const entry of catalog) void loadDirectory(entry).catch(() => undefined);
    });
  });

  onMount(() => {
    if (dialogEl !== undefined) rememberOpener(dialogEl, previous);
    dialogEl?.focus();
    return () => scheduleFocusReturn(previous);
  });

  function show(next: SettingsTab): void {
    tab = next;
    problem = undefined;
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
          {@const directory = directories.get(admin.accountId)}
          {#key admin.accountId}
            <ManageServer
              {bridge}
              account={admin.account}
              directory={directory?.kind === "user" ? directory : undefined}
              ondirectory={(next) => directories.set(admin.accountId, next)}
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
