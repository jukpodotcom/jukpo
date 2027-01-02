<!--
  Modal frame for a Space's dialogs: hides the backdrop, Escape, Tab trapping, and returning focus to whatever opened
  it, however it closes, and fills a phone's screen. The element marked `data-autofocus` takes focus first.
-->
<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { rememberOpener, scheduleFocusReturn } from "../focus-return";
  import Icon from "./Icon.svelte";

  let {
    title,
    subtitle,
    width = 460,
    onescape,
    onclose,
    children,
    footer,
  }: {
    title: string;
    /** The Space's name, shown quietly beside the title. */
    subtitle?: string;
    width?: number;
    /** Takes Escape before it closes the dialog, such as to cancel an inline confirmation; true when it did. */
    onescape?: () => boolean;
    onclose: () => void;
    children: Snippet;
    footer?: Snippet;
  } = $props();

  const previous = document.activeElement;
  let dialogEl = $state<HTMLDivElement>();

  onMount(() => {
    if (dialogEl !== undefined) rememberOpener(dialogEl, previous);
    const first = dialogEl?.querySelector<HTMLElement>("[data-autofocus]");
    (first ?? dialogEl)?.focus();
    return () => scheduleFocusReturn(previous);
  });

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (onescape?.() !== true) onclose();
      return;
    }
    if (event.key !== "Tab" || dialogEl === undefined) return;
    const focusables = [
      ...dialogEl.querySelectorAll<HTMLElement>(
        "button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, " +
          '[tabindex]:not([tabindex="-1"])',
      ),
    ];
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (first === undefined || last === undefined) {
      event.preventDefault();
      return;
    }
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
  onclick={(event) => {
    if (event.target === event.currentTarget) onclose();
  }}
>
  <div
    bind:this={dialogEl}
    class="dialog"
    style:--dialog-width="{width}px"
    role="dialog"
    aria-modal="true"
    aria-label={title}
    tabindex="-1"
  >
    <header>
      <div class="title-group">
        <h2>{title}</h2>
        {#if subtitle !== undefined}<span class="subtitle">{subtitle}</span>{/if}
      </div>
      <button type="button" class="close" aria-label="Close" onclick={onclose}>
        <Icon name="close" />
      </button>
    </header>
    <div class="body">
      {@render children()}
    </div>
    {#if footer !== undefined}
      <footer>{@render footer()}</footer>
    {/if}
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
    width: min(var(--dialog-width), 100% - 32px);
    max-height: calc(100dvh - 48px);
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 10px;
    box-shadow: var(--dialog-shadow);
    outline: none;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px 4px;
    flex: none;
  }

  .title-group {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  h2 {
    margin: 0;
    font-size: 1.4rem;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--tx);
    white-space: nowrap;
  }

  .subtitle {
    overflow: hidden;
    font-size: 1.2rem;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .close {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    margin-right: -4px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border-radius: 6px;
  }

  .close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-height: 0;
    padding: 10px 16px 14px;
    overflow-y: auto;
    font-size: 1.3rem;
    line-height: 1.45;
    color: var(--tx-2);
  }

  footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    padding: 10px 16px 14px;
    border-top: 1px solid var(--bg-3);
    flex: none;
  }

  /* A phone shows the dialog as a full screen above the keyboard, sized for touch like the theme's controls. */
  @media (pointer: coarse) {
    .close {
      width: 44px;
      height: 44px;
      margin-right: 0;
    }
  }

  @media (max-width: 520px) {
    .backdrop {
      place-items: stretch;
      background: var(--bg);
      backdrop-filter: none;
    }

    .dialog {
      width: 100%;
      height: calc(100dvh - var(--keyboard-inset, 0px));
      max-height: none;
      background: var(--bg);
      border-radius: 0;
    }

    header {
      min-height: calc(52px + env(safe-area-inset-top));
      padding: calc(env(safe-area-inset-top) + 4px) max(10px, env(safe-area-inset-right)) 4px
        max(16px, env(safe-area-inset-left));
      border-bottom: 1px solid var(--bg-3);
    }

    h2 {
      font-size: 1.7rem;
    }

    .subtitle {
      font-size: 1.4rem;
    }

    .close {
      width: 44px;
      height: 44px;
      margin-right: 0;
    }

    .body {
      flex: 1;
      gap: 16px;
      padding: 16px max(16px, env(safe-area-inset-right)) 16px max(16px, env(safe-area-inset-left));
      font-size: 1.5rem;
    }

    footer {
      flex-wrap: wrap;
      padding: 10px max(16px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom))
        max(16px, env(safe-area-inset-left));
    }
  }
</style>
