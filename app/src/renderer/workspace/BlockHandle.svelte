<!--
  The grip in the left gutter beside the Block under the pointer: dragging it moves the Block, and clicking it opens a
  menu to turn the Block into another style, duplicate it, or delete it. A Block here is a top-level line or an item
  of a list, so a Table or Callout moves whole.
-->
<script lang="ts">
  import type { Editor } from "@tiptap/core";
  import { DragHandlePlugin, normalizeNestedOptions } from "@tiptap/extension-drag-handle";
  import { TextSelection } from "@tiptap/pm/state";
  import { untrack } from "svelte";
  import { pinBlock, type Pin } from "../editor/pins";
  import { currentTextStyle, textStylesAt, turnInto, type TextStyle } from "../editor/slash-menu";
  import { tooltip } from "../tooltip.svelte";
  import Icon from "./Icon.svelte";

  let {
    editor,
    covered,
  }: {
    editor: Editor;
    /** True while a dialog covers the Note; the menu closes rather than sit above it. */
    covered: boolean;
  } = $props();

  const lists = new Set(["bulletList", "orderedList", "taskList"]);
  const items = new Set(["listItem", "taskItem"]);

  // Where the Block under the pointer starts, or -1 for none.
  let pointed = -1;
  let menu = $state.raw<{
    pos: number;
    pin: Pin;
    holdsText: boolean;
    current: TextStyle;
    styles: readonly TextStyle[];
    at: { x: number; y: number };
  }>();
  let turning = $state(false);
  const open = $derived(menu !== undefined);

  // Another Device's change, or the writer's own, can move or remove the Block while its menu is open, so the menu
  // follows the Block, and closes once it is gone or has become another kind, rather than act on whatever is there.
  // The pin hears each transaction before this does, having started listening when the menu opened.
  $effect(() => {
    if (!open) return;
    const owner = editor;
    const follow = () => {
      if (menu === undefined) return;
      const pos = menu.pin.at();
      if (pos === undefined) show(undefined);
      else if (pos !== menu.pos) menu = { ...menu, pos };
    };
    owner.on("transaction", follow);
    return () => {
      owner.off("transaction", follow);
      menu?.pin.release();
    };
  });

  $effect(() => {
    if (!covered) return;
    untrack(() => {
      if (menu !== undefined) show(undefined);
    });
  });

  // The handle stays beside its Block while the menu is open, rather than following the pointer into the menu.
  function show(next: typeof menu): void {
    if (menu !== undefined && menu.pin !== next?.pin) menu.pin.release();
    menu = next;
    turning = false;
    if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta("lockDragHandle", next !== undefined));
  }

  function openMenu(grip: HTMLElement): void {
    const pos = pointed;
    const block = pos < 0 ? null : editor.state.doc.nodeAt(pos);
    if (block === null) return;
    const holdsText = block.isTextblock || block.firstChild?.isTextblock === true;
    if (holdsText) {
      const { doc, tr } = editor.state;
      editor.view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(pos + 1))));
    }
    const { left, bottom } = grip.getBoundingClientRect();
    const current = currentTextStyle(editor);
    const pin = pinBlock(editor, pos);
    show({ pos, pin, holdsText, current, styles: textStylesAt(editor), at: { x: left, y: bottom + 4 } });
  }

  function close(): void {
    show(undefined);
    editor.view.focus();
  }

  function duplicate(pos: number): void {
    const block = editor.state.doc.nodeAt(pos);
    if (block !== null) {
      editor
        .chain()
        .focus()
        .insertContentAt(pos + block.nodeSize, block.toJSON())
        .run();
    }
    close();
  }

  // deleteRange takes the list or quote with it when the Block was all it held, rather than leave it empty.
  function remove(pos: number): void {
    const block = editor.state.doc.nodeAt(pos);
    if (block !== null) editor.view.dispatch(editor.state.tr.deleteRange(pos, pos + block.nodeSize).scrollIntoView());
    close();
  }

  function turn(pos: number, style: TextStyle): void {
    const block = editor.state.doc.nodeAt(pos);
    if (block !== null) {
      const { doc, tr } = editor.state;
      editor.view.dispatch(
        tr.setSelection(TextSelection.between(doc.resolve(pos + 1), doc.resolve(pos + block.nodeSize - 1))),
      );
      turnInto(editor, style);
      editor.commands.setTextSelection(editor.state.selection.to);
    }
    close();
  }

  // Beside the Block's first line, so it lines up with a tall heading's text too, and left of a list's bullet.
  function firstLine(handle: HTMLElement): DOMRect | null {
    const { view } = editor;
    const block = view.state.doc.nodeAt(pointed);
    const shown = view.nodeDOM(pointed);
    if (block === null || !(shown instanceof HTMLElement)) return null;
    const from = items.has(block.type.name) ? (shown.parentElement ?? shown) : shown;
    const { left } = from.getBoundingClientRect();
    let text = pointed + 1;
    let inner = block;
    while (!inner.isTextblock && inner.firstChild !== null) {
      inner = inner.firstChild;
      text++;
    }
    if (inner.isTextblock) {
      const { top, bottom } = view.coordsAtPos(text);
      return new DOMRect(left, top, 0, bottom - top);
    }
    const { top, height } = shown.getBoundingClientRect();
    return new DOMRect(left, top, 0, Math.min(height, handle.offsetHeight));
  }

  function mount(handle: HTMLElement) {
    const key = "blockHandle";
    // The prop is gone by the time the Note closes and this cleans up, so the cleanup keeps its own reference.
    const owner = editor;
    handle.style.visibility = "hidden";
    const { plugin, unbind } = DragHandlePlugin({
      pluginKey: key,
      editor,
      element: handle,
      onNodeChange: ({ pos }) => (pointed = pos),
      getReferencedVirtualElement: () => {
        const line = firstLine(handle);
        return line === null ? null : { getBoundingClientRect: () => line };
      },
      computePositionConfig: { placement: "left", strategy: "absolute" },
      nestedOptions: normalizeNestedOptions({
        defaultRules: false,
        edgeDetection: "none",
        rules: [
          {
            id: "lineOrListItem",
            evaluate: ({ node, depth, $pos }) => {
              const inLists = Array.from({ length: depth - 1 }, (_, above) => $pos.node(above + 1)).every(
                (outer) => lists.has(outer.type.name) || items.has(outer.type.name),
              );
              return depth === 1 || (inLists && items.has(node.type.name)) ? 0 : 1000;
            },
          },
        ],
      }),
    });
    owner.registerPlugin(plugin);
    return () => {
      unbind();
      if (!owner.isDestroyed) owner.unregisterPlugin(key);
    };
  }

  // Below the grip, moved up as far as it must be to stay inside the window, whenever it grows or shrinks.
  function placeMenu(element: HTMLElement) {
    if (menu === undefined) return;
    const { x, y } = menu.at;
    const margin = 8;
    element.style.left = `${x}px`;
    const place = () => {
      const lowest = window.innerHeight - margin - element.offsetHeight;
      element.style.top = `${Math.max(margin, Math.min(y, lowest))}px`;
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(element);
    return () => resized.disconnect();
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (menu !== undefined && event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }}
  onmousedown={(event) => {
    if (menu !== undefined && !(event.target instanceof Element && event.target.closest(".block-menu, .grip"))) {
      show(undefined);
    }
  }}
/>

<div class="handle" {@attach mount}>
  <button
    type="button"
    class="grip"
    tabindex="-1"
    aria-label="Drag to move, click for block options"
    {@attach tooltip("Drag to move, click for options")}
    aria-haspopup="menu"
    aria-expanded={menu !== undefined}
    onclick={(event) => {
      if (menu === undefined) openMenu(event.currentTarget);
      else close();
    }}
  >
    <Icon name="note" icon="grip-vertical" />
  </button>
</div>

{#if menu !== undefined}
  {@const { pos, holdsText, current, styles } = menu}
  <div class="block-menu" role="menu" aria-label="Block options" {@attach placeMenu}>
    {#if holdsText}
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={turning}
        onclick={() => (turning = !turning)}
      >
        <Icon name="note" icon="repeat-2" />
        <span class="grow">Turn into</span>
        <Icon name="chevron" />
      </button>
      {#if turning}
        <div class="styles" role="menu" aria-label="Turn into">
          {#each styles as style (style.label)}
            <button
              type="button"
              role="menuitemradio"
              aria-checked={style === current}
              onclick={() => turn(pos, style)}
            >
              <Icon name="note" icon={style.icon} />
              <span class="grow">{style.label}</span>
              {#if style === current}<Icon name="check" />{/if}
            </button>
          {/each}
        </div>
      {/if}
    {/if}
    <button type="button" role="menuitem" onclick={() => duplicate(pos)}>
      <Icon name="copy" />
      <span class="grow">Duplicate</span>
    </button>
    <button type="button" role="menuitem" class="destructive" onclick={() => remove(pos)}>
      <Icon name="trash" />
      <span class="grow">Delete</span>
    </button>
  </div>
{/if}

<style>
  .handle {
    display: flex;
    padding-right: 6px;
  }

  .grip {
    display: grid;
    place-items: center;
    width: 20px;
    height: 24px;
    padding: 0;
    color: var(--tx-4);
    background: none;
    border-radius: 5px;
    cursor: grab;
  }

  .grip :global(svg) {
    width: 15px;
    height: 15px;
  }

  .grip:hover,
  .grip[aria-expanded="true"] {
    color: var(--tx-2);
    background: var(--bg-3);
  }

  .block-menu {
    position: fixed;
    z-index: 40;
    display: flex;
    flex-direction: column;
    min-width: 180px;
    max-height: calc(100vh - 16px);
    overflow-y: auto;
    padding: 4px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
  }

  .styles {
    display: flex;
    flex-direction: column;
    margin: 2px 0 4px 12px;
    padding-left: 6px;
    border-left: 1px solid var(--bg-4);
  }

  .block-menu button {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 28px;
    padding: 0 8px;
    font-size: 1.25rem;
    color: var(--tx-2);
    text-align: left;
    background: none;
    border-radius: 5px;
  }

  .block-menu button :global(svg) {
    width: 14px;
    height: 14px;
    color: var(--tx-3);
  }

  .block-menu button:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .block-menu .destructive:hover,
  .block-menu .destructive:hover :global(svg) {
    color: var(--ember-text);
    background: var(--ember-tint);
  }

  .grow {
    flex: 1;
  }
</style>
