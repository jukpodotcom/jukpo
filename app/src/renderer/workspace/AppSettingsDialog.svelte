<!--
  Device-local App Settings dialog (Appearance: Mode, Theme, Accent color; Reading & Editor: Page width on Desktop and
  Editor text size), separate from Account and Server management. Shared by Desktop and Mobile.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { rememberOpener, scheduleFocusReturn } from "../focus-return";
  import { themeChoice } from "../theme-choice.svelte";
  import Icon from "./Icon.svelte";
  import ThemePicker from "./ThemePicker.svelte";

  let { layout = "desktop", onclose }: { layout?: "desktop" | "mobile"; onclose: () => void } = $props();

  let dialogEl = $state<HTMLDivElement>();
  let restored = $state(false);
  let resetTimer: number | undefined;
  const previous = document.activeElement;

  onMount(() => {
    if (dialogEl !== undefined) rememberOpener(dialogEl, previous);
    dialogEl?.focus();
    return () => {
      if (resetTimer !== undefined) window.clearTimeout(resetTimer);
      scheduleFocusReturn(previous);
    };
  });

  function resetDefaults(): void {
    themeChoice.reset();
    restored = true;
    if (resetTimer !== undefined) window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      restored = false;
      resetTimer = undefined;
    }, 1600);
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

    <div class="body-wrap">
      <div class="body">
        <ThemePicker {layout} />
      </div>
      <div class="scroll-fade" aria-hidden="true"></div>
    </div>

    <footer class="foot">
      <div class="foot-note">
        <span class="foot-dot" aria-hidden="true"></span>
        <span>Stored locally on this device</span>
      </div>
      <button type="button" class="reset-btn" class:restored onclick={resetDefaults}>
        {restored ? "Defaults restored" : "Reset to defaults"}
      </button>
    </footer>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: grid;
    place-items: center;
    padding: 20px;
    background: var(--modal-backdrop);
    backdrop-filter: blur(5px);
    -webkit-backdrop-filter: blur(5px);
  }

  .backdrop.mobile {
    padding: 0;
    display: flex;
    background: var(--bg);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  .dialog {
    display: flex;
    flex-direction: column;
    width: min(680px, 100%);
    max-height: 90dvh;
    overflow: hidden;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 16px;
    box-shadow: var(--dialog-shadow);
  }

  .dialog.mobile {
    width: 100%;
    height: 100dvh;
    max-height: none;
    background: var(--bg);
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
    gap: 16px;
    padding: 20px 24px 16px;
    border-bottom: 1px solid var(--bg-3);
    flex: none;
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
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.015em;
    line-height: 1.3;
    color: var(--tx);
  }

  .sub {
    margin: 2px 0 0;
    font-size: 13px;
    color: var(--tx-3);
  }

  .close {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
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

  .body-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 20px 24px 32px;
  }

  .dialog.mobile .body {
    padding: 18px max(16px, env(safe-area-inset-right)) 32px max(16px, env(safe-area-inset-left));
  }

  .scroll-fade {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    height: 24px;
    pointer-events: none;
    background: linear-gradient(to bottom, transparent, var(--bg-2));
  }

  .dialog.mobile .scroll-fade {
    background: linear-gradient(to bottom, transparent, var(--bg));
  }

  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 24px;
    border-top: 1px solid var(--bg-3);
    background: var(--bg-2);
    flex: none;
  }

  .dialog.mobile .foot {
    padding: 12px max(16px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
    background: var(--bg);
  }

  .foot-note {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--tx-4);
  }

  .foot-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    flex: none;
  }

  .reset-btn {
    padding: 6px 12px;
    border-radius: 8px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
  }

  .dialog.mobile .reset-btn {
    min-height: 44px;
    font-size: 13.5px;
  }

  .reset-btn:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .reset-btn.restored {
    color: var(--accent-text);
  }
</style>
