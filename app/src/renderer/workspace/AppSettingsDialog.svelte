<!--
  Device-local App Settings dialog (Appearance: Mode, Accent, Page width on Desktop, Editor text size, and Theme),
  separate from Account and Server management. Shared by Desktop and Mobile.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { rememberOpener, scheduleFocusReturn } from "../focus-return";
  import Icon from "./Icon.svelte";
  import ThemePicker from "./ThemePicker.svelte";

  let { layout = "desktop", onclose }: { layout?: "desktop" | "mobile"; onclose: () => void } = $props();

  let dialogEl = $state<HTMLDivElement>();
  const previous = document.activeElement;

  onMount(() => {
    if (dialogEl !== undefined) rememberOpener(dialogEl, previous);
    dialogEl?.focus();
    return () => scheduleFocusReturn(previous);
  });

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
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="backdrop"
  class:mobile={layout === "mobile"}
  onclick={(event) => {
    if (event.target === event.currentTarget) onclose();
  }}
>
  <div
    bind:this={dialogEl}
    class="dialog"
    class:mobile={layout === "mobile"}
    role="dialog"
    aria-modal="true"
    aria-label="Settings"
    tabindex="-1"
  >
    <header class="head">
      <div class="titles">
        <h2>Settings</h2>
        <p class="sub">Appearance and reading preferences for this device</p>
      </div>
      <button type="button" class="close" aria-label="Close" onclick={onclose}>
        <Icon name="close" />
      </button>
    </header>
    <div class="body">
      <ThemePicker {layout} />
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: 24px;
    background: var(--modal-backdrop);
  }

  .backdrop.mobile {
    padding: 0;
    display: flex;
    background: var(--bg);
  }

  .dialog {
    display: flex;
    flex-direction: column;
    width: min(640px, 100%);
    max-height: min(82vh, 720px);
    overflow: hidden;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 14px;
    box-shadow: var(--dialog-shadow);
  }

  .dialog.mobile {
    width: 100%;
    height: 100dvh;
    max-height: none;
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }

  .dialog:focus {
    outline: none;
  }

  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 18px 20px 14px;
    border-bottom: 1px solid var(--bg-3);
  }

  .dialog.mobile .head {
    align-items: center;
    padding: calc(env(safe-area-inset-top) + 12px) max(16px, env(safe-area-inset-right)) 12px
      max(16px, env(safe-area-inset-left));
  }

  .titles {
    min-width: 0;
  }

  h2 {
    margin: 0;
    font-size: 16px;
    color: var(--tx);
  }

  .sub {
    margin: 2px 0 0;
    font-size: 12.5px;
    color: var(--tx-3);
  }

  .close {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    color: var(--tx-3);
    background: transparent;
    flex: none;
  }

  .dialog.mobile .close {
    width: 44px;
    height: 44px;
  }

  .close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 18px 20px 24px;
  }

  .dialog.mobile .body {
    padding: 16px max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
  }
</style>
