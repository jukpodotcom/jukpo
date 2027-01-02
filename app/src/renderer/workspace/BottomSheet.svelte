<!--
  Touch bottom sheet frame for the Mobile editor's sheets: a titled panel over a dimmed backdrop, kept clear of the
  home indicator, with a Cancel button. Escape, the backdrop, or Cancel calls `onclose`; Tab stays inside the sheet.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { label, onclose, children }: { label: string; onclose: () => void; children: Snippet } = $props();

  let sheet = $state<HTMLElement>();

  // A field the content focused on opening keeps the focus.
  $effect(() => {
    if (sheet !== undefined && !sheet.contains(document.activeElement)) sheet.focus();
  });

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
      return;
    }
    if (event.key !== "Tab" || sheet === undefined) return;
    const focusables = [
      ...sheet.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), textarea:not([disabled])"),
    ];
    const first = focusables.at(0);
    const last = focusables.at(-1);
    if (first === undefined || last === undefined) {
      event.preventDefault();
      sheet.focus({ preventScroll: true });
      return;
    }
    const active = document.activeElement;
    const atEdge = event.shiftKey ? active === first || active === sheet : active === last;
    if (atEdge || !sheet.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onclose}>
  <div
    bind:this={sheet}
    class="sheet"
    role="dialog"
    aria-modal="true"
    aria-label={label}
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
  >
    <p class="title">{label}</p>
    {@render children()}
    <button type="button" class="cancel" onclick={onclose}>Cancel</button>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: flex-end;
    background: var(--modal-backdrop);
    backdrop-filter: blur(6px);
  }

  .sheet {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
    max-height: calc(100dvh - var(--keyboard-inset, 0px) - max(24px, env(safe-area-inset-top)));
    margin-bottom: var(--keyboard-inset, 0px);
    padding: 8px max(12px, env(safe-area-inset-right))
      max(12px, calc(env(safe-area-inset-bottom) - var(--keyboard-inset, 0px))) max(12px, env(safe-area-inset-left));
    overflow: hidden;
    color: var(--tx);
    background: var(--bg-2);
    border-radius: 16px 16px 0 0;
  }

  .sheet:focus {
    outline: none;
  }

  .title {
    flex: none;
    margin: 0;
    padding: 8px 12px 0;
    overflow: hidden;
    font-size: 1.3rem;
    font-weight: 600;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cancel {
    flex: none;
    min-height: 50px;
    font-size: 1.55rem;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg);
    border-radius: 12px;
    -webkit-tap-highlight-color: transparent;
  }

  .cancel:active {
    background: var(--bg-3);
  }
</style>
