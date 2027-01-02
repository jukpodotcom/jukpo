<!--
  A Page's formatting controls for one layout. It re-reads the Tiptap editor's state on every transaction, so each
  control always shows the marks and Blocks under the cursor.
-->
<script lang="ts" module>
  /** A sheet the touch toolbar opens in place of Desktop's menus. */
  export type NoteSheet = "insert" | "note link" | "web link";
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import type { Editor } from "@tiptap/core";
  import { commentableSelection } from "../editor/comments";
  import { tooltip } from "../tooltip.svelte";
  import Icon from "./Icon.svelte";
  import MobileTableBar from "./MobileTableBar.svelte";

  let {
    editor,
    layout,
    onsheet,
    oncomment,
    commentable = true,
  }: {
    /** Undefined until the Page opens, which leaves every control disabled. */
    editor: Editor | undefined;
    layout: "desktop" | "mobile";
    onsheet: (sheet: NoteSheet) => void;
    /** Starts an inline comment on the current selection (mobile layout only). */
    oncomment?: () => void;
    /** Whether the Page body currently holds a live commentable selection. */
    commentable?: boolean;
  } = $props();

  type Tool = {
    label: string;
    icon: string;
    run: (editor: Editor) => boolean;
    active?: (editor: Editor) => boolean;
    enabled?: (editor: Editor) => boolean;
  };

  const headingLevels = [1, 2, 3, 4, 5, 6] as const;

  /** A run of toolbar buttons, or the text style picker; dividers separate each from the next. */
  type ToolGroup = readonly Tool[] | "text style";

  const opens = (opened: NoteSheet) => (): boolean => {
    onsheet(opened);
    return true;
  };

  // A code block holds plain text, so neither kind of link can go in one.
  const linkable = (editor: Editor): boolean => !editor.isActive("codeBlock");

  const opensLink = (opened: "note link" | "web link"): Pick<Tool, "run" | "enabled"> => ({
    run: (editor) => linkable(editor) && opens(opened)(),
    enabled: linkable,
  });

  const history: Tool[] = [
    {
      label: "Undo",
      icon: "undo2",
      run: (editor) => editor.chain().focus().undo().run(),
      enabled: (editor) => editor.can().undo(),
    },
    {
      label: "Redo",
      icon: "redo2",
      run: (editor) => editor.chain().focus().redo().run(),
      enabled: (editor) => editor.can().redo(),
    },
  ];

  const mark = (label: string, icon: string, name: string): Tool => ({
    label,
    icon,
    run: (editor) => editor.chain().focus().toggleMark(name).run(),
    active: (editor) => editor.isActive(name),
  });

  const bold = mark("Bold", "bold", "bold");
  const italic = mark("Italic", "italic", "italic");
  const strike = mark("Strikethrough", "strikethrough", "strike");
  const code = mark("Inline code", "code", "code");

  const blocks: Tool[] = [
    {
      label: "Bullet list",
      icon: "list",
      run: (editor) => editor.chain().focus().toggleBulletList().run(),
      active: (editor) => editor.isActive("bulletList"),
    },
    {
      label: "Numbered list",
      icon: "list-ordered",
      run: (editor) => editor.chain().focus().toggleOrderedList().run(),
      active: (editor) => editor.isActive("orderedList"),
    },
    {
      label: "Checklist",
      icon: "list-todo",
      run: (editor) => editor.chain().focus().toggleTaskList().run(),
      active: (editor) => editor.isActive("taskList"),
    },
    {
      label: "Quote",
      icon: "quote",
      run: (editor) => editor.chain().focus().toggleBlockquote().run(),
      active: (editor) => editor.isActive("blockquote"),
    },
    {
      label: "Code block",
      icon: "square-code",
      run: (editor) => editor.chain().focus().toggleCodeBlock().run(),
      active: (editor) => editor.isActive("codeBlock"),
    },
  ];

  // Desktop styles a selection from its bubble menu; touch has no such menu, so its toolbar holds those marks too.
  const toolGroups: readonly ToolGroup[] = $derived(
    layout === "desktop"
      ? [history, "text style", [bold, italic, strike, code], blocks]
      : [
          [
            { label: "Insert", icon: "plus", run: opens("insert") },
            { label: "Link page", icon: "file-symlink", ...opensLink("note link") },
            ...(oncomment === undefined
              ? []
              : [
                  {
                    label: "Comment",
                    icon: "comment",
                    run: () => {
                      oncomment();
                      return true;
                    },
                    enabled: (current: Editor) => commentable && commentableSelection(current) !== undefined,
                  },
                ]),
          ],
          history,
          "text style",
          [
            bold,
            italic,
            mark("Underline", "underline", "underline"),
            strike,
            code,
            mark("Highlight", "highlighter", "highlight"),
            { label: "Link", icon: "link", ...opensLink("web link"), active: (editor) => editor.isActive("link") },
          ],
          [
            mark("Keyboard key", "keyboard", "kbd"),
            mark("Subscript", "subscript", "subscript"),
            mark("Superscript", "superscript", "superscript"),
          ],
          blocks,
        ],
  );

  // Tiptap mutates its state in place, so the controls re-read it whenever this counter moves.
  let revision = $state(0);

  $effect(() => {
    const current = editor;
    if (current === undefined) return;
    // Untracked: menus register plugins from their own effects, which must not come to depend on this.
    const reread = (): void => {
      untrack(() => {
        revision++;
      });
    };
    current.on("transaction", reread);
    return () => {
      current.off("transaction", reread);
    };
  });

  const headingLevel = $derived.by((): string => {
    void revision;
    const current = editor;
    if (current === undefined) return "0";
    for (const level of headingLevels) {
      if (current.isActive("heading", { level })) return String(level);
    }
    return "0";
  });

  function applyHeading(raw: string): void {
    const current = editor;
    if (current === undefined) return;
    const match = headingLevels.find((level) => String(level) === raw);
    if (match === undefined) {
      current.chain().focus().setParagraph().run();
    } else {
      current.chain().focus().setHeading({ level: match }).run();
    }
  }

  const toolState = $derived.by(() => {
    void revision;
    const current = editor;
    return toolGroups.map((group) =>
      group === "text style"
        ? group
        : group.map((tool) => ({
            tool,
            active: current !== undefined && (tool.active?.(current) ?? false),
            enabled: current !== undefined && (tool.enabled?.(current) ?? true),
          })),
    );
  });

  const inTable = $derived.by(() => {
    void revision;
    return editor?.isActive("table") ?? false;
  });
