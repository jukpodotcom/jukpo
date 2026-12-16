<!-- The alert floating at the top of a pane: an error or notice to dismiss, else the Account's connection trouble. -->
<script lang="ts">
  import type { createConnectionAlerts } from "../connection-alerts.svelte";

  let {
    error,
    ondismisserror,
    notice,
    connection,
    onsettings,
  }: {
    error: string | undefined;
    ondismisserror: () => void;
    /** News that needs no action, such as a Space taken away, shown until dismissed. */
    notice?: { message: string; ondismiss: () => void } | undefined;
    connection: ReturnType<typeof createConnectionAlerts>;
    /** Opens Settings on the Account whose connection the alert is about. */
    onsettings: (accountId: string) => void;
  } = $props();
</script>

{#if error !== undefined}
  <div class="floating-alert" role="alert">
    <span>{error}</span>
    <button type="button" class="inline-action" onclick={ondismisserror}>Dismiss</button>
  </div>
{:else if notice !== undefined}
  <div class="floating-alert offline-alert" role="status">
    <span>{notice.message}</span>
    <button type="button" class="inline-action" onclick={notice.ondismiss}>Dismiss</button>
  </div>
{:else if connection.current !== undefined}
  {@const alert = connection.current}
  <div class="floating-alert" class:offline-alert={alert.severity === "offline"} role="status">
    <span>{alert.message}</span>
    <span class="alert-actions">
      {#if alert.showAccounts}
        <button type="button" class="inline-action" onclick={() => onsettings(alert.accountId)}>
          Account settings
        </button>
      {/if}
      <button type="button" class="inline-action" onclick={() => connection.dismiss()}> Dismiss </button>
    </span>
  </div>
{/if}

<style>
  .floating-alert {
    position: absolute;
    inset: 12px 16px auto;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 10px;
    width: fit-content;
    max-width: 560px;
    margin-inline: auto;
    padding: 6px 8px 6px 12px;
    font-size: 13px;
    color: var(--ember-on-tint);
    background: var(--ember-tint);
    border-radius: 8px;
    box-shadow: var(--dialog-shadow);
  }

  .floating-alert.offline-alert {
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid var(--bg-4);
  }

  .floating-alert.offline-alert .inline-action:hover {
    background: var(--bg-4);
  }

  .alert-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
  }
</style>
