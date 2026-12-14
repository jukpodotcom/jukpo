<!--
  Floating bar over selected text: turn its Blocks into another style, toggle marks, pick a highlight color, and add,
  open, or remove a web link. It shows only for a text selection outside code blocks and table cell selections.
-->
<script lang="ts">
  import type { Editor } from "@tiptap/core";
  import { BubbleMenuPlugin } from "@tiptap/extension-bubble-menu";
  import { CellSelection } from "@tiptap/pm/tables";
  import { isWebAddress } from "../../bridge";
  import { highlightColors } from "../editor/blocks";
  import { currentTextStyle, defaultTextStyle, textStyles, turnInto } from "../editor/slash-menu";
  import Icon from "./Icon.svelte";

  let { editor, onopenlink }: { editor: Editor; onopenlink: (url: string) => void } = $props();

  const marks = [
    { name: "bold", label: "Bold", icon: "bold" },
    { name: "italic", label: "Italic", icon: "italic" },
    { name: "underline", label: "Underline", icon: "underline" },
    { name: "strike", label: "Strikethrough", icon: "strikethrough" },
    { name: "code", label: "Inline code", icon: "code" },
  ] as const;

  type Panel = "style" | "highlight" | "link";

  let active = $state.raw<ReadonlySet<string>>(new Set());
  let style = $state.raw(defaultTextStyle);
  let panel = $state<Panel | undefined>();
  let address = $state("");
  let linkField = $state<HTMLInputElement>();
  const validAddress = $derived(isWebAddress(address.trim()));

  function toggle(next: Panel): void {
    panel = panel === next ? undefined : next;
    if (panel === "link") {
      const href: unknown = editor.getAttributes("link").href;
      address = typeof href === "string" ? href : "https://";
      queueMicrotask(() => linkField?.select());
    }
  }

  function applyLink(): void {
    const href = address.trim();
    if (!isWebAddress(href)) return;
    editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    panel = undefined;
  }

  function removeLink(): void {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    panel = undefined;
  }

  function mount(element: HTMLElement) {
    const key = "bubbleMenuBar";
    // The prop is gone by the time the Note closes, while the plugin may still run, so both keep their own reference.
    const owner = editor;
    owner.registerPlugin(
      BubbleMenuPlugin({
        pluginKey: key,
        editor: owner,
        element,
        updateDelay: 100,
        shouldShow: ({ view, state, from, to }) =>
          !owner.isDestroyed &&
          owner.isEditable &&
          !state.selection.empty &&
          !(state.selection instanceof CellSelection) &&
          state.doc.textBetween(from, to).length > 0 &&
          !owner.isActive("codeBlock") &&
          (view.hasFocus() || element.contains(document.activeElement)),
        options: {
          placement: "top-start",
          offset: 8,
          flip: true,
          shift: { padding: 8 },
          onHide: () => (panel = undefined),
        },
      }),
    );
    // After the transaction rather than during it, so a blur while Svelte draws never changes state mid-draw.
    const refresh = () =>
      queueMicrotask(() => {
        if (owner.isDestroyed) return;
        active = new Set(
          [...marks.map((mark) => mark.name), "highlight", "link"].filter((name) => owner.isActive(name)),
        );
        style = currentTextStyle(owner);
      });
    owner.on("transaction", refresh);
    return () => {
      owner.off("transaction", refresh);
      if (!owner.isDestroyed) owner.unregisterPlugin(key);
    };
  }
</script>

<!-- Pressing a button must not take focus from the editor, or the selection, and with it the bar, would go. -->
<div
  class="bubble"
  role="toolbar"
  aria-label="Selection formatting"
  tabindex="-1"
  onmousedown={(event) => {
    if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
  }}
  {@attach mount}
