<!-- Full-screen Mobile Settings stack: grouped Servers/Accounts root, Account detail, and touch ManageServer. -->
<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { initialOf, type Account, type AccountCatalog, type Bridge } from "../../bridge";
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
  import { createSettingsDirectories } from "../settings-directories.svelte";
  import Icon from "./Icon.svelte";
  import ManageServer from "./ManageServer.svelte";
  import ThemePicker from "./ThemePicker.svelte";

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

  let selectedTab = $state.raw<SettingsTab | undefined>(untrack(() => initial));
  // svelte-ignore state_referenced_locally
  const dirs = createSettingsDirectories(bridge, () => catalog);
  let busy = $state(false);
  let problem = $state<string>();
  let dialogEl = $state<HTMLDivElement>();
  const previous = document.activeElement;

  const groups = $derived(groupCatalogByServer(catalog));
  const shown = $derived(selectedTab === undefined ? undefined : resolveSettingsTab(selectedTab, catalog, dirs.ready));
  const shownEntry = $derived(
    shown?.kind === "account" ? catalog.find((entry) => entry.accountId === shown.accountId) : undefined,
  );
  const shownGroup = $derived(
    shown?.kind === "server" ? groups.find((group) => group.serverAddress === shown.serverAddress) : undefined,
  );
  const shownAdmin = $derived(
    shownGroup === undefined
      ? undefined
      : adminAccountFor(shownGroup, dirs.ready, shown?.kind === "server" ? shown.accountId : undefined),
  );
  const viewKey = $derived(
    shown === undefined
      ? "root"
      : shown.kind === "appearance"
        ? "appearance"
        : shown.kind === "account"
          ? `account:${shown.accountId}`
          : `server:${shown.serverAddress}`,
  );
  let lastViewKey: string | undefined;

  $effect(() => {
    const current = viewKey;
    const changed = lastViewKey !== undefined && lastViewKey !== current;
    lastViewKey = current;
    if (!changed) return;
    void tick().then(() => {
      if (dialogEl !== undefined && !dialogEl.contains(document.activeElement)) {
        dialogEl.focus();
      }
    });
  });
  const lostServer = $derived.by(() => {
    const requested = selectedTab;
    if (requested?.kind !== "server" || shown?.kind === "server") return undefined;
    return groups.find((group) => group.serverAddress === requested.serverAddress)?.serverName;
  });

  onMount(() => {
    if (dialogEl !== undefined) rememberOpener(dialogEl, previous);
    dialogEl?.focus();
    const stopPolling = dirs.startPolling(() => {
      const target = shownEntry ?? shownAdmin;
      return target === undefined ? catalog : [target];
    });
    return () => {
      stopPolling();
      scheduleFocusReturn(previous);
    };
  });

  function show(next: SettingsTab): void {
    selectedTab = next;
    problem = undefined;
    if (next.kind === "appearance") return;
    if (next.kind === "account") {
      const target = catalog.find((entry) => entry.accountId === next.accountId);
      if (target !== undefined) void dirs.load(target);
    } else {
      const group = groups.find((candidate) => candidate.serverAddress === next.serverAddress);
      const admin = group === undefined ? undefined : adminAccountFor(group, dirs.ready, next.accountId);
      if (admin !== undefined) void dirs.load(admin);
    }
  }

  function backToRoot(): void {
    selectedTab = undefined;
    problem = undefined;
    for (const entry of catalog) {
      if (entry.connection === "connected") void dirs.load(entry);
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
      else selectedTab = undefined;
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
        'button:not([disabled]), input:not([disabled], [type="radio"]:not(:checked)), [tabindex]:not([tabindex="-1"])',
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

<div class="backdrop">
  <div bind:this={dialogEl} class="dialog" role="dialog" aria-modal="true" aria-label="Settings" tabindex="-1">
    <header class="bar">
      {#if shown !== undefined}
        <button type="button" class="back" aria-label="Back to Settings" onclick={backToRoot}>
          <span class="back-chevron" aria-hidden="true"><Icon name="chevron" /></span>
          <span>Settings</span>
        </button>
      {:else}
        <h2 class="bar-title">Settings</h2>
      {/if}
      <button type="button" class="close" aria-label="Close" onclick={onclose}>
        <Icon name="close" />
      </button>
    </header>

    <div class="body">
      {#if lostServer !== undefined}
        <p class="warning notice" role="status">You're no longer an admin on {lostServer}.</p>
      {/if}
      {#if problem !== undefined}
        <p class="alert" role="alert">{problem}</p>
      {/if}

      {#if shown === undefined}
        <div class="groups">
          {#each groups as group (group.serverAddress)}
            {@const groupAdmin = adminAccountFor(group, dirs.ready)}
            <section class="group" role="group" aria-label={group.serverName}>
              <div class="group-head">
                <span class="group-name">{group.serverName}</span>
                <span class="mono group-host">{hostOf(group.serverAddress)}</span>
              </div>
              <div class="group-list">
                {#each group.entries as entry (entry.accountId)}
                  {@const connection = describeConnection(entry.connection, entry.account.serverName)}
                  {@const admin = managesServer(entry, dirs.ready)}
                  <button
                    type="button"
                    class="row"
                    onclick={() => show({ kind: "account", accountId: entry.accountId })}
                  >
                    <span class="row-avatar" aria-hidden="true">{avatarOf(entry.account)}</span>
                    <span class="row-who">
                      <span class="row-name">{personDisplayName(entry.account)}</span>
                      <span class="row-sub">
                        <span class="dot {connection.tone}" aria-hidden="true"></span>
                        <span>@{entry.account.username}</span>
                      </span>
                    </span>
                    {#if admin}<span class="tag admin">Admin</span>{/if}
                    <span class="chevron" aria-hidden="true"><Icon name="chevron" /></span>
                  </button>
                {/each}
                {#if groupAdmin !== undefined}
                  <button
                    type="button"
                    class="row manage-row"
                    onclick={() =>
                      show({ kind: "server", serverAddress: group.serverAddress, accountId: groupAdmin.accountId })}
                  >
                    <span class="row-icon" aria-hidden="true"><Icon name="server" /></span>
                    <span class="row-name">Manage server</span>
                    <span class="chevron" aria-hidden="true"><Icon name="chevron" /></span>
                  </button>
                {/if}
              </div>
            </section>
          {/each}
          <section class="group" role="group" aria-label="This device">
            <div class="group-head">
              <span class="group-name">This device</span>
            </div>
            <div class="group-list">
              <button type="button" class="row device-row" onclick={() => show({ kind: "appearance" })}>
                <span class="row-icon" aria-hidden="true"><Icon name="appearance" /></span>
                <span class="row-name">Appearance</span>
                <span class="chevron" aria-hidden="true"><Icon name="chevron" /></span>
              </button>
            </div>
          </section>
        </div>
      {:else if shown.kind === "appearance"}
        <div class="detail-head">
          <h2>Appearance</h2>
          <p class="detail-sub">Theme for this device</p>
        </div>
        <ThemePicker />
      {:else if shownEntry !== undefined}
        {@const entry = shownEntry}
        {@const account = entry.account}
        {@const directory = dirs.ready.get(entry.accountId)}
        {@const connection = describeConnection(entry.connection, account.serverName)}
        {@const admin = managesServer(entry, dirs.ready)}
        <div class="detail-head">
          <h2>{personDisplayName(account)}</h2>
          <p class="detail-sub">{account.serverName} · {hostOf(account.serverAddress)}</p>
        </div>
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
                onclick={() =>
                  show({ kind: "server", serverAddress: account.serverAddress, accountId: entry.accountId })}
              >
                Manage server
              </button>
            {/if}
            <button type="button" class="quiet logout" disabled={busy} onclick={() => void logOut(account)}>
              Log out
            </button>
          </div>
        </div>
      {:else if shownGroup !== undefined && shownAdmin !== undefined}
        {@const admin = shownAdmin}
        {@const state = dirs.states.get(admin.accountId) ?? { kind: "loading" }}
        <div class="detail-head">
          <h2>Manage {shownGroup.serverName}</h2>
          <p class="detail-sub">{hostOf(shownGroup.serverAddress)} · as @{admin.account.username}</p>
        </div>
        {#key admin.accountId}
          <ManageServer
            {bridge}
            accountId={admin.accountId}
            account={admin.account}
            directoryState={state}
            layout="mobile"
            onbeginaction={(acting) => dirs.beginAction(acting)}
            ondirectory={(ticket, next) => dirs.apply(ticket, next)}
            onrefresh={(acting) => dirs.refresh(acting)}
          />
        {/key}
      {/if}
    </div>

    {#if shown === undefined}
      <footer class="foot">
        <button
          type="button"
          class="primary add-btn"
          disabled={busy}
          onclick={() => {
            onclose();
            onadd();
          }}
        >
          Add a server
        </button>
      </footer>
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: flex;
    background: var(--bg);
  }

  .dialog {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: calc(100dvh - var(--keyboard-inset, 0px));
    overflow: hidden;
    background: var(--bg);
    outline: none;
  }

  .bar {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: calc(52px + env(safe-area-inset-top));
    padding: calc(env(safe-area-inset-top) + 4px) max(8px, env(safe-area-inset-right)) 6px
      max(12px, env(safe-area-inset-left));
    border-bottom: 1px solid var(--bg-3);
  }

  .bar-title {
    margin: 0 4px;
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--tx);
  }

  .back {
    display: flex;
    align-items: center;
    gap: 2px;
    min-height: 44px;
    padding: 0 10px 0 2px;
    font-size: 16px;
    font-weight: 500;
    color: var(--accent-text);
    background: transparent;
  }

  .back:active {
    background: var(--bg-2);
  }

  .back-chevron {
    display: grid;
    transform: rotate(180deg);
  }

  .back-chevron :global(svg) {
    width: 20px;
    height: 20px;
  }

  .close {
    display: grid;
    place-items: center;
    flex: none;
    width: 44px;
    height: 44px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
  }

  .close:active {
    color: var(--tx);
    background: var(--bg-2);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 16px;
    flex: 1;
    min-height: 0;
    padding: 16px max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    font-size: 14px;
    line-height: 1.45;
    color: var(--tx-2);
  }

  .notice,
  .alert {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .groups {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .group-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    padding: 0 4px;
  }

  .group-name {
    overflow: hidden;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .group-host {
    overflow: hidden;
    font-size: 11.5px;
    color: var(--tx-4);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .group-list {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 12px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 56px;
    padding: 8px 12px;
    font-size: 15px;
    color: var(--tx);
    text-align: left;
    background: transparent;
    border-radius: 0;
  }

  .row + .row {
    border-top: 1px solid var(--bg-3);
  }

  .row:active {
    background: var(--bg-3);
  }

  .manage-row,
  .device-row {
    min-height: 48px;
  }

  .row-avatar,
  .row-icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 32px;
    height: 32px;
    color: var(--tx-2);
    background: var(--bg-4);
    border-radius: 50%;
  }

  .row-avatar {
    font-size: 13px;
    font-weight: 600;
  }

  .row-icon {
    background: var(--bg-3);
    border-radius: 8px;
  }

  .row-who {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    line-height: 1.3;
  }

  .row-name {
    overflow: hidden;
    font-weight: 500;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .manage-row .row-name,
  .device-row .row-name {
    flex: 1;
  }

  .row-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    font-size: 12.5px;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chevron {
    flex: none;
    color: var(--tx-4);
  }

  .detail-head h2 {
    margin: 0;
    overflow: hidden;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .detail-sub {
    margin: 2px 0 0;
    overflow: hidden;
    font-size: 13px;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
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
    width: 44px;
    height: 44px;
    font-size: 17px;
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
    font-size: 15px;
    font-weight: 600;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    font-size: 13px;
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
    gap: 10px 16px;
    margin: 0;
    padding: 14px;
    background: var(--bg-2);
    border-radius: 12px;
  }

  .facts dt {
    color: var(--tx-3);
  }

  .facts dd {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
    color: var(--tx);
  }

  .host {
    overflow: hidden;
    font-size: 12px;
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
    flex-direction: column;
    gap: 10px;
  }

  .account-actions button {
    width: 100%;
    min-height: 44px;
    font-size: 15px;
  }

  .logout {
    color: var(--ember-text);
    background: var(--bg-2);
  }

  .foot {
    flex: none;
    padding: 10px max(16px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
    border-top: 1px solid var(--bg-3);
  }

  .add-btn {
    width: 100%;
    min-height: 44px;
    font-size: 15px;
    font-weight: 600;
  }
</style>
