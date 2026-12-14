<!-- Curved browser-style tab strip above the floating paper sheet, with drag-to-reorder and context menu. -->
<script lang="ts">
  import { tabNoteId, type TabStrip } from "../tabs";
  import { tooltip } from "../tooltip.svelte";
  import ContextMenu, { type MenuAction } from "./ContextMenu.svelte";
  import Icon from "./Icon.svelte";

  let {
    tabs,
    noteInfo,
    inactive = false,
    onselect,
    onclose,
    oncloseothers,
    onadd,
    onmove,
  }: {
    tabs: TabStrip;
    noteInfo: (noteId: string) => { title: string; icon: string | null };
    inactive?: boolean;
    onselect: (index: number) => void;
    onclose: (index: number) => void;
    oncloseothers: (index: number) => void;
    onadd: () => void;
    onmove: (fromIndex: number, toGap: number) => void;
  } = $props();

  const tabMime = "application/x-jukpo-tab";
  const newTabKeys = document.documentElement.dataset.platform === "mac" ? "⌘T" : "Ctrl+T";

  let dragging = $state<number | undefined>(undefined);
  let dropGap = $state<number | undefined>(undefined);
  let menu = $state<{ index: number; label: string; at: { x: number; y: number } } | undefined>(undefined);

  function gapAt(container: HTMLElement, x: number): number {
    const items = [...container.querySelectorAll(".tab")];
    const index = items.findIndex((el) => {
      const rect = el.getBoundingClientRect();
      return x < rect.left + rect.width / 2;
    });
    return index === -1 ? items.length : index;
  }

  function handleDragOver(event: DragEvent & { currentTarget: HTMLElement }): void {
    if (!event.dataTransfer?.types.includes(tabMime)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const gap = gapAt(event.currentTarget, event.clientX);
    dropGap = dragging !== undefined && (gap === dragging || gap === dragging + 1) ? undefined : gap;
  }

  function handleDrop(event: DragEvent & { currentTarget: HTMLElement }): void {
    if (!event.dataTransfer?.types.includes(tabMime) || dragging === undefined) return;
    event.preventDefault();
    const gap = gapAt(event.currentTarget, event.clientX);
    const from = dragging;
    dragging = undefined;
    dropGap = undefined;
    onmove(from, gap);
  }

  function tabMenuActions(index: number): MenuAction[] {
    const actions: MenuAction[] = [{ label: "Close tab", icon: "close", run: () => onclose(index) }];
    if (tabs.tabs.length > 1) {
      actions.push({ label: "Close other tabs", icon: "close", run: () => oncloseothers(index) });
    }
    return actions;
  }
</script>

<div
  class="bar"
  role="presentation"
  ondragover={handleDragOver}
  ondragleave={(event) => {
    const into = event.relatedTarget;
    if (!(into instanceof Node && event.currentTarget.contains(into))) dropGap = undefined;
  }}
  ondrop={handleDrop}
>
  <div
    class="tabs"
    role="tablist"
    aria-label="Open pages"
    onwheel={(event) => {
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.currentTarget.scrollLeft += event.deltaY;
      }
    }}
  >
    {#each tabs.tabs as tab, index (index)}
      {@const noteId = tabNoteId(tab)}
      {@const info = noteId === null ? undefined : noteInfo(noteId)}
      {@const label = info?.title ?? "New tab"}
      {@const selected = !inactive && index === tabs.active}
      <div
        class="tab"
        class:active={selected}
        role="presentation"
        draggable="true"
        ondragstart={(event) => {
          menu = undefined;
          dragging = index;
          event.dataTransfer?.setData(tabMime, label);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
        }}
        ondragend={() => {
          dragging = undefined;
          dropGap = undefined;
        }}
        oncontextmenu={(event) => {
          event.preventDefault();
          menu = { index, label, at: { x: event.clientX, y: event.clientY } };
        }}
      >
        {#if dropGap === index}
          <span class="drop" aria-hidden="true"></span>
        {/if}
        <button
          type="button"
          class="tab-btn"
          role="tab"
          aria-selected={selected}
          title={label}
          onclick={() => onselect(index)}
          onauxclick={(event) => {
            if (event.button === 1) onclose(index);
          }}
        >
          {#if info !== undefined}
            <Icon name="note" icon={info.icon} />
          {/if}
          <span class="tab-label">{label}</span>
        </button>
        <button type="button" class="close" aria-label="Close {label}" onclick={() => onclose(index)}>
          <Icon name="close" />
        </button>
        {#if dropGap === tabs.tabs.length && index === tabs.tabs.length - 1}
          <span class="drop after" aria-hidden="true"></span>
        {/if}
      </div>
    {/each}
  </div>

  <button
    type="button"
    class="add"
    aria-label="New tab"
    {@attach tooltip({ label: "New tab", keys: newTabKeys, side: "bottom" })}
    onclick={onadd}
  >
    <Icon name="plus" />
  </button>
</div>

{#if menu !== undefined}
  <ContextMenu
    label={menu.label}
    at={menu.at}
    actions={tabMenuActions(menu.index)}
    onclose={() => (menu = undefined)}
  />
{/if}

<style>
  .bar {
    display: flex;
    flex: 1;
    align-items: flex-end;
    min-width: 0;
    height: var(--tab-row);
  }

  .tabs {
    display: flex;
    flex: 0 1 auto;
    align-items: flex-end;
    gap: 2px;
    min-width: 0;
    padding: 0 8px 0 0;
    overflow-x: auto;
    scrollbar-width: none;
    scroll-padding-inline: 8px;
  }

  .bar:not(:first-child) .tabs {
    padding-left: 8px;
  }

  .tab {
    position: relative;
    display: flex;
    flex: 0 1 180px;
    align-items: center;
    width: 180px;
    min-width: 120px;
    height: 26px;
    margin-bottom: 4px;
    padding-right: 6px;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 7px;
  }

  .tab:hover:not(.active) {
    color: var(--tx-2);
    background: var(--bg-4);
  }

  .tab.active {
    z-index: 1;
    height: 30px;
    margin-bottom: 0;
    color: var(--tx);
    background: var(--bg);
    border-radius: 8px 8px 0 0;
  }

  .tab.active::before,
  .tab.active::after {
    content: "";
    position: absolute;
    bottom: 0;
    width: 8px;
    height: 8px;
    pointer-events: none;
  }

  .tab.active::before {
    left: -8px;
    border-bottom-right-radius: 8px;
    box-shadow: 4px 4px 0 4px var(--bg);
  }

  .bar:first-child .tab.active:first-child::before {
    display: none;
  }

  .tab.active::after {
    right: -8px;
    border-bottom-left-radius: 8px;
    box-shadow: -4px 4px 0 4px var(--bg);
  }

  .tab-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 4px 0 14px;
    font-size: 13px;
    color: inherit;
    text-align: left;
    background: none;
  }

  .tab-btn :global(svg) {
    color: var(--tx-4);
  }

  .tab-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .close {
    display: grid;
    place-items: center;
    padding: 3px;
    color: var(--tx-4);
    background: none;
    border-radius: 5px;
    visibility: hidden;
  }

  .tab:hover .close,
  .tab.active .close,
  .close:focus-visible {
    visibility: visible;
  }

  .close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .close :global(svg) {
    width: 13px;
    height: 13px;
  }

  .add {
    display: grid;
    flex: none;
    place-items: center;
    margin-bottom: 2px;
    padding: 5px;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .add:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .drop {
    position: absolute;
    top: 4px;
    bottom: 4px;
    left: -2px;
    z-index: 2;
    width: 2px;
    background: var(--accent);
    border-radius: 1px;
    pointer-events: none;
  }

  .drop.after {
    right: -2px;
    left: auto;
  }
</style>