>
  <div class="row">
    <button
      type="button"
      class="style"
      aria-label="Turn into"
      aria-haspopup="menu"
      aria-expanded={panel === "style"}
      onclick={() => toggle("style")}
    >
      {style.label}
      <Icon name="note" icon="chevron-down" />
    </button>
    <span class="divider" aria-hidden="true"></span>
    {#each marks as mark (mark.name)}
      <button
        type="button"
        aria-label={mark.label}
        title={mark.label}
        aria-pressed={active.has(mark.name)}
        onclick={() => editor.chain().focus().toggleMark(mark.name).run()}
      >
        <Icon name="note" icon={mark.icon} />
      </button>
    {/each}
    <button
      type="button"
      aria-label="Highlight"
      title="Highlight"
      aria-haspopup="menu"
      aria-pressed={active.has("highlight")}
      aria-expanded={panel === "highlight"}
      onclick={() => toggle("highlight")}
    >
      <Icon name="note" icon="highlighter" />
    </button>
    <button
      type="button"
      aria-label="Link"
      title="Link"
      aria-pressed={active.has("link")}
      aria-expanded={panel === "link"}
      onclick={() => toggle("link")}
    >
      <Icon name="link" />
    </button>
  </div>

  {#if panel === "style"}
    <div class="panel menu" role="menu" aria-label="Turn into">
      {#each textStyles as option (option.label)}
        <button
          type="button"
          role="menuitemradio"
          aria-checked={option === style}
          onclick={() => {
            turnInto(editor, option);
            panel = undefined;
          }}
        >
          <Icon name="note" icon={option.icon} />
          <span class="grow">{option.label}</span>
          {#if option === style}<Icon name="check" />{/if}
        </button>
      {/each}
    </div>
  {:else if panel === "highlight"}
    <div class="panel swatches" role="menu" aria-label="Highlight color">
      {#each highlightColors as color (color)}
        <button
          type="button"
          role="menuitem"
          class="swatch"
          data-color={color}
          onclick={() => {
            editor.chain().focus().setHighlight({ color }).run();
            panel = undefined;
          }}
        >
          <span class="dot" aria-hidden="true"></span>
          {color.charAt(0).toUpperCase() + color.slice(1)}
        </button>
      {/each}
      <button
        type="button"
        role="menuitem"
        class="remove"
        onclick={() => {
          editor.chain().focus().unsetHighlight().run();
          panel = undefined;
        }}
      >
        <Icon name="close" />
        Remove highlight
      </button>
    </div>
  {:else if panel === "link"}
    <form
      class="panel link"
      onsubmit={(event) => {
        event.preventDefault();
        applyLink();
      }}
    >
      <input
        bind:this={linkField}
        bind:value={address}
        type="url"
        aria-label="Link address"
        placeholder="https://"
        spellcheck="false"
        autocomplete="off"
        aria-invalid={address.trim() !== "" && !validAddress}
        onkeydown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            panel = undefined;
            editor.commands.focus();
          }
        }}
      />
      <button type="submit" aria-label="Apply link" title="Apply link" disabled={!validAddress}>
        <Icon name="check" />
      </button>
      <button
        type="button"
        aria-label="Open link"
        title="Open link"
        disabled={!validAddress}
        onclick={() => onopenlink(address.trim())}
      >
        <Icon name="new-tab" />
      </button>
      <button
        type="button"
        aria-label="Remove link"
        title="Remove link"
        disabled={!active.has("link")}
        onclick={removeLink}
      >
        <Icon name="note" icon="unlink" />
      </button>
    </form>
  {/if}
</div>

<style>
  .bubble {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 30;
    width: max-content;
    max-width: 420px;
    padding: 3px;
    visibility: hidden;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 9px;
    box-shadow: var(--dialog-shadow);
  }

  .row,
  .link {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .panel {
    margin-top: 3px;
    padding-top: 3px;
    border-top: 1px solid var(--bg-3);
  }

  .menu {
    display: flex;
    flex-direction: column;
  }

  button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 28px;
    height: 28px;
    padding: 0 6px;
    font-size: 13px;
    color: var(--tx-2);
    background: none;
    border-radius: 6px;
  }

  button :global(svg) {
    width: 15px;
    height: 15px;
  }

  button:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-2);
  }

  button:disabled {
    opacity: 0.4;
  }

  [aria-pressed="true"],
  [aria-expanded="true"] {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .style {
    padding: 0 6px 0 8px;
    font-weight: 500;
    white-space: nowrap;
  }

  .divider {
    width: 1px;
    height: 16px;
    margin: 0 3px;
    background: var(--bg-4);
  }

  .menu button {
    justify-content: flex-start;
    padding: 0 8px;
  }

  .grow {
    flex: 1;
    text-align: left;
  }

  .swatches {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 2px;
  }

  .swatches button {
    justify-content: flex-start;
    padding: 0 8px;
  }

  .swatches .remove {
    grid-column: 1 / -1;
    color: var(--tx-3);
  }

  .dot {
    flex: none;
    width: 14px;
    height: 14px;
    border: 1px solid var(--bg-4);
    border-radius: 50%;
  }

  .swatch[data-color="amber"] .dot {
    background: var(--highlight-amber);
  }

  .swatch[data-color="clay"] .dot {
    background: var(--highlight-clay);
  }

  .swatch[data-color="rose"] .dot {
    background: var(--highlight-rose);
  }

  .swatch[data-color="plum"] .dot {
    background: var(--highlight-plum);
  }

  .swatch[data-color="iris"] .dot {
    background: var(--highlight-iris);
  }

  .swatch[data-color="delft"] .dot {
    background: var(--highlight-delft);
  }

  .swatch[data-color="teal"] .dot {
    background: var(--highlight-teal);
  }

  .swatch[data-color="fern"] .dot {
    background: var(--highlight-fern);
  }

  .swatch[data-color="moss"] .dot {
    background: var(--highlight-moss);
  }

  .link input {
    width: 240px;
    padding: 4px 8px;
    font-size: 13px;
    border-radius: 6px;
  }
</style>
