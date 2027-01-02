<!-- Searchable Lucide + full Unicode emoji icon grid with optional Icons/Emoji tabs and keyboard navigation. -->
<script lang="ts">
  import { untrack } from "svelte";
  import { isEmojiIcon } from "../../bridge";
  import { searchIconsPrioritized } from "../icon-catalog";
  import Icon from "./Icon.svelte";

  type PickerTab = "lucide" | "emoji";

  let {
    current,
    controlledTab,
    autofocus = true,
    layout = "desktop",
    onchoose,
  }: {
    current: string | null;
    controlledTab?: PickerTab;
    autofocus?: boolean;
    layout?: "desktop" | "mobile";
    onchoose: (icon: string) => void;
  } = $props();

  const columns = 8;
  const pageSize = 96;
  const listId = $props.id();

  // svelte-ignore state_referenced_locally
  let localTab = $state<PickerTab>(current !== null && isEmojiIcon(current) ? "emoji" : "lucide");
  let query = $state("");
  let visibleLimit = $state(pageSize);
  let inputEl = $state<HTMLInputElement | undefined>(undefined);

  const activeTab = $derived<PickerTab>(controlledTab ?? localTab);
  const allMatches = $derived(searchIconsPrioritized(query, activeTab));
  const shown = $derived(allMatches.slice(0, visibleLimit));
  let highlighted = $state(0);

  $effect(() => {
    void query;
    void activeTab;
    visibleLimit = pageSize;
  });

  $effect(() => {
    if (controlledTab !== undefined) {
      query = "";
    }
  });

  $effect(() => {
    const idx = query === "" && current !== null ? allMatches.findIndex((item) => item.name === current) : 0;
    const nextIdx = idx >= 0 ? idx : 0;
    highlighted = nextIdx;
    untrack(() => {
      if (nextIdx >= visibleLimit) {
        visibleLimit = nextIdx + pageSize;
      }
    });
  });

  $effect(() => {
    if (autofocus) inputEl?.focus();
  });

  function onGridScroll(event: Event): void {
    const el = event.currentTarget;
    if (!(el instanceof HTMLElement)) return;
    if (visibleLimit < allMatches.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 80) {
      visibleLimit += pageSize;
    }
  }

  function onkeydown(event: KeyboardEvent): void {
    const step =
      event.key === "ArrowRight"
        ? 1
        : event.key === "ArrowLeft"
          ? -1
          : event.key === "ArrowDown"
            ? columns
            : event.key === "ArrowUp"
              ? -columns
              : undefined;
    if (step !== undefined) {
      const next = highlighted + step;
      if (next >= 0 && next < allMatches.length) {
        if (next >= visibleLimit) visibleLimit = next + pageSize;
        highlighted = next;
      }
      event.preventDefault();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const picked = allMatches[highlighted];
      if (picked !== undefined) {
        onchoose(picked.name);
      }
    }
  }
</script>

<div class="grid-wrap" class:embedded={controlledTab !== undefined} class:fill={layout === "mobile"}>
  {#if controlledTab === undefined}
    <div class="tabs" role="tablist" aria-label="Icon type">
      <button
        type="button"
        role="tab"
        class="tab-btn"
        class:active={localTab === "lucide"}
        aria-selected={localTab === "lucide"}
        onclick={() => (localTab = "lucide")}
      >
        Icons
      </button>
      <button
        type="button"
        role="tab"
        class="tab-btn"
        class:active={localTab === "emoji"}
        aria-selected={localTab === "emoji"}
        onclick={() => (localTab = "emoji")}
      >
        Emoji
      </button>
    </div>
  {/if}

  <div class="controls">
    <span class="search-icon" aria-hidden="true"><Icon name="search" /></span>
    <input
      bind:this={inputEl}
      type="text"
      role="combobox"
      aria-label="Search icons"
      aria-expanded="true"
      aria-controls={listId}
      placeholder={activeTab === "emoji" ? "Search emoji or icons…" : "Search icons or emoji…"}
      spellcheck="false"
      bind:value={query}
      {onkeydown}
    />
  </div>

  {#if shown.length === 0}
    <p class="empty">No matches.</p>
  {:else}
    <div id={listId} class="cells" role="listbox" aria-label="Icons" onscroll={onGridScroll}>
      {#each shown as item, index (item.name)}
        <button
          type="button"
          role="option"
          class="cell"
          class:selected={item.name === current}
          class:active={index === highlighted}
          aria-selected={item.name === current}
          aria-label={item.label}
          title={item.label}
          onmouseenter={() => (highlighted = index)}
          onclick={() => onchoose(item.name)}
        >
          <Icon name="shapes" icon={item.name} />
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .grid-wrap {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 288px;
  }

  .grid-wrap.embedded {
    width: 100%;
  }

  .tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2px;
    padding: 2px;
    background: var(--bg-3);
    border-radius: 6px;
  }

  .tab-btn {
    padding: 3px 8px;
    font-size: 1.15rem;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 5px;
  }

  .tab-btn:hover:not(.active) {
    color: var(--tx-2);
  }

  .tab-btn.active {
    color: var(--tx);
    background: var(--bg-4);
  }

  .controls {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search-icon {
    position: absolute;
    left: 9px;
    color: var(--tx-4);
    pointer-events: none;
    display: grid;
    place-items: center;
  }

  .search-icon :global(svg) {
    width: 14px;
    height: 14px;
  }

  .controls input {
    width: 100%;
    padding: 5px 8px 5px 27px;
    font-size: 1.2rem;
    background: var(--bg-3);
    border-radius: 6px;
  }

  .grid-wrap.embedded .controls input {
    background: var(--bg-2);
  }

  .cells {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    gap: 2px;
    max-height: 204px;
    overflow-y: auto;
    padding: 2px;
  }

  .grid-wrap.embedded .cells {
    max-height: 148px;
  }

  .grid-wrap.fill {
    flex: 1;
    width: 100%;
    min-height: 0;
  }

  .grid-wrap.fill .controls input {
    height: 42px;
    padding: 0 12px 0 34px;
    font-size: 1.6rem;
  }

  .grid-wrap.fill .search-icon {
    left: 11px;
  }

  .grid-wrap.fill .cells {
    flex: 1;
    min-height: 0;
    max-height: none;
    align-content: start;
  }

  .cell {
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    width: 100%;
    padding: 0;
    color: var(--tx-2);
    background: transparent;
    border-radius: 5px;
  }

  .cell.active,
  .cell:hover {
    color: var(--tx);
    background: color-mix(in srgb, var(--tx) 8%, transparent);
  }

  .cell.selected {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .empty {
    margin: 14px 0;
    text-align: center;
    font-size: 1.25rem;
    color: var(--tx-3);
  }

  @media (pointer: coarse), (max-width: 520px) {
    .grid-wrap {
      width: min(312px, calc(100vw - 40px));
    }

    .tab-btn {
      min-height: 44px;
      font-size: 1.4rem;
    }

    .cells {
      grid-template-columns: repeat(6, 1fr);
      gap: 4px;
    }

    .cell {
      min-width: 44px;
      min-height: 44px;
    }
  }
</style>
