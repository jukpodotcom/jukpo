<!--
  Floating toolbar above the Table holding the cursor, so the line under the Table stays clickable: add or delete rows
  and columns, toggle the header row, or delete the Table. It shows only while the editor, or this bar, has focus inside
  a Table, and steps aside for the selection bar while text in a cell is selected.
-->
<script lang="ts">
  import { findParentNode, type Editor } from "@tiptap/core";
  import { BubbleMenuPlugin } from "@tiptap/extension-bubble-menu";
  import { formatsSelection } from "./BubbleMenuBar.svelte";
  import { tooltip } from "../tooltip.svelte";
  import Icon from "./Icon.svelte";

  let { editor }: { editor: Editor } = $props();

  const holdingTable = findParentNode((node) => node.type.name === "table");

  const actions = [
    { label: "Add row", icon: "between-horizontal-start", run: () => editor.chain().focus().addRowAfter().run() },
    { label: "Delete row", icon: "trash2", run: () => editor.chain().focus().deleteRow().run() },
    { label: "Add column", icon: "between-vertical-start", run: () => editor.chain().focus().addColumnAfter().run() },
    { label: "Delete column", icon: "trash", run: () => editor.chain().focus().deleteColumn().run() },
    { label: "Toggle header row", icon: "panel-top", run: () => editor.chain().focus().toggleHeaderRow().run() },
  ];

  function mount(element: HTMLElement) {
    const key = "tableMenu";
    // The prop is gone by the time the Note closes, while the plugin may still run, so both keep their own reference.
    const owner = editor;
    owner.registerPlugin(
      BubbleMenuPlugin({
        pluginKey: key,
        editor: owner,
        element,
        updateDelay: 0,
        shouldShow: ({ view }) =>
          !owner.isDestroyed &&
          owner.isEditable &&
          owner.isActive("table") &&
          !formatsSelection(owner) &&
          (view.hasFocus() || element.contains(document.activeElement)),
        getReferencedVirtualElement: () => {
          const found = holdingTable(owner.state.selection);
          const shown = found === undefined ? null : owner.view.nodeDOM(found.pos);
          return shown instanceof HTMLElement ? { getBoundingClientRect: () => shown.getBoundingClientRect() } : null;
        },
        options: { placement: "top-start", offset: 6, flip: true, shift: { padding: 8 } },
      }),
    );
    return () => {
      if (!owner.isDestroyed) owner.unregisterPlugin(key);
    };
  }
</script>

<!-- Pressing a button must not take focus from the editor, or the cursor, and with it the bar, would leave the Table. -->
<div
  class="bar"
  role="toolbar"
  aria-label="Table"
  tabindex="-1"
  onmousedown={(event) => event.preventDefault()}
  {@attach mount}
>
  {#each actions as action (action.label)}
    <button type="button" aria-label={action.label} {@attach tooltip(action.label)} onclick={action.run}>
      <Icon name="note" icon={action.icon} />
      <span>{action.label}</span>
    </button>
  {/each}
  <span class="divider" aria-hidden="true"></span>
  <button
    type="button"
    class="destructive"
    aria-label="Delete table"
    {@attach tooltip("Delete table")}
    onclick={() => editor.chain().focus().deleteTable().run()}
  >
    <Icon name="trash" />
  </button>
</div>

<style>
  .bar {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 20;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    width: max-content;
    max-width: 100%;
    padding: 3px;
    visibility: hidden;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
  }

  button {
    display: flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 7px;
    font-size: 12px;
    color: var(--tx-2);
    white-space: nowrap;
    background: none;
    border-radius: 5px;
  }

  button :global(svg) {
    width: 14px;
    height: 14px;
    color: var(--tx-3);
  }

  button:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .destructive:hover,
  .destructive:hover :global(svg) {
    color: var(--ember-text);
    background: var(--ember-tint);
  }

  .divider {
    width: 1px;
    height: 16px;
    margin: 0 3px;
    background: var(--bg-4);
  }
</style>
