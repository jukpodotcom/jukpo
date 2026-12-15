<!-- Browser-style tab strip with drag-to-reorder, cross-pane drag transfers, split toggle, and context menu. -->
<script lang="ts">
  import type { PaneSide } from "../split-layout";
  import { tabNoteId, type TabStrip } from "../tabs";
  import { tooltip } from "../tooltip.svelte";
  import ContextMenu, { type MenuAction } from "./ContextMenu.svelte";
  import Icon from "./Icon.svelte";

  export type DraggedTab = { readonly side: PaneSide; readonly index: number };

  let {
    tabs,
    noteInfo,
    pane = "left",
    inactive = false,
    activePane = true,
    split = false,
    draggingTab,
    onselect,
    onclose,
    oncloseothers,
    onadd,
    onmove,
    onmoveacross,
    onsplit,
    ontogglesplit,
    ondragtab,
  }: {
    tabs: TabStrip;
    noteInfo: (noteId: string) => { title: string; icon: string | null };
    pane?: PaneSide;
    inactive?: boolean;
    activePane?: boolean;
    split?: boolean;
    draggingTab?: DraggedTab;
    onselect: (index: number) => void;
    onclose: (index: number) => void;
    oncloseothers: (index: number) => void;
    onadd: () => void;
    onmove: (fromIndex: number, toGap: number) => void;
    onmoveacross?: (fromSide: PaneSide, fromIndex: number, toGap: number) => void;
    onsplit?: (index: number) => void;
    ontogglesplit?: () => void;
    ondragtab?: (tab: DraggedTab | undefined) => void;
  } = $props();

  const tabMime = "application/x-jukpo-tab";
  const mac = document.documentElement.dataset.platform === "mac";
  const newTabKeys = mac ? "⌘T" : "Ctrl+T";
  const splitKeys = mac ? "⌘\\" : "Ctrl+\\";

  let localDragging = $state<number | undefined>(undefined);
  let dropGap = $state<number | undefined>(undefined);
  let menu = $state<{ index: number; label: string; at: { x: number; y: number } } | undefined>(undefined);

  function currentDrag(): DraggedTab | undefined {
    if (draggingTab !== undefined) return draggingTab;
    return localDragging !== undefined ? { side: pane, index: localDragging } : undefined;
  }

  function gapAt(container: HTMLElement, x: number): number {
    const items = [...container.querySelectorAll(".tab")];
    const index = items.findIndex((el) => {
      const rect = el.getBoundingClientRect();
      return x < rect.left + rect.width / 2;
    });
    return index === -1 ? items.length : index;
  }

  function handleDragOver(event: DragEvent & { currentTarget: HTMLElement }): void {
    const drag = currentDrag();
    if (!event.dataTransfer?.types.includes(tabMime) || drag === undefined) return;
    if (drag.side !== pane && onmoveacross === undefined) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const gap = gapAt(event.currentTarget, event.clientX);
    dropGap = drag.side === pane && (gap === drag.index || gap === drag.index + 1) ? undefined : gap;
  }

  function handleDrop(event: DragEvent & { currentTarget: HTMLElement }): void {
    const drag = currentDrag();
    if (!event.dataTransfer?.types.includes(tabMime) || drag === undefined) return;
    event.preventDefault();
    const gap = gapAt(event.currentTarget, event.clientX);
    localDragging = undefined;
    dropGap = undefined;
    ondragtab?.(undefined);
    if (drag.side === pane) {
      onmove(drag.index, gap);
    } else {
      onmoveacross?.(drag.side, drag.index, gap);
    }
  }

  function tabMenuActions(index: number): MenuAction[] {
    const actions: MenuAction[] = [];
    if (onsplit !== undefined) {
      actions.push({
        label: split ? "Move to other pane" : "Split right",
        icon: "split",
        run: () => onsplit(index),
      });
    }
    actions.push({ label: "Close tab", icon: "close", run: () => onclose(index) });
    if (tabs.tabs.length > 1) {
      actions.push({ label: "Close other tabs", icon: "close", run: () => oncloseothers(index) });
    }
    return actions;
  }
</script>

<div
  class="bar"
  class:inactive-pane={!activePane}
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
    aria-label={split ? `Open pages (${pane} pane)` : "Open pages"}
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
          localDragging = index;
          ondragtab?.({ side: pane, index });
          event.dataTransfer?.setData(tabMime, JSON.stringify({ side: pane, index }));
          if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
        }}
        ondragend={() => {
          localDragging = undefined;
          dropGap = undefined;
          ondragtab?.(undefined);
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

  {#if ontogglesplit !== undefined}
    <button
      type="button"
      class="split-btn"
      class:active={split}
      aria-label={split ? "Close split view" : "Split view"}
      aria-pressed={split}
      {@attach tooltip({ label: split ? "Close split view" : "Split view", keys: splitKeys, side: "bottom" })}
      onclick={ontogglesplit}
    >
      <Icon name="split" />
    </button>
  {/if}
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
    min-width: 100px;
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

  .bar.inactive-pane .tab.active {
    color: var(--tx-3);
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
    padding: 0 4px 0 10px;
    font-size: 12px;
    font-weight: 500;
    color: inherit;
    text-align: left;
    background: transparent;
    border-radius: 7px;
  }

  .tab-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .close {
    display: grid;
    flex: none;
    place-items: center;
    width: 18px;
    height: 18px;
    padding: 0;
    color: var(--tx-4);
    background: transparent;
    border-radius: 4px;
    opacity: 0;
  }

  .tab:hover .close,
  .tab.active .close,
  .close:focus-visible {
    opacity: 1;
  }

  .close:hover {
    color: var(--tx);
    background: color-mix(in srgb, var(--tx) 10%, transparent);
  }

  .add,
  .split-btn {
    display: grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    margin: 0 0 5px 4px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border-radius: 6px;
  }

  .split-btn {
    margin-left: auto;
    margin-right: 4px;
  }

  .add:hover,
  .split-btn:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .split-btn.active {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .drop {
    position: absolute;
    top: 4px;
    bottom: 4px;
    left: -2px;
    z-index: 2;
    width: 2px;
    background: var(--accent);
    border-radius: 2px;
    pointer-events: none;
  }

  .drop.after {
    right: -2px;
    left: auto;
  }
</style>
