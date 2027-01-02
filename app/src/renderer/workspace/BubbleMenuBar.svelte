<!--
  Floating bar over selected text: turn its Blocks into another style, toggle marks and highlights (keys, subscript,
  and superscript behind "More formatting"), add, open, or remove a web link, and comment on the words. Formatting
  shows only for an editable text selection outside code blocks and table cell selections; where only commenting
  applies, such as a Reader's Page or code, the bar shows just that.
-->
<script lang="ts" module>
  import type { Editor } from "@tiptap/core";
  import { CellSelection } from "@tiptap/pm/tables";

  /** Whether `editor`'s selection is text this bar formats, so other bars over it step aside while it shows. */
  export function formatsSelection(editor: Editor): boolean {
    const { selection, doc } = editor.state;
    return (
      !selection.empty &&
      !(selection instanceof CellSelection) &&
      doc.textBetween(selection.from, selection.to).length > 0 &&
      !editor.isActive("codeBlock")
    );
  }
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { BubbleMenuPlugin } from "@tiptap/extension-bubble-menu";
  import type { EditorView } from "@tiptap/pm/view";
  import { isWebAddress } from "../../bridge";
  import { commentableSelection } from "../editor/comments";
  import { currentTextStyle, defaultTextStyle, textStyles, textStylesAt, turnInto } from "../editor/slash-menu";
  import { modKeyLabel, tooltip } from "../tooltip.svelte";
  import Icon from "./Icon.svelte";

  let {
    editor,
    onopenlink,
    oncomment,
    covered = false,
  }: {
    editor: Editor;
    onopenlink: (url: string) => void;
    /** Starts a comment on the selection; the bar offers commenting only when given. */
    oncomment?: () => void;
    /** True while a dialog covers the Page, so the bar gives way. */
    covered?: boolean;
  } = $props();

  const key = "bubbleMenuBar";
  const commentKeys = modKeyLabel() === "⌘" ? "⌘⌥M" : "Ctrl+Alt+M";

  const marks = [
    { name: "bold", label: "Bold", icon: "bold" },
    { name: "italic", label: "Italic", icon: "italic" },
    { name: "underline", label: "Underline", icon: "underline" },
    { name: "strike", label: "Strikethrough", icon: "strikethrough" },
    { name: "code", label: "Inline code", icon: "code" },
    { name: "highlight", label: "Highlight", icon: "highlighter" },
  ] as const;

  const moreMarks = [
    { name: "kbd", label: "Keyboard key", icon: "keyboard" },
    { name: "subscript", label: "Subscript", icon: "subscript" },
    { name: "superscript", label: "Superscript", icon: "superscript" },
  ] as const;

  type Panel = "style" | "link" | "more";

  let active = $state.raw<ReadonlySet<string>>(new Set());
  let style = $state.raw(defaultTextStyle);
  let styles = $state.raw(textStyles);
  let panel = $state<Panel | undefined>();
  let formats = $state(false);
  let commentable = $state(false);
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

  function hide(): void {
    if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(key, "hide"));
  }

  // A dialog over the Page, or losing the right to comment where commenting was all the bar offered, puts it away.
  $effect(() => {
    if (covered || (!formats && oncomment === undefined)) untrack(hide);
  });

  function comment(): void {
    oncomment?.();
    hide();
  }

  // A read-only body never takes focus, so there the selection itself says the reader is working in it.
  function selectingIn(view: EditorView, element: HTMLElement): boolean {
    if (element.contains(document.activeElement)) return true;
    if (view.editable) return view.hasFocus();
    const selection = document.getSelection();
    return selection !== null && !selection.isCollapsed && view.dom.contains(selection.anchorNode);
  }

  function mount(element: HTMLElement) {
    // The prop is gone by the time the Note closes, while the plugin may still run, so both keep their own reference.
    const owner = editor;
    // Untracked, since the plugin asks shouldShow at once and re-registering it would close the Page's open menus.
    untrack(() =>
      owner.registerPlugin(
        BubbleMenuPlugin({
          pluginKey: key,
          editor: owner,
          element,
          updateDelay: 100,
          shouldShow: ({ view }) =>
            !owner.isDestroyed &&
            !covered &&
            ((owner.isEditable && formatsSelection(owner)) ||
              (oncomment !== undefined && commentableSelection(owner) !== undefined)) &&
            selectingIn(view, element),
          options: {
            placement: "top-start",
            offset: 8,
            flip: true,
            shift: { padding: 8, crossAxis: true },
            onHide: () => (panel = undefined),
          },
        }),
      ),
    );
    // After the transaction rather than during it, so a blur while Svelte draws never changes state mid-draw.
    const refresh = () =>
      queueMicrotask(() => {
        if (owner.isDestroyed) return;
        formats = owner.isEditable && formatsSelection(owner);
        commentable = commentableSelection(owner) !== undefined;
        const names = [...marks, ...moreMarks].map((mark) => mark.name);
        active = new Set([...names, "link"].filter((name) => owner.isActive(name)));
        style = currentTextStyle(owner);
        styles = textStylesAt(owner);
      });
    owner.on("transaction", refresh);
    // The bar grows when a panel opens, so it is placed again, flipping or shifting to stay inside the window.
    const resized = new ResizeObserver(() => {
      if (!owner.isDestroyed) owner.view.dispatch(owner.state.tr.setMeta(key, "updatePosition"));
    });
    resized.observe(element);
    return () => {
      resized.disconnect();
      owner.off("transaction", refresh);
      if (!owner.isDestroyed) owner.unregisterPlugin(key);
    };
  }
