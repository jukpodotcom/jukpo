<!-- Popover for picking a Note or Folder Icon, with Reset to default; centered near the top when not anchored. -->
<script lang="ts">
  import Icon from "./Icon.svelte";
  import IconGrid from "./IconGrid.svelte";

  let {
    kind,
    current,
    at,
    layout = "desktop",
    onchoose,
    onclose,
  }: {
    kind: "note" | "folder";
    current: string | null;
    at?: { x: number; y: number };
    layout?: "desktop" | "mobile";
    onchoose: (icon: string | null) => void;
    onclose: () => void;
  } = $props();

  let popoverEl = $state<HTMLElement | undefined>(undefined);
  let place = $state({ left: 0, top: 0 });

  $effect(() => {
    if (popoverEl === undefined) return;
    const { width, height } = popoverEl.getBoundingClientRect();
    const anchor = at ?? { x: (window.innerWidth - width) / 2, y: 96 };
    place = {
      left: Math.max(8, Math.min(anchor.x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(anchor.y, window.innerHeight - height - 8)),
    };
  });

  function pick(icon: string | null): void {
    if (icon !== current) onchoose(icon);
    onclose();
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
    }
  }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="picker-backdrop" class:mobile={layout === "mobile"} onclick={onclose}>
  <div
    class="picker"
    class:mobile={layout === "mobile"}
    role="dialog"
    aria-modal="true"
    aria-label="Change icon"
    tabindex="-1"
    style:left={layout === "mobile" ? undefined : `${place.left}px`}
    style:top={layout === "mobile" ? undefined : `${place.top}px`}
    bind:this={popoverEl}
    onclick={(event) => event.stopPropagation()}
  >
    {#if layout === "mobile"}
      <div class="picker-head">
        <h2>Change icon</h2>
        <button type="button" class="close-btn" aria-label="Close" onclick={onclose}>
          <Icon name="close" />
        </button>
      </div>
    {/if}
    <IconGrid {current} fill={layout === "mobile"} onchoose={(icon) => pick(icon)} />
    <button type="button" class="reset" onclick={() => pick(null)}>
      <Icon name={kind} />
      <span>Reset to default</span>
    </button>
  </div>
</div>

<style>
  .picker-backdrop {
    position: fixed;
    inset: 0;
    z-index: 45;
  }

  .picker {
    position: fixed;
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-width: calc(100vw - 16px);
    max-height: calc(100dvh - 16px);
    overflow-y: auto;
    padding: 8px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
  }

  .close-btn {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    margin: -10px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border-radius: 8px;
  }

  .reset {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 8px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-2);
    background: transparent;
    border-radius: 6px;
  }

  .reset:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  @media (pointer: coarse), (max-width: 520px) {
    .reset {
      min-height: 44px;
    }
  }

  .picker-backdrop.mobile {
    background: var(--bg);
  }

  .picker.mobile {
    inset: 0;
    width: 100%;
    max-width: none;
    height: calc(100dvh - var(--keyboard-inset, 0px));
    max-height: none;
    gap: 12px;
    padding: calc(env(safe-area-inset-top) + 4px) max(16px, env(safe-area-inset-right))
      max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
    background: var(--bg);
    border: none;
    border-radius: 0;
  }

  .picker.mobile .picker-head {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    min-height: 44px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--bg-3);
  }

  .picker.mobile .picker-head h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
  }

  .picker.mobile .reset {
    margin-top: auto;
    font-size: 15px;
  }
</style>
