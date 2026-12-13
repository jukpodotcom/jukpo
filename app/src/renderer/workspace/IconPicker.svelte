<!-- Popover for picking a Note or Folder Icon, with Reset to default; centered near the top when not anchored. -->
<script lang="ts">
  import Icon from "./Icon.svelte";
  import IconGrid from "./IconGrid.svelte";

  let {
    kind,
    current,
    at,
    onchoose,
    onclose,
  }: {
    kind: "note" | "folder";
    current: string | null;
    at?: { x: number; y: number };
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
<div class="picker-backdrop" onclick={onclose}>
  <div
    class="picker"
    role="dialog"
    aria-modal="true"
    aria-label="Change icon"
    tabindex="-1"
    style:left="{place.left}px"
    style:top="{place.top}px"
    bind:this={popoverEl}
    onclick={(event) => event.stopPropagation()}
  >
    <IconGrid {current} onchoose={(icon) => pick(icon)} />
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
    gap: 8px;
    max-width: calc(100vw - 16px);
    max-height: calc(100dvh - 16px);
    overflow-y: auto;
    padding: 10px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
    box-shadow: var(--shadow);
  }

  .reset {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    font-size: 13px;
    font-weight: 500;
    color: var(--tx-2);
    background: transparent;
    border-radius: 7px;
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
</style>
