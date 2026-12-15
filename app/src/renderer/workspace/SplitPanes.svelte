<!--
  Lays a Space's split view out as positioned pane columns with draggable, keyboard-resizable dividers between them.
  Each pane's contents come from the caller; a Space without Pages shows only its active pane, full size.
-->
<script lang="ts" module>
  import type { PaneLeaf } from "../split-layout";

  /** One pane the caller fills; `split` says whether it shares the view, and `active` marks where input goes. */
  export type PaneSlot = {
    readonly pane: PaneLeaf;
    readonly label: string;
    readonly split: boolean;
    readonly active: boolean;
    readonly isTopLeft: boolean;
    readonly isTopRight: boolean;
  };
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    computeLayoutGeometry,
    SPLIT_DEFAULT_RATIO,
    SPLIT_MAX_RATIO,
    SPLIT_MIN_RATIO,
    type DividerRect,
    type PaneId,
  } from "../split-layout";
  import type { WorkspaceController } from "../workspace.svelte";

  let {
    tabs,
    hasPages,
    pane,
  }: {
    tabs: WorkspaceController["tabs"];
    hasPages: boolean;
    pane: Snippet<[PaneSlot]>;
  } = $props();

  let host = $state<HTMLDivElement | null>(null);

  /** Whether focus is inside the pane's column. */
  export function holdsFocus(paneId: PaneId): boolean {
    const column = host?.querySelector(`#split-pane-${paneId}`);
    return column?.contains(document.activeElement) === true;
  }
  let stopResize: (() => void) | undefined;

  $effect(() => () => {
    stopResize?.();
    stopResize = undefined;
  });

  const splitOpen = $derived(hasPages && tabs.isSplit);
  const geometry = $derived(computeLayoutGeometry(tabs.layout.root));
  const visiblePanes = $derived(
    hasPages
      ? geometry.panes
      : geometry.panes
          .filter((entry) => entry.pane.id === tabs.layout.activePaneId)
          .map((entry) => ({
            ...entry,
            rect: { left: 0, top: 0, width: 100, height: 100 },
            isTopLeft: true,
            isTopRight: true,
          })),
  );

  function startResize(event: PointerEvent, divider: DividerRect): void {
    const area = host;
    if (event.button !== 0 || area === null) return;
    event.preventDefault();
    stopResize?.();
    const onMove = (moveEvent: PointerEvent) => {
      const rect = area.getBoundingClientRect();
      if (divider.direction === "row") {
        const containerLeft = rect.left + (rect.width * divider.container.left) / 100;
        const containerWidth = (rect.width * divider.container.width) / 100;
        if (containerWidth <= 0) return;
        tabs.setSplitRatio(divider.splitId, (moveEvent.clientX - containerLeft) / containerWidth);
      } else {
        const containerTop = rect.top + (rect.height * divider.container.top) / 100;
        const containerHeight = (rect.height * divider.container.height) / 100;
        if (containerHeight <= 0) return;
        tabs.setSplitRatio(divider.splitId, (moveEvent.clientY - containerTop) / containerHeight);
      }
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      stopResize = undefined;
    };
    stopResize = stop;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  function resizeByKey(event: KeyboardEvent, divider: DividerRect): void {
    const decKey = divider.direction === "row" ? "ArrowLeft" : "ArrowUp";
    const incKey = divider.direction === "row" ? "ArrowRight" : "ArrowDown";
    if (event.key === decKey) {
      event.preventDefault();
      tabs.setSplitRatio(divider.splitId, divider.ratio - 0.05);
    } else if (event.key === incKey) {
      event.preventDefault();
      tabs.setSplitRatio(divider.splitId, divider.ratio + 0.05);
    } else if (event.key === "Home") {
      event.preventDefault();
      tabs.setSplitRatio(divider.splitId, SPLIT_MIN_RATIO);
    } else if (event.key === "End") {
      event.preventDefault();
      tabs.setSplitRatio(divider.splitId, SPLIT_MAX_RATIO);
    }
  }
</script>

<div class="split-panes" bind:this={host}>
  {#each visiblePanes as { pane: leaf, rect, isTopLeft, isTopRight }, paneIndex (leaf.id)}
    <div
      id="split-pane-{leaf.id}"
      class="pane-col"
      class:active-pane={!splitOpen || tabs.layout.activePaneId === leaf.id}
      class:pad-left={splitOpen && rect.left > 0.01}
      class:pad-right={splitOpen && rect.left + rect.width < 99.99}
      class:pad-top={splitOpen && rect.top > 0.01}
      class:pad-bottom={splitOpen && rect.top + rect.height < 99.99}
      role={splitOpen ? "region" : undefined}
      aria-label={splitOpen ? `Pane ${paneIndex + 1}` : undefined}
      data-pane={splitOpen ? `pane-${paneIndex + 1}` : undefined}
      style:left="{rect.left}%"
      style:top="{rect.top}%"
      style:width="{rect.width}%"
      style:height="{rect.height}%"
      onpointerdown={() => {
        if (splitOpen) tabs.focusPane(leaf.id);
      }}
      onfocusin={() => {
        if (splitOpen) tabs.focusPane(leaf.id);
      }}
    >
      {@render pane({
        pane: leaf,
        label: `pane ${paneIndex + 1}`,
        split: splitOpen,
        active: !splitOpen || tabs.layout.activePaneId === leaf.id,
        isTopLeft,
        isTopRight,
      })}
    </div>
  {/each}
  {#each splitOpen ? geometry.dividers : [] as div (div.splitId)}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="split-divider {div.direction}"
      role="separator"
      aria-label={div.direction === "row" ? "Resize split view" : "Resize vertical split"}
      aria-controls="split-pane-{div.firstPaneId}"
      aria-orientation={div.direction === "row" ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(div.ratio * 100)}
      aria-valuemin={Math.round(SPLIT_MIN_RATIO * 100)}
      aria-valuemax={Math.round(SPLIT_MAX_RATIO * 100)}
      tabindex="0"
      style:left={div.direction === "row" ? `calc(${div.rect.left}% - 4px)` : `${div.rect.left}%`}
      style:top={div.direction === "column" ? `calc(${div.rect.top}% - 4px)` : `${div.rect.top}%`}
      style:width={div.direction === "row" ? "8px" : `${div.rect.width}%`}
      style:height={div.direction === "column" ? "8px" : `${div.rect.height}%`}
      onpointerdown={(event) => startResize(event, div)}
      onkeydown={(event) => resizeByKey(event, div)}
      ondblclick={() => tabs.setSplitRatio(div.splitId, SPLIT_DEFAULT_RATIO)}
    ></div>
  {/each}
</div>

<style>
  .split-panes {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }

  .pane-col {
    position: absolute;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .pane-col.pad-left {
    padding-left: 4px;
  }

  .pane-col.pad-right {
    padding-right: 4px;
  }

  .pane-col.pad-top {
    padding-top: 4px;
  }

  .pane-col.pad-bottom {
    padding-bottom: 4px;
  }

  .split-divider {
    position: absolute;
    z-index: 3;
    outline: none;
  }

  .split-divider.row {
    cursor: col-resize;
  }

  .split-divider.column {
    cursor: row-resize;
  }

  .split-divider::after {
    content: "";
    position: absolute;
    background: transparent;
    border-radius: 2px;
    transition: background 120ms ease;
  }

  .split-divider.row::after {
    top: var(--tab-row);
    bottom: 8px;
    left: 3px;
    width: 2px;
  }

  .split-divider.column::after {
    right: 8px;
    left: 8px;
    top: 3px;
    height: 2px;
  }

  .split-divider:hover::after,
  .split-divider:focus-visible::after {
    background: var(--accent);
  }
</style>