</script>

{#if layout === "mobile" && editor !== undefined && inTable}<MobileTableBar {editor} />{/if}
<div class="toolbar {layout}" role="toolbar" aria-label="Formatting">
  {#each toolState as group, groupIndex (groupIndex)}
    {#if groupIndex > 0}<span class="divider" aria-hidden="true"></span>{/if}
    {#if group === "text style"}
      <select
        class="heading-select"
        class:active={headingLevel !== "0"}
        aria-label="Text style"
        {@attach tooltip({ label: "Text style", side: "bottom" })}
        value={headingLevel}
        disabled={editor === undefined}
        onchange={(event) => applyHeading(event.currentTarget.value)}
      >
        <option value="0">Text</option>
        {#each headingLevels as level (level)}
          <option value={String(level)}>Heading {level}</option>
        {/each}
      </select>
    {:else}
      {#each group as { tool, active, enabled } (tool.label)}
        <button
          type="button"
          class="tool"
          class:active
          aria-label={tool.label}
          aria-pressed={tool.active === undefined ? undefined : active}
          {@attach tooltip({ label: tool.label, side: "bottom" })}
          disabled={!enabled}
          onpointerdown={(event) => event.preventDefault()}
          onmousedown={(event) => event.preventDefault()}
          onclick={() => {
            if (editor !== undefined) tool.run(editor);
          }}
        >
          {#if tool.icon === "comment"}
            <Icon name="comment" />
          {:else}
            <Icon name="note" icon={tool.icon} />
          {/if}
        </button>
      {/each}
    {/if}
  {/each}
</div>

<style>
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    width: fit-content;
    margin: 0 auto;
    padding: 3px 4px;
    background: var(--bg-2);
    border-radius: 8px;
  }

  @container sheet (max-width: 420px) {
    .toolbar {
      flex-wrap: nowrap;
      max-width: 100%;
      overflow-x: auto;
      scrollbar-width: none;
    }
  }

  .divider {
    width: 1px;
    height: 14px;
    margin: 0 3px;
    background: var(--bg-4);
    opacity: 0.7;
  }

  .toolbar.mobile {
    position: static;
    flex: none;
    flex-wrap: nowrap;
    width: auto;
    margin: 0;
    padding: 0 max(8px, env(safe-area-inset-right))
      max(0px, calc(env(safe-area-inset-bottom) - var(--keyboard-inset, 0px))) max(8px, env(safe-area-inset-left));
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    background: var(--bg-2);
    border: none;
    border-top: 1px solid var(--bg-4);
    border-radius: 0;
    box-shadow: none;
  }

  .toolbar.mobile::-webkit-scrollbar {
    display: none;
  }

  .tool {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border: none;
    border-radius: 5px;
  }

  .tool :global(svg) {
    width: 14px;
    height: 14px;
  }

  /* Pressing shows in place of the browser's tap highlight, which outlives the press in a screenshot. */
  .mobile .tool {
    flex: none;
    min-width: 40px;
    min-height: 44px;
    border-radius: 8px;
    -webkit-tap-highlight-color: transparent;
  }

  .mobile .tool:active:not(:disabled) {
    color: var(--tx);
    background: var(--bg-3);
  }

  .mobile .tool :global(svg) {
    width: 18px;
    height: 18px;
  }

  .desktop .tool:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-3);
  }

  .tool.active {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .tool:disabled {
    opacity: 0.4;
  }

  .heading-select {
    flex: none;
    height: 26px;
    padding: 0 8px;
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--tx-2);
    background: none;
    border: none;
    border-radius: 5px;
    outline: none;
    cursor: pointer;
    align-items: center;
    gap: 4px;
  }

  @supports (appearance: base-select) {
    .heading-select,
    .heading-select::picker(select) {
      appearance: base-select;
    }

    .heading-select::picker-icon {
      font-size: 1rem;
      color: var(--tx-4);
    }

    .heading-select::picker(select) {
      margin-top: 4px;
      padding: 4px;
      background: var(--bg-2);
      border: 1px solid var(--bg-4);
      border-radius: 8px;
      box-shadow: none;
      color: var(--tx);
    }

    .heading-select option {
      padding: 5px 8px;
      border-radius: 5px;
      font-size: 1.25rem;
      color: var(--tx-2);
      background: transparent;
      gap: 6px;
    }

    .heading-select option:hover {
      color: var(--tx);
      background: var(--bg-3);
    }

    .heading-select option:checked {
      color: var(--accent-text);
      background: var(--accent-tint);
      font-weight: 500;
    }

    .heading-select option::checkmark {
      font-size: 1.1rem;
      color: var(--accent-text);
    }
  }

  .mobile .heading-select {
    min-height: 44px;
    padding: 0 8px;
    font-size: 1.3rem;
    border-radius: 8px;
  }

  .desktop .heading-select:hover:not(:disabled),
  .heading-select:focus-visible {
    color: var(--tx);
    background: var(--bg-3);
  }

  .heading-select.active {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .heading-select:disabled {
    opacity: 0.4;
    cursor: default;
  }
</style>
