<!--
  Floating list for the "/" and "[[" menus, anchored at the typed character. Owns which row is selected and how arrow
  keys, Enter, and clicks pick one; the editor forwards its keys through `keydown` while the menu is open. It stays
  inside the part of the editor that is in view, and hides while the typed character is scrolled out of view, even
  sideways inside a wide Table.
-->
<script lang="ts" module>
  /** One pickable row; consecutive rows with the same `section` share a heading. */
  export type PopupItem = { label: string; section: string; icon: string | null; run: () => void };

  /**
   * Where the typed character is now and the element holding it, which can scroll out of view inside the editor; and
   * the editor, whose clipping ancestors bound the popup, such as a mobile Note's scroll area ending at its toolbar.
   */
  export type PopupAnchor = { getBoundingClientRect: () => DOMRect; typed: Element; editor: Element };
</script>

<script lang="ts">
  import { autoUpdate, computePosition, flip, getOverflowAncestors, hide, offset, shift, size } from "@floating-ui/dom";
  import Icon from "./Icon.svelte";

  let { label, items, anchor }: { label: string; items: readonly PopupItem[]; anchor: PopupAnchor | null } = $props();

  let popup = $state<HTMLDivElement>();
  let selected = $state(0);
  let outOfView = $state(false);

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

  // `altBoundary` measures the popup against the editor's clipping ancestors rather than its own, the viewport. The
  // typed character's own scrolling ancestors, such as a wide Table's, also move it and can clip it out of view.
  $effect(() => {
    const floating = popup;
    const reference = anchor;
    if (floating === undefined || reference === null) return;
    const caret = { getBoundingClientRect: reference.getBoundingClientRect, contextElement: reference.editor };
    const typed = { getBoundingClientRect: reference.getBoundingClientRect, contextElement: reference.typed };
    const place = (): void => {
      const clips = getOverflowAncestors(reference.typed).filter((clip) => clip instanceof Element);
      void computePosition(caret, floating, {
        placement: "bottom-start",
        strategy: "fixed",
        middleware: [
          offset(6),
          flip({ padding: 8, altBoundary: true }),
          shift({ padding: 8, altBoundary: true }),
          size({
            padding: 8,
            altBoundary: true,
            apply({ availableHeight, elements }) {
              elements.floating.style.maxHeight = `${Math.max(0, Math.min(360, availableHeight))}px`;
            },
          }),
          hide({ boundary: clips }),
        ],
      }).then(({ x, y, middlewareData }) => {
        floating.style.left = `${x}px`;
        floating.style.top = `${y}px`;
        outOfView = middlewareData.hide?.referenceHidden ?? false;
      });
    };
    return autoUpdate(typed, floating, place);
  });

  $effect(() => {
    popup?.querySelector(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  });

  /** Handles a key the editor received while the menu is open; true when the menu used it. */
  export function keydown(event: KeyboardEvent): boolean {
    if (outOfView || items.length === 0) return false;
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

<div class="popup" class:out-of-view={outOfView} bind:this={popup}>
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

  .out-of-view {
    visibility: hidden;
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
