<!-- Server administration pane inside Settings: Server rename, People, Recently deleted, and open Invites. -->
<script lang="ts">
  import { tick } from "svelte";
  import { initialOf, LEASE_MS, type Account, type Bridge, type ServerDirectory, type ServerUser } from "../../bridge";
  import { formatInviteLink } from "../../server-address";
  import { rememberOpener, scheduleFocusReturn } from "../focus-return";
  import {
    countEnabledAdmins,
    filterServerUsers,
    formatShortDate,
    orderServerUsers,
    personDisplayName,
    userActionsFor,
    type DirectoryState,
    type UserAction,
  } from "../server-admin";
  import type { ActingAccount, DirectoryActionTicket } from "../settings-directories.svelte";
  import ActionSheet from "./ActionSheet.svelte";
  import ContextMenu, { type MenuAction } from "./ContextMenu.svelte";
  import Icon from "./Icon.svelte";

  let {
    bridge,
    accountId,
    account,
    directoryState,
    layout = "desktop",
    onbeginaction,
    ondirectory,
    onrefresh,
  }: {
    bridge: Pick<Bridge, "accounts">;
    accountId: string;
    account: Account;
    directoryState: DirectoryState;
    layout?: "desktop" | "mobile";
    onbeginaction: (acting: ActingAccount) => DirectoryActionTicket;
    ondirectory: (ticket: DirectoryActionTicket, next: ServerDirectory) => void;
    onrefresh: (acting: ActingAccount) => Promise<string | undefined>;
  } = $props();

  const directory = $derived(
    directoryState.kind === "ready" && directoryState.directory.kind === "user" ? directoryState.directory : undefined,
  );
  const loadError = $derived(
    directoryState.kind === "error"
      ? directoryState.message
      : directoryState.kind === "ready"
        ? directoryState.refreshError
        : undefined,
  );

  const filterThreshold = 7;
  const actionLabels: Record<UserAction, string> = {
    "make-admin": "Make admin",
    "remove-admin": "Remove admin",
    disable: "Disable",
    enable: "Enable",
    delete: "Delete",
  };
  const actionIcons = {
    "make-admin": "shield",
    "remove-admin": "shield",
    disable: "block",
    enable: "check",
    delete: "trash",
  } as const satisfies Record<UserAction, MenuAction["icon"]>;

  const serverName = $derived(directory?.serverName ?? account.serverName);
  let name = $derived(serverName);
  let busy = $state(false);
  let problem = $state<string>();
  let query = $state("");
  let menu = $state.raw<{ userId: string; at: { x: number; y: number; edge: "right" }; trigger: HTMLElement }>();
  let deleting = $state.raw<ServerUser>();
  let copied = $state<string>();
  let copiedTimer: number | undefined;
  let manageEl = $state<HTMLDivElement>();
  let confirmEl = $state<HTMLDivElement>();

  const users = $derived(orderServerUsers(directory?.users ?? [], account.username));
  const filterable = $derived(users.length >= filterThreshold);
  const shownUsers = $derived(filterable ? filterServerUsers(users, query) : users);
  const enabledAdmins = $derived(countEnabledAdmins(users));
  const renamable = $derived(!busy && name.trim() !== "" && name.trim() !== serverName);
  const openMenuUser = $derived(menu === undefined ? undefined : users.find((user) => user.id === menu?.userId));
  const openMenuActions = $derived(openMenuUser === undefined ? [] : menuActions(openMenuUser));

  $effect(() => {
    if (!filterable && query !== "") query = "";
  });

  $effect(() => {
    if (menu !== undefined && openMenuActions.length === 0) {
      const trigger = menu.trigger;
      menu = undefined;
      void tick().then(() => {
        if (trigger.isConnected) trigger.focus();
        else manageEl?.closest<HTMLElement>('[role="dialog"]')?.focus();
      });
    }
  });

  $effect(() => {
    if (!busy && deleting !== undefined && !users.some((user) => user.id === deleting?.id)) {
      deleting = undefined;
      void tick().then(() => {
        const dialog = manageEl?.closest<HTMLElement>('[role="dialog"]');
        if (dialog !== null && dialog !== undefined && !dialog.contains(document.activeElement)) dialog.focus();
      });
    }
  });

  let mounted = true;
  $effect(() => () => {
    mounted = false;
    if (copiedTimer !== undefined) window.clearTimeout(copiedTimer);
  });

  const currentActing = (): ActingAccount => ({ accountId, serverAddress: account.serverAddress });

  async function attempt(change: () => Promise<ServerDirectory | undefined>, focusBack?: HTMLElement): Promise<void> {
    if (busy) return;
    const acting = currentActing();
    const ticket = onbeginaction(acting);
    busy = true;
    problem = undefined;
    try {
      const next = await change();
      if (next !== undefined) {
        ondirectory(ticket, next);
      } else {
        const refreshError = await onrefresh(acting);
        if (mounted) problem = refreshError;
      }
    } catch (error: unknown) {
      if (mounted) problem = error instanceof Error ? error.message : String(error);
      await onrefresh(acting);
    } finally {
      if (mounted) {
        busy = false;
        if (focusBack !== undefined) {
          await tick();
          const active = document.activeElement;
          if (
            (active === null || active === document.body || active === document.documentElement) &&
            focusBack.isConnected
          ) {
            focusBack.focus();
          }
        }
      }
    }
  }

  const changeUser = (user: { username: string }, change: UserAction | "restore", focusBack?: HTMLElement) =>
    attempt(
      () => bridge.accounts.changeUser(account.serverAddress, account.username, user.username, change),
      focusBack,
    );

  function rename(event: SubmitEvent): void {
    event.preventDefault();
    if (!renamable) return;
    const renamed = name.trim();
    void attempt(() => bridge.accounts.renameServer(account.serverAddress, account.username, renamed));
  }

  function openMenu(user: ServerUser, event: MouseEvent & { currentTarget: HTMLButtonElement }): void {
    if (menu?.userId === user.id) {
      menu = undefined;
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    menu = { userId: user.id, at: { x: rect.right, y: rect.bottom + 4, edge: "right" }, trigger: event.currentTarget };
  }

  function menuActions(user: ServerUser): MenuAction[] {
    const trigger = menu?.trigger;
    return userActionsFor(user, account.username, enabledAdmins).map((action) => ({
      id: action,
      label: actionLabels[action],
      icon: actionIcons[action],
      destructive: action === "delete",
      dividerBefore: action === "delete",
      run: () => {
        if (action === "delete") deleting = user;
        else void changeUser(user, action, trigger);
      },
    }));
  }

  async function confirmDelete(user: ServerUser): Promise<void> {
    await changeUser(user, "delete");
    deleting = undefined;
    await tick();
    const dialog = manageEl?.closest<HTMLElement>('[role="dialog"]');
    if (dialog !== null && dialog !== undefined && !dialog.contains(document.activeElement)) {
      dialog.focus();
    }
  }

  async function createInvite(): Promise<ServerDirectory | undefined> {
    const created = await bridge.accounts.createInvite(account.serverAddress, account.username);
    if (directory === undefined) return undefined;
    const creator = directory.users.find((user) => user.username === account.username);
    const invite = {
      token: created.token,
      expiresAt: created.expiresAt,
      createdBy: { username: account.username, displayName: creator?.displayName ?? account.displayName },
    };
    const invites = directory.invites.some((existing) => existing.token === created.token)
      ? directory.invites
      : [...directory.invites, invite];
    return { ...directory, invites };
  }

  async function revokeInvite(token: string): Promise<ServerDirectory | undefined> {
    await bridge.accounts.revokeInvite(account.serverAddress, account.username, token);
    if (directory === undefined) return undefined;
    return { ...directory, invites: directory.invites.filter((invite) => invite.token !== token) };
  }

  async function copy(token: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(formatInviteLink(account.serverAddress, token));
    } catch {
      problem = "Couldn't copy the link. Select it and copy it yourself.";
      return;
    }
    problem = undefined;
    copied = token;
    if (copiedTimer !== undefined) window.clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => {
      copied = undefined;
      copiedTimer = undefined;
    }, 1800);
  }

  function confirmKeydown(event: KeyboardEvent): void {
    if (deleting === undefined || confirmEl === undefined) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) deleting = undefined;
      return;
    }
    if (event.key !== "Tab") return;
    event.stopPropagation();
    const buttons = [...confirmEl.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (first === undefined || last === undefined) {
      event.preventDefault();
      confirmEl.focus();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === confirmEl || !confirmEl.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !confirmEl.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  function trapConfirm(node: HTMLDivElement): () => void {
    const previous = document.activeElement;
    rememberOpener(node, previous);
    void tick().then(() => node.querySelector<HTMLButtonElement>("button.quiet")?.focus());
    return () => scheduleFocusReturn(previous);
  }
</script>

<svelte:window onkeydowncapture={confirmKeydown} />

<div bind:this={manageEl} class="manage" class:mobile={layout === "mobile"}>
  {#if problem !== undefined}
    <p class="alert" role="alert">{problem}</p>
  {/if}

  <section aria-labelledby="server-heading">
    <h3 id="server-heading">Server</h3>
    <form class="rename" onsubmit={rename}>
      <input type="text" aria-label="Server name" bind:value={name} maxlength="200" />
      <button type="submit" class="secondary" disabled={!renamable}>Rename</button>
    </form>
  </section>

  <section aria-labelledby="people-heading">
    <div class="section-head">
      <h3 id="people-heading">People ({users.length})</h3>
      {#if filterable}
        <span class="filter">
          <Icon name="search" />
          <input
            type="search"
            aria-label="Filter people"
            placeholder="Filter people"
            bind:value={query}
            onkeydown={(event) => {
              if (event.key === "Escape" && query !== "") {
                event.preventDefault();
                event.stopPropagation();
                query = "";
              }
            }}
          />
        </span>
      {/if}
    </div>
    {#if loadError !== undefined}
      <div class="load-error" role="alert">
        <span>{loadError}</span>
        <button type="button" class="secondary" disabled={busy} onclick={() => void onrefresh(currentActing())}>
          Try again
        </button>
      </div>
    {/if}
    {#if directory === undefined}
      {#if loadError === undefined}
        <p class="hint">Loading people…</p>
      {/if}
    {:else if shownUsers.length === 0}
      <p class="hint">No one matches “{query.trim()}”.</p>
    {:else}
      <ul class="rows people" aria-label="People">
        {#each shownUsers as user (user.id)}
          {@const isYou = user.username === account.username}
          {@const label = personDisplayName(user)}
          <li class="row">
            <span class="avatar" aria-hidden="true">{initialOf(user.displayName, initialOf(user.username, "?"))}</span>
            <span class="who">
              <span class="name">{label}</span>
              <span class="sub">@{user.username}{isYou ? " · You" : ""}</span>
            </span>
            <span class="badges">
              {#if user.role === "admin"}<span class="tag admin">Admin</span>{/if}
              {#if user.disabled}<span class="tag disabled">Disabled</span>{/if}
            </span>
            <span class="slot">
              {#if userActionsFor(user, account.username, enabledAdmins).length > 0}
                <button
                  type="button"
                  class="more"
                  aria-label="More for {label}"
                  aria-haspopup="menu"
                  aria-expanded={menu?.userId === user.id}
                  disabled={busy}
                  onclick={(event) => openMenu(user, event)}
                >
                  <Icon name="more" />
                </button>
              {/if}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if directory !== undefined && directory.deleted.length > 0}
    <section aria-labelledby="deleted-heading">
      <h3 id="deleted-heading">Recently deleted</h3>
      <p class="hint">You can undo deleting someone for 7 days. Until then, nobody else can take their username.</p>
      <ul class="rows" aria-label="Recently deleted">
        {#each directory.deleted as user (user.username)}
          {@const label = personDisplayName(user)}
          <li class="row">
            <span class="avatar" aria-hidden="true">{initialOf(user.displayName, initialOf(user.username, "?"))}</span>
            <span class="who">
              <span class="name">{label}</span>
              <span class="sub">@{user.username} · Until {formatShortDate(user.heldUntil)}</span>
            </span>
            <button
              type="button"
              class="secondary"
              aria-label="Undo deleting {label}"
              disabled={busy}
              onclick={() => void changeUser(user, "restore")}
            >
              Undo
            </button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section aria-labelledby="invites-heading">
    <div class="section-head">
      <div>
        <h3 id="invites-heading">Invites</h3>
        <p class="hint">Single-use links that expire after 7 days.</p>
      </div>
      <button type="button" class="secondary" disabled={busy} onclick={() => void attempt(createInvite)}>
        Create invite
      </button>
    </div>
    {#if directory !== undefined && directory.invites.length > 0}
      <ul class="rows" aria-label="Open invites">
        {#each directory.invites as invite (invite.token)}
          <li class="row invite">
            <code class="mono link">{formatInviteLink(account.serverAddress, invite.token)}</code>
            <div class="invite-foot">
              <span class="sub">
                Expires {formatShortDate(invite.expiresAt)} · Created by {personDisplayName(invite.createdBy)}
              </span>
              <span class="invite-actions">
                <button type="button" class="quiet" onclick={() => void copy(invite.token)}>
                  {copied === invite.token ? "Copied" : "Copy link"}
                </button>
                <button
                  type="button"
                  class="quiet revoke"
                  disabled={busy}
                  onclick={() => void attempt(() => revokeInvite(invite.token))}
                >
                  Revoke
                </button>
              </span>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

{#if menu !== undefined && openMenuUser !== undefined && openMenuActions.length > 0}
  {@const open = menu}
  {#if layout === "mobile"}
    <ActionSheet label={personDisplayName(openMenuUser)} actions={openMenuActions} onclose={() => (menu = undefined)} />
  {:else}
    <ContextMenu
      label="Actions for {personDisplayName(openMenuUser)}"
      at={open.at}
      trigger={open.trigger}
      actions={openMenuActions}
      onclose={() => (menu = undefined)}
    />
  {/if}
{/if}

{#if deleting !== undefined}
  {@const user = deleting}
  {@const label = personDisplayName(user)}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="confirm-backdrop"
    class:mobile={layout === "mobile"}
    onmousedown={(event) => {
      if (event.target === event.currentTarget) event.preventDefault();
    }}
    onclick={(event) => {
      if (event.target === event.currentTarget && !busy) deleting = undefined;
    }}
  >
    <div
      class="confirm"
      role="dialog"
      aria-modal="true"
      aria-label="Delete {label}?"
      tabindex="-1"
      bind:this={confirmEl}
      {@attach trapConfirm}
    >
      <h3 class="confirm-title">Delete {label}?</h3>
      <p>
        {label} can no longer use {serverName}. You can undo this until {formatShortDate(Date.now() + LEASE_MS)}.
      </p>
      <p class="hint">
        Until then, the spaces they own are held and nobody can open them. Shared spaces they don't own stay with the
        people in them, and Undo won't add them back.
      </p>
      <div class="confirm-actions">
        <button type="button" class="quiet" disabled={busy} onclick={() => (deleting = undefined)}>Cancel</button>
        <button type="button" class="danger" disabled={busy} onclick={() => void confirmDelete(user)}>Delete</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .manage {
    display: flex;
    flex-direction: column;
    gap: 22px;
  }

  .alert {
    margin: 0;
    overflow-wrap: anywhere;
  }

  section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  h3 {
    margin: 0;
    font-size: 1.1rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--tx-3);
  }

  .hint {
    margin: 2px 0 0;
  }

  .section-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .rename {
    display: flex;
    gap: 8px;
  }

  .rename button {
    flex: none;
  }

  .filter {
    position: relative;
    display: flex;
    align-items: center;
    width: min(220px, 50%);
    color: var(--tx-4);
  }

  .filter :global(svg) {
    position: absolute;
    left: 8px;
    pointer-events: none;
  }

  .filter input {
    width: 100%;
    height: 26px;
    padding: 0 8px 0 28px;
    font: inherit;
    font-size: 1.2rem;
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid transparent;
    border-radius: 6px;
  }

  .filter input:focus {
    outline: none;
    border-color: var(--accent);
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .people {
    max-height: 320px;
    overflow-y: auto;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 6px 8px 6px 10px;
    background: var(--bg-3);
    border-radius: 8px;
  }

  .avatar {
    display: grid;
    place-items: center;
    flex: none;
    width: 26px;
    height: 26px;
    font-size: 1.2rem;
    font-weight: 600;
    color: var(--tx-2);
    background: var(--bg-4);
    border-radius: 50%;
  }

  .who {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .name,
  .sub,
  .link {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    font-weight: 500;
    color: var(--tx);
  }

  .sub {
    font-size: 1.15rem;
    color: var(--tx-3);
  }

  .link {
    font-size: 1.2rem;
    color: var(--tx-2);
    user-select: all;
  }

  .badges {
    display: flex;
    flex: none;
    gap: 4px;
  }

  .tag {
    padding: 2px 8px;
    font-size: 1.15rem;
    font-weight: 500;
    border-radius: 5px;
  }

  .tag.admin {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .tag.disabled {
    color: var(--clay-text);
    background: var(--clay-tint);
  }

  .slot {
    flex: none;
    width: 28px;
  }

  .load-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
    padding: 8px 10px;
    font-size: 1.2rem;
    color: var(--ember-on-tint);
    background: var(--ember-tint);
    border-radius: 6px;
  }

  .load-error span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .load-error button {
    flex: none;
  }

  .row.invite {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    padding: 8px 10px;
  }

  .invite-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .more {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
  }

  .more:hover:not(:disabled),
  .more[aria-expanded="true"] {
    color: var(--tx);
    background: var(--bg-4);
  }

  .invite-actions {
    display: flex;
    flex: none;
    gap: 2px;
  }

  .revoke {
    color: var(--ember-text);
  }

  .revoke:hover:not(:disabled) {
    color: var(--ember-on-tint);
    background: var(--ember-tint);
  }

  .confirm-backdrop {
    position: fixed;
    inset: 0;
    z-index: 75;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    place-items: center;
    background: var(--modal-backdrop);
  }

  .confirm {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: min(400px, 100% - 32px);
    min-width: 0;
    max-height: calc(100dvh - 32px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
    padding: 16px;
    overflow-y: auto;
    font-size: 1.3rem;
    line-height: 1.45;
    color: var(--tx-2);
    overflow-wrap: anywhere;
    background: var(--bg-2);
    border-radius: 10px;
    box-shadow: var(--dialog-shadow);
    outline: none;
  }

  .confirm p {
    margin: 0;
  }

  .confirm-title {
    font-size: 1.4rem;
    letter-spacing: -0.015em;
    text-transform: none;
    color: var(--tx);
  }

  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 4px;
  }

  .manage.mobile {
    gap: 24px;
  }

  .manage.mobile .alert {
    position: sticky;
    top: 0;
    z-index: 5;
    box-shadow: var(--dialog-shadow);
  }

  .manage.mobile .load-error {
    flex-wrap: wrap;
  }

  .manage.mobile .rename input {
    min-height: 44px;
    font-size: 1.6rem;
  }

  .manage.mobile .rename button,
  .manage.mobile .section-head button,
  .manage.mobile .load-error button,
  .manage.mobile .row > button.secondary {
    min-height: 44px;
    padding: 0 14px;
    font-size: 1.4rem;
  }

  .manage.mobile .row > button.secondary {
    background: var(--bg-2);
  }

  .manage.mobile .section-head {
    flex-wrap: wrap;
    align-items: center;
  }

  .manage.mobile .filter {
    width: 100%;
  }

  .manage.mobile .filter input {
    height: 40px;
    padding-left: 34px;
    font-size: 1.6rem;
    border-radius: 10px;
  }

  .manage.mobile .people {
    max-height: none;
    overflow-y: visible;
  }

  .manage.mobile .row {
    min-height: 54px;
    padding: 8px 6px 8px 12px;
    border-radius: 10px;
  }

  .manage.mobile .slot {
    width: 44px;
  }

  .manage.mobile .more {
    width: 44px;
    height: 44px;
  }

  .manage.mobile .row.invite {
    gap: 6px;
    padding: 10px 12px;
  }

  .manage.mobile .invite-foot {
    flex-wrap: wrap;
    gap: 6px 10px;
  }

  .manage.mobile .invite-actions {
    margin-left: auto;
    gap: 4px;
  }

  .manage.mobile .invite-actions button {
    min-height: 44px;
    padding: 0 12px;
    font-size: 1.4rem;
  }

  .confirm-backdrop.mobile .confirm {
    gap: 12px;
    padding: 18px;
    font-size: 1.4rem;
    border-radius: 14px;
  }

  .confirm-backdrop.mobile .confirm-title {
    font-size: 1.6rem;
  }

  .confirm-backdrop.mobile .confirm-actions {
    gap: 8px;
  }

  .confirm-backdrop.mobile .confirm-actions button {
    flex: 1;
    min-height: 44px;
    font-size: 1.5rem;
  }
</style>
