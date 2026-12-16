<!--
  UnlockSpaces: covers a Space the Lease locked (D7) until the Account's Password, checked on this Device alone, opens
  every shared Space it holds.
-->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { Account } from "../../bridge";
  import Icon from "./Icon.svelte";

  let {
    account,
    spaceName,
    onunlock,
  }: {
    account: Account;
    spaceName: string;
    /** Resolves whether the Password opened the Account's Spaces. */
    onunlock: (password: string) => Promise<boolean>;
  } = $props();

  let password = $state("");
  let busy = $state(false);
  let errorMessage = $state<string>();
  let input = $state<HTMLInputElement>();

  onMount(() => input?.focus());

  async function unlock(): Promise<void> {
    if (busy || password === "") return;
    busy = true;
    errorMessage = undefined;
    try {
      if (await onunlock(password)) return;
      errorMessage = "That password isn't right. Try again.";
    } catch (error: unknown) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
    password = "";
    await tick();
    input?.focus();
  }
</script>

<section class="gate" aria-labelledby="unlock-title">
  <div class="card">
    <span class="mark" aria-hidden="true"><Icon name="lock" /></span>
    <h2 id="unlock-title">{spaceName} is locked</h2>
    <p>
      This device hasn't reached <strong>{account.serverName}</strong> in over 7 days, so its shared spaces are locked.
    </p>
    <p>Enter your password to open them offline. They unlock on their own once this device syncs again.</p>
    <div class="who">
      <span class="name">{account.displayName}</span>
      <span class="meta">@{account.username} · {account.serverName}</span>
    </div>
    <form
      onsubmit={(event) => {
        event.preventDefault();
        void unlock();
      }}
    >
      <label class="sr-only" for="unlock-password">Password</label>
      <input
        bind:this={input}
        id="unlock-password"
        type="password"
        placeholder="Password"
        autocomplete="current-password"
        aria-invalid={errorMessage !== undefined}
        aria-describedby={errorMessage !== undefined ? "unlock-error" : undefined}
        bind:value={password}
        disabled={busy}
      />
      <button type="submit" class="primary" disabled={busy || password === ""}>Unlock</button>
    </form>
    {#if errorMessage !== undefined}
      <p id="unlock-error" class="problem" role="alert">{errorMessage}</p>
    {/if}
  </div>
</section>

<style>
  .gate {
    display: grid;
    flex: 1;
    place-items: center;
    min-height: 0;
    /* Clears the alert floating over the top of the sheet, such as the offline one this gate usually comes with. */
    padding: 64px 24px 32px;
    overflow-y: auto;
  }

  .card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    width: min(380px, 100%);
    text-align: center;
  }

  .mark {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    color: var(--accent-text);
    background: var(--accent-tint);
    border-radius: 12px;
  }

  .mark :global(svg) {
    width: 20px;
    height: 20px;
  }

  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--tx);
  }

  p {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--tx-3);
  }

  strong {
    font-weight: 600;
    color: var(--tx-2);
  }

  .who {
    display: flex;
    flex-direction: column;
    gap: 1px;
    width: 100%;
    padding: 8px 12px;
    background: var(--bg-2);
    border-radius: 8px;
  }

  .name {
    font-size: 13px;
    font-weight: 500;
    color: var(--tx);
  }

  .meta {
    font-size: 11.5px;
    color: var(--tx-3);
  }

  form {
    display: flex;
    gap: 6px;
    width: 100%;
  }

  input {
    flex: 1;
    min-width: 0;
    height: 32px;
  }

  .primary {
    height: 32px;
    padding-inline: 14px;
  }

  .problem {
    align-self: flex-start;
    color: var(--ember-text);
  }
</style>