</script>

{#snippet formatting()}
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
      {@attach tooltip(mark.label)}
      aria-pressed={active.has(mark.name)}
      onclick={() => editor.chain().focus().toggleMark(mark.name).run()}
    >
      <Icon name="note" icon={mark.icon} />
    </button>
  {/each}
  <button
    type="button"
    aria-label="Link"
    {@attach tooltip("Link")}
    aria-pressed={active.has("link")}
    aria-expanded={panel === "link"}
    onclick={() => toggle("link")}
  >
    <Icon name="link" />
  </button>
  <button
    type="button"
    aria-label="More formatting"
    {@attach tooltip("More formatting")}
    aria-expanded={panel === "more"}
    onclick={() => toggle("more")}
  >
    <Icon name="note" icon="ellipsis" />
  </button>
{/snippet}

<!-- Pressing a button must not take focus from the editor, or the selection, and with it the bar, would go. -->
<div
  class="bubble"
  role="toolbar"
  aria-label={formats ? "Selection formatting" : "Selection"}
  tabindex="-1"
  onmousedown={(event) => {
    if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
  }}
  {@attach mount}
>
  <div class="row">
    {#if formats}
      {@render formatting()}
    {/if}
    {#if oncomment !== undefined && commentable}
      {#if formats}<span class="divider" aria-hidden="true"></span>{/if}
      <button
        type="button"
        class="comment"
        aria-label="Comment"
        {@attach tooltip({ label: "Comment", keys: commentKeys })}
        onclick={comment}
      >
        <Icon name="comment" />
        {#if !formats}<span>Comment</span>{/if}
      </button>
    {/if}
  </div>

  {#if formats && panel === "style"}
    <div class="panel menu" role="menu" aria-label="Turn into">
      {#each styles as option (option.label)}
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
  {:else if formats && panel === "more"}
    <div class="panel row" role="group" aria-label="More formatting">
      {#each moreMarks as mark (mark.name)}
        <button
          type="button"
          aria-label={mark.label}
          {@attach tooltip(mark.label)}
          aria-pressed={active.has(mark.name)}
          onclick={() => editor.chain().focus().toggleMark(mark.name).run()}
        >
          <Icon name="note" icon={mark.icon} />
        </button>
      {/each}
    </div>
  {:else if formats && panel === "link"}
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
      <button type="submit" aria-label="Apply link" {@attach tooltip("Apply link")} disabled={!validAddress}>
        <Icon name="check" />
      </button>
      <button
        type="button"
        aria-label="Open link"
        {@attach tooltip("Open link")}
        disabled={!validAddress}
        onclick={() => onopenlink(address.trim())}
      >
        <Icon name="new-tab" />
      </button>
      <button
        type="button"
        aria-label="Remove link"
        {@attach tooltip("Remove link")}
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
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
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
    border-top: 1px solid var(--bg-4);
  }

  .menu {
    display: flex;
    flex-direction: column;
    max-height: min(260px, calc(100vh - 120px));
    overflow-y: auto;
  }

  button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 26px;
    height: 26px;
    padding: 0 6px;
    font-size: 1.25rem;
    color: var(--tx-2);
    background: none;
    border-radius: 5px;
  }

  button :global(svg) {
    width: 14px;
    height: 14px;
  }

  button:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-3);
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

  .comment span {
    font-weight: 500;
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

  .link input {
    width: 240px;
    padding: 4px 8px;
    font-size: 1.3rem;
    border-radius: 6px;
  }
</style>
