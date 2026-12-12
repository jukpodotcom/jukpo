<script lang="ts">
  import type { Account, Bridge } from "../bridge";
  import { formatInviteLink } from "../server-address";
  import Mark from "./Mark.svelte";

  let {
    bridge,
    accounts,
    onadd,
    onaccountschange,
  }: {
    bridge: Bridge;
    accounts: readonly Account[];
    onadd: () => void;
    onaccountschange: (next: Account[]) => void;
  } = $props();

  let busy = $state(false);
  let inviteLink = $state<string | undefined>(undefined);
  let actionError = $state<string | undefined>(undefined);

  const keyOf = (account: Account) => `${account.username}@${account.serverAddress}`;

  async function logOut(account: Account): Promise<void> {
    if (busy) return;
    busy = true;
    actionError = undefined;
    inviteLink = undefined;
    try {
      const remaining = await bridge.accounts.logOut(account.serverAddress, account.username);
      onaccountschange(remaining);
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
    try {
      const created = await bridge.accounts.createInvite(account.serverAddress, account.username);
      inviteLink = formatInviteLink(account.serverAddress, created.token);
    } catch (error: unknown) {
      actionError = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }
</script>

<section class="card shell">
  <header class="shell-header">
    <div class="brand-lockup">
      <div class="brand-tile">
        <Mark />
      </div>
      <div class="brand-text">
        <span class="brand-name">JUKPO</span>
        <span class="brand-sub">Accounts</span>
      </div>
    </div>
    <button type="button" class="secondary" disabled={busy} onclick={onadd}>Add a server</button>
  </header>

  <h1>Signed in</h1>
  <p class="lead">Your connected Jukpo accounts on this device.</p>

  {#if actionError !== undefined}
    <div class="alert" role="alert">{actionError}</div>
  {/if}

  {#if inviteLink !== undefined}
    <div class="invite-box">
      <span class="hint">One-time invite link</span>
      <code class="mono">{inviteLink}</code>
    </div>
  {/if}

  <ul class="account-list">
    {#each accounts as account (keyOf(account))}
      <li class="account-row">
        <div class="account-meta">
          <strong>{account.displayName}</strong>
          <span class="hint">@{account.username} · {account.serverName} ({account.role})</span>
        </div>
        <div class="account-actions">
          {#if account.role === "admin"}
            <button type="button" class="secondary" disabled={busy} onclick={() => createInvite(account)}>
              Create invite
            </button>
          {/if}
          <button type="button" class="quiet" disabled={busy} onclick={() => logOut(account)}>Log out</button>
        </div>
      </li>
    {/each}
  </ul>
</section>

<style>
  .shell {
    width: min(560px, 100% - 32px);
  }

  .shell-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .invite-box {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 12px;
    margin-bottom: 16px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
  }

  .invite-box code {
    color: var(--tx);
    font-size: 12px;
    user-select: all;
  }

  .account-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .account-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 10px;
  }

  .account-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .account-meta strong {
    color: var(--tx);
  }

  .account-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  @media (max-width: 520px) {
    .shell {
      width: 100%;
    }

    .invite-box,
    .account-row {
      background: var(--bg-2);
    }

    .account-row {
      flex-direction: column;
      align-items: stretch;
    }

    .account-actions {
      justify-content: flex-end;
    }
  }
</style>
