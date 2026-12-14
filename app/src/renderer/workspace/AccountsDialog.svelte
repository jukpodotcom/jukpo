<!-- Modal dialog for managing connected Accounts on Desktop with inline per-account invite generation and copy. -->
<script lang="ts">
  import { initialOf, type Account, type Bridge } from "../../bridge";
  import { formatInviteLink } from "../../server-address";
  import Icon from "./Icon.svelte";

  let {
    bridge,
    accounts,
    layout = "desktop",
    onadd,
    onaccountschange,
    onclose,
  }: {
    bridge: Bridge;
    accounts: readonly Account[];
    layout?: "desktop" | "mobile";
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
<div class="backdrop" class:mobile={layout === "mobile"} onclick={onclose}>
  <div
    bind:this={dialogEl}
    class="dialog"
    class:mobile={layout === "mobile"}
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
    background: var(--modal-backdrop);
    backdrop-filter: blur(6px);
  }

  .dialog {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(480px, 100% - 32px);
    max-height: calc(100dvh - 48px);
    padding: 14px 16px;
    background: var(--bg-2);
    border-radius: 10px;
    overflow: hidden;
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex: none;
  }

  .head h2 {
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.015em;
  }

  .close-btn {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    margin-right: -4px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border: none;
    border-radius: 6px;
  }

  .close-btn:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .account-card {
    background: var(--bg-3);
    border-radius: 8px;
    overflow: hidden;
  }

  .card-main {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
  }

  .avatar {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 7px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg-4);
    flex: none;
  }

  .meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1;
  }

  .name-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
  }

  .name-row strong {
    color: var(--tx);
    font-size: 13px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .handle {
    font-size: 11.5px;
    color: var(--tx-4);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .server-row {
    display: flex;
    align-items: baseline;
    gap: 5px;
    min-width: 0;
    font-size: 11.5px;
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
    font-size: 11px;
    color: var(--tx-4);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .role-admin {
    font-size: 11px;
    font-weight: 500;
    color: var(--accent-text);
    flex: none;
  }

  .row-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
  }

  .invite-btn {
    padding: 4px 10px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-2);
    background: var(--bg-2);
    border-radius: 6px;
  }

  .invite-btn:hover:not(:disabled),
  .invite-btn.active {
    color: var(--tx);
    background: var(--bg-4);
  }

  .logout-btn {
    padding: 4px 8px;
    font-size: 12px;
    color: var(--tx-3);
  }

  .logout-btn:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-4);
  }

  .invite-drawer {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 0 12px 10px;
  }

  .invite-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .invite-title {
    font-size: 11.5px;
    color: var(--tx-3);
  }

  .invite-controls {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: none;
  }

  .drawer-action {
    padding: 0;
    font-size: 11.5px;
    color: var(--tx-3);
  }

  .drawer-action:hover:not(:disabled) {
    color: var(--tx);
    background: transparent;
  }

  .invite-box {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 4px 4px 9px;
    background: var(--bg-2);
    border-radius: 6px;
  }

  .invite-code {
    flex: 1;
    min-width: 0;
    font-size: 11.5px;
    color: var(--tx-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    user-select: all;
  }

  .copy-btn {
    flex: none;
    padding: 3px 9px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx);
    background: var(--bg-3);
    border-radius: 5px;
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
    padding: 5px 11px;
    font-size: 12px;
    font-weight: 600;
    border-radius: 6px;
  }

  .backdrop.mobile {
    place-items: stretch;
    background: var(--bg);
    backdrop-filter: none;
  }

  .dialog.mobile {
    gap: 0;
    width: 100%;
    height: calc(100dvh - var(--keyboard-inset, 0px));
    max-height: none;
    padding: 0;
    background: var(--bg);
    border-radius: 0;
  }

  .dialog.mobile .head {
    min-height: calc(52px + env(safe-area-inset-top));
    padding: calc(env(safe-area-inset-top) + 4px) max(16px, env(safe-area-inset-right)) 8px
      max(16px, env(safe-area-inset-left));
    border-bottom: 1px solid var(--bg-3);
  }

  .dialog.mobile .head h2 {
    font-size: 17px;
  }

  .dialog.mobile .body {
    padding: 14px max(16px, env(safe-area-inset-right)) 16px max(16px, env(safe-area-inset-left));
  }

  .dialog.mobile .foot {
    padding: 10px max(16px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
    border-top: 1px solid var(--bg-3);
  }

  .dialog.mobile .add-btn {
    width: 100%;
    min-height: 44px;
    font-size: 15px;
  }

  .dialog.mobile .card-main {
    flex-wrap: wrap;
  }

  .dialog.mobile .row-actions {
    flex-basis: 100%;
    justify-content: flex-end;
  }

  @media (max-width: 520px) {
    .dialog:not(.mobile) {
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
