<!--
  Floating list for the "/" and "[[" menus, anchored at the typed character. Owns which row is selected and how arrow
  keys, Enter, and clicks pick one; the editor forwards its keys through `keydown` while the menu is open.
-->
<script lang="ts" module>
  /** One pickable row; consecutive rows with the same `section` share a heading. */
  export type PopupItem = { label: string; section: string; icon: string | null; run: () => void };
</script>

<script lang="ts">
  import { computePosition, flip, offset, shift, size } from "@floating-ui/dom";
  import Icon from "./Icon.svelte";

  let { label, items, anchor }: { label: string; items: readonly PopupItem[]; anchor: DOMRect | null } = $props();

  let popup = $state<HTMLDivElement>();
  let selected = $state(0);

  const sections = $derived.by(() => {
    const grouped: { name: string; rows: { item: PopupItem; index: number }[] }[] = [];
    items.forEach((item, index) => {
      const last = grouped.at(-1);
      if (last?.name === item.section) last.rows.push({ item, index });
      else grouped.push({ name: item.section, rows: [{ item, index }] });
    });
    return grouped;
  });

  $effect(() => {
    void items;
    selected = 0;
  });

  $effect(() => {
    const floating = popup;
    const rect = anchor;
    if (floating === undefined || rect === null) return;
    const reference = { getBoundingClientRect: () => rect };
    void computePosition(reference, floating, {
      placement: "bottom-start",
      strategy: "fixed",
      middleware: [
        offset(6),
        flip({ padding: 8 }),
        shift({ padding: 8 }),
        size({
          padding: 8,
          apply({ availableHeight, elements }) {
            elements.floating.style.maxHeight = `${Math.max(120, Math.min(360, availableHeight))}px`;
          },
        }),
      ],
    }).then(({ x, y }) => {
      floating.style.left = `${x}px`;
      floating.style.top = `${y}px`;
    });
  });

  $effect(() => {
    popup?.querySelector(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  });

  /** Handles a key the editor received while the menu is open; true when the menu used it. */
  export function keydown(event: KeyboardEvent): boolean {
    if (items.length === 0) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;
      selected = (selected + step + items.length) % items.length;
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      items[selected]?.run();
      return true;
    }
    return false;
  }
</script>

<div class="popup" bind:this={popup}>
  <div role="listbox" aria-label={label} tabindex="-1">
    {#if items.length === 0}
      <p class="none">No results</p>
    {/if}
    {#each sections as section, place (place)}
      <div role="group" aria-label={section.name}>
        <p class="heading" aria-hidden="true">{section.name}</p>
        {#each section.rows as { item, index } (index)}
          <button
            type="button"
            role="option"
            tabindex="-1"
            data-index={index}
            aria-selected={index === selected}
            onmousedown={(event) => event.preventDefault()}
            onmousemove={() => (selected = index)}
            onclick={() => item.run()}
          >
            <span class="icon"><Icon name="note" icon={item.icon} /></span>
            <span class="label">{item.label}</span>
          </button>
        {/each}
      </div>
    {/each}
  </div>
</div>

<style>
  .popup {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 40;
    width: 260px;
    max-height: 360px;
    padding: 4px;
    overflow-y: auto;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 10px;
    box-shadow: var(--dialog-shadow);
  }

  .heading {
    margin: 6px 8px 2px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--tx-4);
  }

  .none {
    margin: 6px 8px;
    font-size: 13px;
    color: var(--tx-4);
  }

  button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 5px 8px;
    font-size: 13px;
    color: var(--tx-2);
    text-align: left;
    background: none;
    border-radius: 6px;
  }

  button[aria-selected="true"] {
    color: var(--tx);
    background: var(--bg-3);
  }

  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 26px;
    height: 26px;
    color: var(--tx-3);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 6px;
  }

  .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (pointer: coarse) {
    .popup {
      width: min(300px, calc(100vw - 16px));
    }

    button {
      min-height: 44px;
      font-size: 15px;
    }

    .icon {
      width: 30px;
      height: 30px;
    }
  }
</style>
