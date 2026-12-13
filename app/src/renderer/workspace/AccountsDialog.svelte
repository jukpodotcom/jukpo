<!-- Modal dialog for managing connected Accounts on Desktop with inline per-account invite generation and copy. -->
<script lang="ts">
  import { initialOf, type Account, type Bridge } from "../../bridge";
  import { formatInviteLink } from "../../server-address";
  import Icon from "./Icon.svelte";

  let {
    bridge,
    accounts,
    onadd,
    onaccountschange,
    onclose,
  }: {
    bridge: Bridge;
    accounts: readonly Account[];
    onadd: () => void;
    onaccountschange: (next: Account[]) => void;
    onclose: () => void;
  } = $props();

  let dialogEl = $state<HTMLDivElement | undefined>(undefined);
  let busy = $state(false);
  let activeInvite = $state<{ key: string; link: string } | undefined>(undefined);
  let copied = $state(false);
  let copiedTimer: number | undefined;
  let actionError = $state<string | undefined>(undefined);

  $effect(() => {
    dialogEl?.focus();
  });

  $effect(() => () => {
    if (copiedTimer !== undefined) window.clearTimeout(copiedTimer);
  });

  function trapFocus(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
      return;
    }
    if (event.key !== "Tab" || dialogEl === undefined) return;
    const focusables = [
      ...dialogEl.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ];
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (first === undefined || last === undefined) return;
    const active = document.activeElement;
    if (!dialogEl.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && (active === first || active === dialogEl)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const keyOf = (account: Account): string => `${account.username}@${account.serverAddress}`;
  const hostOf = (origin: string): string => {
    try {
      return new URL(origin).host;
    } catch {
      return origin;
    }
  };
  const avatarInitial = (account: Account): string => initialOf(account.displayName, initialOf(account.username, "?"));

  async function logOut(account: Account): Promise<void> {
    if (busy) return;
    busy = true;
    actionError = undefined;
    if (activeInvite?.key === keyOf(account)) activeInvite = undefined;
    try {
      const remaining = await bridge.accounts.logOut(account.serverAddress, account.username);
      onaccountschange(remaining);
      if (remaining.length === 0) onclose();
    } catch (error: unknown) {
      actionError = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }

  async function createInvite(account: Account): Promise<void> {
    if (busy) return;
    busy = true;
    actionError = undefined;
    copied = false;
    try {
      const created = await bridge.accounts.createInvite(account.serverAddress, account.username);
      activeInvite = { key: keyOf(account), link: formatInviteLink(account.serverAddress, created.token) };
    } catch (error: unknown) {
      actionError = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }

  async function copyInvite(link: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
      if (copiedTimer !== undefined) window.clearTimeout(copiedTimer);
      copiedTimer = window.setTimeout(() => {
        copied = false;
        copiedTimer = undefined;
      }, 1800);
    } catch {
      // Fallback: user can still click-select the monospace code element.
    }
  }
</script>

<svelte:window onkeydown={trapFocus} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onclose}>
  <div
    bind:this={dialogEl}
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-label="Accounts"
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
  >
    <header class="head">
      <h2>Accounts</h2>
      <button type="button" class="close-btn" aria-label="Close" onclick={onclose}>
        <Icon name="close" />
      </button>
    </header>

    <div class="body">
      {#if actionError !== undefined}
        <div class="alert" role="alert">{actionError}</div>
      {/if}

      <ul class="list">
        {#each accounts as account (keyOf(account))}
          {@const key = keyOf(account)}
          {@const hasInvite = activeInvite?.key === key}
          <li class="account-card">
            <div class="card-main">
              <span class="avatar" aria-hidden="true">
                {avatarInitial(account)}
              </span>

              <div class="meta">
                <div class="name-row">
                  <strong>{account.displayName}</strong>
                  <span class="handle">@{account.username}</span>
                </div>
                <div class="server-row">
                  <span class="server-name">{account.serverName}</span>
                  <span class="sep" aria-hidden="true">·</span>
                  <span class="mono host">{hostOf(account.serverAddress)}</span>
                  {#if account.role === "admin"}
                    <span class="sep" aria-hidden="true">·</span>
                    <span class="role-admin">Admin</span>
                  {/if}
                </div>
              </div>

              <div class="row-actions">
                {#if account.role === "admin"}
                  <button
                    type="button"
                    class="invite-btn"
                    class:active={hasInvite}
                    disabled={busy}
                    onclick={() => void createInvite(account)}
                  >
                    Invite
                  </button>
                {/if}
                <button type="button" class="quiet logout-btn" disabled={busy} onclick={() => void logOut(account)}>
                  Log out
                </button>
              </div>
            </div>

            {#if hasInvite && activeInvite !== undefined}
              {@const link = activeInvite.link}
              <div class="invite-drawer">
                <div class="invite-head">
                  <span class="invite-title">One-time invite link</span>
                  <div class="invite-controls">
                    <button
                      type="button"
                      class="quiet drawer-action"
                      disabled={busy}
                      onclick={() => void createInvite(account)}
                    >
                      Regenerate
                    </button>
                    <button type="button" class="quiet drawer-action" onclick={() => (activeInvite = undefined)}>
                      Dismiss
                    </button>
                  </div>
                </div>
                <div class="invite-box">
                  <code class="mono invite-code">{link}</code>
                  <button type="button" class="copy-btn" onclick={() => void copyInvite(link)}>
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    </div>

    <footer class="foot">
      <button type="button" class="primary add-btn" disabled={busy} onclick={onadd}>Add a server</button>
    </footer>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    background: rgb(16 14 12 / 0.55);
  }

  .dialog {
    display: flex;
    flex-direction: column;
    gap: 18px;
    width: min(560px, 100% - 32px);
    max-height: calc(100dvh - 48px);
    padding: 22px 24px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 16px;
    box-shadow: var(--dialog-shadow);
    overflow: hidden;
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex: none;
  }

  .head h2 {
    font-size: 18px;
    font-weight: 600;
    letter-spacing: -0.02em;
  }

  .close-btn {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border: none;
    border-radius: 8px;
  }

  .close-btn:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .account-card {
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
    overflow: hidden;
  }

  .card-main {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 16px;
  }

  .avatar {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 9px;
    font-size: 14px;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid var(--bg-4);
    flex: none;
  }

  .meta {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    flex: 1;
  }

  .name-row {
    display: flex;
    align-items: baseline;
    gap: 7px;
    min-width: 0;
  }

  .name-row strong {
    color: var(--tx);
    font-size: 14.5px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .handle {
    font-size: 12.5px;
    color: var(--tx-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .server-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
    font-size: 12.5px;
    color: var(--tx-3);
  }

  .server-name {
    color: var(--tx-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sep {
    opacity: 0.45;
    flex: none;
  }

  .host {
    font-size: 12px;
    color: var(--tx-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .role-admin {
    font-size: 12px;
    font-weight: 500;
    color: var(--accent-text);
    flex: none;
  }

  .row-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }

  .invite-btn {
    padding: 7px 14px;
    font-size: 13px;
    font-weight: 500;
    color: var(--tx);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 9px;
  }

  .invite-btn:hover:not(:disabled) {
    background: var(--bg-3);
    border-color: var(--bg-5);
  }

  .invite-btn.active {
    color: var(--tx);
    background: var(--bg-3);
    border-color: var(--bg-5);
  }

  .logout-btn {
    padding: 7px 10px;
    font-size: 13px;
    color: var(--tx-3);
  }

  .logout-btn:hover:not(:disabled) {
    color: var(--tx);
  }

  .invite-drawer {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px 16px;
    border-top: 1px solid var(--bg-4);
  }

  .invite-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .invite-title {
    font-size: 12.5px;
    color: var(--tx-3);
  }

  .invite-controls {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: none;
  }

  .drawer-action {
    padding: 0;
    font-size: 12.5px;
    color: var(--tx-3);
  }

  .drawer-action:hover:not(:disabled) {
    color: var(--tx);
  }

  .invite-box {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 5px 5px 12px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 10px;
  }

  .invite-code {
    flex: 1;
    min-width: 0;
    font-size: 12.5px;
    color: var(--tx-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    user-select: all;
  }

  .copy-btn {
    flex: none;
    padding: 5px 12px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid var(--bg-4);
    border-radius: 7px;
  }

  .copy-btn:hover {
    background: var(--bg-4);
  }

  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex: none;
  }

  .add-btn {
    padding: 9px 16px;
    font-size: 13.5px;
    font-weight: 600;
    border-radius: 10px;
  }

  @media (max-width: 520px) {
    .dialog {
      padding: 20px 18px;
    }

    .card-main {
      flex-wrap: wrap;
    }

    .row-actions {
      flex-basis: 100%;
      justify-content: flex-end;
    }
  }

  @media (pointer: coarse) {
    .close-btn {
      width: 44px;
      height: 44px;
      margin: -8px;
    }

    .invite-btn,
    .copy-btn {
      min-height: 44px;
    }

    .drawer-action {
      min-height: 44px;
      padding: 0 8px;
    }
  }
</style>
