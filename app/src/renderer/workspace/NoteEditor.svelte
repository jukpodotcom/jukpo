<!--
  Collaborative Note editor binding a shared NoteDoc's title and Blocks to a title field and a Tiptap body. Desktop and
  mobile layouts hold the same Block schema, "/" and "[[" menus, find-in-note, and backlinks, so a Note syncs between
  Devices intact; Desktop adds floating selection, table, and block menus, mobile scrolls its own content with a pinned
  touch toolbar and sheets, and the read-only `embed` layout renders a live body-only preview (e.g. overview READMEs).
-->
<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import { Editor } from "@tiptap/core";
  import { Collaboration } from "@tiptap/extension-collaboration";
  import { Placeholder } from "@tiptap/extension-placeholder";
  import type { SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";
  import type { NoteProperty, PropertyValue } from "@jukpo/core/note-doc";
  import type { Bridge, FolderSummary, NoteSummary } from "../../bridge";
  import { textBlocks } from "../editor/blocks";
  import "../editor/editor-styles.css";
  import { findAgain, FindInNote, foundIn, showFound, type Found } from "../editor/find-in-note";
  import { MarkdownPaste } from "../editor/markdown-paste";
  import { Media } from "../editor/media";
  import { MentionMenu } from "../editor/mentions";
  import { NoteLinks } from "../editor/note-links";
  import { sanitizePastedHtml } from "../editor/sanitize";
  import { SlashMenu } from "../editor/slash-menu";
  import { InlineTags } from "../editor/tags";
  import type { OpenNotes } from "../open-notes";
  import type { OpenMode } from "../tabs";
  import { tooltip } from "../tooltip.svelte";
  import BlockHandle from "./BlockHandle.svelte";
  import BubbleMenuBar from "./BubbleMenuBar.svelte";
  import FindBar from "./FindBar.svelte";
  import Icon from "./Icon.svelte";
  import InsertSheet from "./InsertSheet.svelte";
  import LinkedFrom from "./LinkedFrom.svelte";
  import MediaLinkDialog from "./MediaLinkDialog.svelte";
  import MobileTableBar from "./MobileTableBar.svelte";
  import NoteLinkSheet from "./NoteLinkSheet.svelte";
  import PagePropertiesBar from "./PagePropertiesBar.svelte";
  import SuggestionPopup, { type PopupAnchor, type PopupItem } from "./SuggestionPopup.svelte";
  import TableMenu from "./TableMenu.svelte";
  import WebLinkSheet from "./WebLinkSheet.svelte";

  let {
    notes,
    bridge,
    accountId,
    spaceId,
    noteId,
    spaceNotes,
    spaceFolders,
    canEdit,
    ontitle,
    onerror,
    onopen,
    oncreatepage,
    layout = "desktop",
    active = true,
    covered = false,
    header,
    leading,
  }: {
    notes: OpenNotes;
    bridge: Pick<Bridge, "attachments" | "web" | "workspace">;
    accountId: string;
    spaceId: string;
    noteId: string;
    /** The Space's Notes, for link titles, the "[[" menu, and backlinks. */
    spaceNotes: readonly NoteSummary[];
    spaceFolders: readonly FolderSummary[];
    canEdit: boolean;
    /** Receives the live title on every local or remote change, then null once the editor closes. */
    ontitle?: (noteId: string, title: string | null) => void;
    onerror: (error: unknown) => void;
    /** Opens a linked Note. */
    onopen: (noteId: string, mode: OpenMode) => void;
    /** Creates an empty Note beside this one, for a page Block, without opening it. */
    oncreatepage?: () => Promise<string | undefined>;
    layout?: "desktop" | "mobile" | "embed";
    /** True when this editor is in the active pane and should receive window shortcuts like Cmd/Ctrl+F. */
    active?: boolean;
    /** True while a dialog, such as search, covers the Note; menus open in it give way. */
    covered?: boolean;
    /** Scrolls with the title, above it. */
    header?: Snippet;
    leading?: Snippet;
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

  // The mobile toolbar opens one of these sheets in place of Desktop's menus.
  let sheet = $state<"insert" | "note link" | "web link">();

  const opens = (opened: NonNullable<typeof sheet>) => (): boolean => {
    sheet = opened;
    return true;
  };

  // However a sheet closes, typing carries on at the cursor it opened from; synchronous, so the soft keyboard stays up.
  function closeSheet(): void {
    sheet = undefined;
    editor?.view.focus();
  }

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
          blocks,
        ],
  );

  let titleField = $state<HTMLInputElement>();
  let bodyHost = $state<HTMLDivElement>();
  let editor = $state.raw<Editor>();
  let setTitle = $state.raw<(title: string) => void>();
  // Tiptap mutates its state in place, so the toolbar re-reads it whenever this counter moves.
  let revision = $state(0);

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

  // Link titles redraw whenever the Space's Notes change, such as a renamed Note, and so do the matches they hold.
  let redraws: (() => void)[] = [];
  $effect(() => {
    void spaceNotes;
    untrack(() => {
      for (const redraw of redraws) redraw();
      if (editor !== undefined && find) findAgain(editor.view);
    });
  });

  function watch(redraw: () => void): () => void {
    redraws = [...redraws, redraw];
    return () => {
      redraws = redraws.filter((each) => each !== redraw);
    };
  }

  const openLink = (url: string): void => {
    bridge.web.open(url).catch(onerror);
  };

  // The "/" or "[[" menu that is open, if any, as the popup draws it.
  let suggestion = $state.raw<{ label: string; items: PopupItem[]; anchor: PopupAnchor | null }>();
  let popup = $state<SuggestionPopup>();

  function suggestionRender<Item extends { label: string; section: string; icon: string | null }>(
    label: string,
  ): SuggestionOptions<Item>["render"] {
    const show = (props: SuggestionProps<Item>) => {
      const caret = props.clientRect;
      const editorDom = props.editor.view.dom;
      suggestion = {
        label,
        // Live, so the popup follows the typed character as the Note scrolls.
        anchor:
          caret === null || caret === undefined
            ? null
            : {
                getBoundingClientRect: () => caret() ?? new DOMRect(),
                typed: props.decorationNode ?? editorDom,
                editor: editorDom,
              },
        items: props.items.map((item) => ({
          label: item.label,
          section: item.section,
          icon: item.icon,
          run: () => props.command(item),
        })),
      };
    };
    return () => ({
      onStart: show,
      onUpdate: show,
      onKeyDown: ({ event }) => popup?.keydown(event) ?? false,
      onExit: () => {
        suggestion = undefined;
      },
    });
  }

  // An image Block waiting for its link; it goes with this editor however the Note is left.
  let asking = $state.raw<{ answer: (link: string | undefined) => void }>();

  function askImageLink(): Promise<string | undefined> {
    answered(undefined);
    return new Promise((answer) => (asking = { answer }));
  }

  function answered(link: string | undefined): void {
    asking?.answer(link);
    asking = undefined;
  }

  const isEmbed = $derived(layout === "embed");
  const editable = $derived(canEdit && !isEmbed);

  type PropertyActions = {
    set: (key: string, value: PropertyValue) => void;
    rename: (oldKey: string, newKey: string) => boolean;
    remove: (key: string) => void;
  };
  let noteProperties = $state.raw<NoteProperty[]>([]);
  let propertyActions = $state.raw<PropertyActions | undefined>(undefined);
  let spaceTags = $state.raw<string[]>([]);
  let tagLoadSeq = 0;

  $effect(() => {
    void spaceNotes;
    const currentSpace = spaceId;
    if (isEmbed) return;
    const seq = ++tagLoadSeq;
    void bridge.workspace
      .listTags(currentSpace)
      .then((tags) => {
        if (seq === tagLoadSeq) spaceTags = tags;
      })
      .catch(() => {});
  });

  function docPropertyTags(properties: readonly NoteProperty[]): string[] {
    const out: string[] = [];
    for (const prop of properties) {
      if (prop.type === "tags") out.push(...prop.value);
    }
    return out;
  }

  function mergeTagLists(primary: readonly string[], secondary: readonly string[]): string[] {
    const out: string[] = [];
    for (const tag of [...primary, ...secondary]) {
      const lower = tag.normalize("NFC").toUpperCase().toLowerCase();
      if (!out.some((existing) => existing.normalize("NFC").toUpperCase().toLowerCase() === lower)) out.push(tag);
    }
    return out;
  }

  onMount(() => {
    const openedId = noteId;
    const embedded = layout === "embed";
    let closed = false;
    let close: (() => void) | undefined;
    notes.acquire(accountId, spaceId, openedId).then(
      (handle) => {
        if (handle === undefined) return;
        if (closed || bodyHost === undefined || (!embedded && titleField === undefined)) {
          handle.release();
          return;
        }
        const { doc } = handle;
        let stopTitle: (() => void) | undefined;
        let stopProperties: (() => void) | undefined;
        if (!embedded) {
          noteProperties = doc.properties;
          stopProperties = doc.onUpdate(() => {
            if (!closed) noteProperties = doc.properties;
          });
          propertyActions = {
            set: (key, value) => {
              doc.setProperty(key, value);
            },
            rename: (oldKey, newKey) => doc.renameProperty(oldKey, newKey),
            remove: (key) => {
              doc.deleteProperty(key);
            },
          };
        }
        if (!embedded && titleField !== undefined) {
          const field = titleField;
          field.value = doc.title;
          ontitle?.(openedId, doc.title);
          const showTitle = (event: { delta: { retain?: number; insert?: unknown; delete?: number }[] }): void => {
            const title = doc.title;
            if (field.value !== title) {
              const start = mapThroughDelta(field.selectionStart, event.delta);
              const end = mapThroughDelta(field.selectionEnd, event.delta);
              field.value = title;
              if (document.activeElement === field && start !== null && end !== null) {
                field.setSelectionRange(start, end);
              }
            }
            ontitle?.(openedId, title);
          };
          doc.titleText.observe(showTitle);
          stopTitle = () => {
            doc.titleText.unobserve(showTitle);
            ontitle?.(openedId, null);
          };
        }

        const initialEditable = canEdit && !embedded;
        const created = new Editor({
          element: bodyHost,
          editable: initialEditable,
          injectCSS: false,
          extensions: [
            ...textBlocks(openLink),
            NoteLinks.configure({
              spaceId,
              notes: () => spaceNotes,
              watchNotes: watch,
              open: (linked, mode) => onopen(linked, mode),
              createPage: () => oncreatepage?.() ?? Promise.resolve(undefined),
              onerror: (error) => onerror(error),
            }),
            Media.configure({
              attachments: bridge.attachments,
              note: { accountId, spaceId, noteId: openedId },
              askImageLink,
              watchNotes: watch,
              onerror: (error) => onerror(error),
            }),
            MarkdownPaste,
            FindInNote,
            SlashMenu.configure({ render: suggestionRender("Insert block") }),
            MentionMenu.configure({
              sources: () => ({ notes: spaceNotes, self: openedId }),
              render: suggestionRender("Link page"),
            }),
            InlineTags.configure({
              tags: () => mergeTagLists(spaceTags, docPropertyTags(doc.properties)),
              loadTags: async () => {
                const loaded = await bridge.workspace.listTags(spaceId);
                spaceTags = loaded;
                return mergeTagLists(loaded, docPropertyTags(doc.properties));
              },
              render: suggestionRender("Tag"),
            }),
            Placeholder.configure({
              placeholder: initialEditable
                ? layout === "desktop"
                  ? "Type / for blocks, or [[ to link a page"
                  : "Start writing…"
                : embedded
                  ? "This page is empty."
                  : "",
            }),
            Collaboration.configure({ fragment: doc.body }),
          ],
          editorProps: {
            attributes: embedded
              ? { "aria-label": "Page preview" }
              : { "aria-label": "Page body", role: "textbox", "aria-multiline": "true" },
            transformPastedHTML: sanitizePastedHtml,
          },
          onTransaction: ({ transaction }) => {
            if (closed) return;
            // An edit moves the matches but never the view; only the writer's own finding scrolls.
            if (transaction.docChanged) revealPending = false;
            // Untracked: menus register plugins from their own effects, which must not come to depend on this.
            untrack(() => revision++);
            // After the transaction, since the find effect below dispatches transactions of its own.
            queueMicrotask(() => {
              if (closed) return;
              const found = foundIn(created.state);
              if (found !== bodyFound) bodyFound = found;
            });
          },
        });
        editor = created;
        if (focusWanted) {
          focusWanted = false;
          if (!covered && !embedded) created.view.focus();
        }
        if (!embedded) {
          setTitle = (title) => {
            doc.title = title;
          };
        }
        close = () => {
          created.destroy();
          stopProperties?.();
          stopTitle?.();
          handle.release();
        };
      },
      (error: unknown) => onerror(error),
    );
    return () => {
      closed = true;
      editor = undefined;
      setTitle = undefined;
      propertyActions = undefined;
      noteProperties = [];
      answered(undefined);
      close?.();
    };
  });

  let focusWanted = false;

  /** Puts the cursor in the body, now or as soon as the Note opens. */
  export function focusBody(): void {
    focusWanted = editor === undefined;
    editor?.view.focus();
  }

  // The find bar's words, or undefined while it is closed, and which of the body's matches is current.
  let find = $state<string | undefined>();
  let findBar = $state<FindBar>();
  let chosen = $state(0);
  let bodyFound = $state.raw<readonly Found[]>([]);
  const current = $derived(Math.min(chosen, bodyFound.length - 1));
  // Set when the writer opens the bar, changes its words, or steps, and spent on the first match drawn after that.
  let revealPending = false;

  $effect(() => {
    const view = editor?.view;
    const words = find;
    const index = current;
    if (view === undefined) return;
    // Untracked: the transaction this dispatches updates state the editor's own listeners read.
    untrack(() => {
      showFound(view, words ?? "", index);
      const shown = words === undefined ? null : view.dom.querySelector(".found.current");
      if (!revealPending || shown === null) return;
      revealPending = false;
      shown.scrollIntoView({ block: "center" });
    });
  });

  /** Opens the find bar with a short selection in it, or selects its words when it is already open. */
  export function openFind(): void {
    if (find === undefined) {
      find = selectedWords();
      chosen = 0;
      revealPending = true;
    }
    void tick().then(() => findBar?.select());
  }

  // Words selected on one line are likely what the writer wants to find; a long or multi-line selection is not.
  function selectedWords(): string {
    const current = editor;
    if (current === undefined) return "";
    const { from, to } = current.state.selection;
    const words = current.state.doc.textBetween(from, to, "\n");
    return words.length <= 80 && !words.includes("\n") ? words : "";
  }

  function findWords(words: string): void {
    find = words;
    chosen = 0;
    revealPending = true;
  }

  function step(by: 1 | -1): void {
    const total = bodyFound.length;
    if (total === 0) return;
    chosen = (current + by + total) % total;
    revealPending = true;
  }

  // Closing selects the current match, so typing carries on from it.
  function closeFind(): void {
    const match = bodyFound[current];
    find = undefined;
    if (match !== undefined) editor?.commands.setTextSelection(match);
    editor?.view.focus();
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (!active || isEmbed || editor === undefined) return;
    const mod = event.metaKey || event.ctrlKey;
    if (!mod || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f") return;
    // A dialog, such as the image link one, keeps its own keys; the bar would open unseen behind it.
    if (event.target instanceof Element && event.target.closest("dialog, [role='dialog']") !== null) return;
    event.preventDefault();
    openFind();
  }

  $effect(() => {
    editor?.setEditable(editable);
    if (!editable) sheet = undefined;
  });

  function mapThroughDelta(
    index: number | null,
    delta: { retain?: number; insert?: unknown; delete?: number }[],
  ): number | null {
    if (index === null) return null;
    let oldPosition = 0;
    let mapped = index;
    for (const op of delta) {
      if (oldPosition >= index) break;
      if (op.retain !== undefined) {
        oldPosition += op.retain;
      } else if (op.delete !== undefined) {
        mapped -= Math.min(op.delete, index - oldPosition);
        oldPosition += op.delete;
      } else if (typeof op.insert === "string") {
        mapped += op.insert.length;
      }
    }
    return mapped;
  }

  function handleTitleKeydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      // Tiptap's focus command waits a frame to focus, which would send the next keystrokes to the title.
      editor?.view.focus();
      editor?.commands.focus("start");
    }
  }
</script>

{#snippet toolbar()}
  <div class="toolbar" role="toolbar" aria-label="Formatting">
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
            onmousedown={(event) => event.preventDefault()}
            onclick={() => {
              if (editor !== undefined) tool.run(editor);
            }}
          >
            <Icon name="note" icon={tool.icon} />
          </button>
        {/each}
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet findInNote(words: string)}
  <FindBar
    bind:this={findBar}
    {words}
    {current}
    total={bodyFound.length}
    onwords={findWords}
    onstep={step}
    onclose={closeFind}
    layout={layout === "mobile" ? "mobile" : "desktop"}
  />
{/snippet}

<svelte:window onkeydown={handleWindowKeydown} />

<div class="note-editor {layout}">
  {#if layout === "desktop"}
    <div class="top-bar">
      {#if editable}{@render toolbar()}{/if}
      {#if find !== undefined}<div class="find-anchor">{@render findInNote(find)}</div>{/if}
    </div>
  {:else if layout === "mobile" && find !== undefined}
    <div class="find-strip">{@render findInNote(find)}</div>
  {/if}

  <div class="editor-scroll">
    {@render header?.()}

    {#if !isEmbed}
      <div class="note-heading">
        {@render leading?.()}
        <input
          bind:this={titleField}
          class="title"
          type="text"
          aria-label="Page title"
          placeholder="Untitled"
          spellcheck="false"
          autocomplete="off"
          readonly={!editable || setTitle === undefined}
          oninput={(event) => setTitle?.(event.currentTarget.value)}
          onkeydown={handleTitleKeydown}
        />
      </div>
      {#if propertyActions !== undefined}
        <PagePropertiesBar
          layout={layout === "mobile" ? "mobile" : "desktop"}
          properties={noteProperties}
          {spaceNotes}
          selfNoteId={noteId}
          canEdit={editable}
          listKeys={() => bridge.workspace.listPropertyKeys(spaceId)}
          listTags={() => bridge.workspace.listTags(spaceId)}
          onset={propertyActions.set}
          onrename={propertyActions.rename}
          ondelete={propertyActions.remove}
          {onopen}
        />
      {/if}
    {/if}

    <div class="body" bind:this={bodyHost}></div>

    {#if !isEmbed}
      <LinkedFrom workspace={bridge.workspace} {spaceId} {noteId} notes={spaceNotes} folders={spaceFolders} {onopen} />
    {/if}
  </div>

  {#if editable && layout === "mobile"}
    {#if editor !== undefined && inTable}<MobileTableBar {editor} />{/if}
    {@render toolbar()}
  {/if}
</div>

{#if editor !== undefined && layout === "desktop"}
  {#if editable}
    <BlockHandle {editor} {covered} />
    <TableMenu {editor} />
  {/if}
  <BubbleMenuBar {editor} onopenlink={openLink} />
{/if}

<!-- While finding, in a sheet, or in any dialog, a menu left open in the Note must not sit behind it or take a tap. -->
{#if !isEmbed && suggestion !== undefined && find === undefined && sheet === undefined && asking === undefined && !covered}
  <SuggestionPopup bind:this={popup} label={suggestion.label} items={suggestion.items} anchor={suggestion.anchor} />
{/if}

{#if editable && editor !== undefined && sheet !== undefined}
  {#if sheet === "insert"}
    <InsertSheet {editor} onclose={closeSheet} />
  {:else if sheet === "note link"}
    <NoteLinkSheet {editor} notes={spaceNotes} self={noteId} onclose={closeSheet} />
  {:else}
    <WebLinkSheet {editor} onopenlink={openLink} onclose={closeSheet} />
  {/if}
{/if}

{#if asking !== undefined}
  <MediaLinkDialog onanswer={answered} />
{/if}

<style>
  .note-editor {
    display: flex;
    flex-direction: column;
  }

  .editor-scroll {
    display: contents;
  }

  /* Stays at the top while the Note scrolls; only its bars take clicks, so the text beside them stays reachable. */
  .top-bar {
    position: sticky;
    top: 0;
    z-index: 3;
    pointer-events: none;
  }

  .top-bar:has(.toolbar) {
    margin-bottom: 24px;
  }

  .top-bar > :global(*) {
    pointer-events: auto;
  }

  /* Hangs just below the toolbar, however many rows it wraps to, taking no room in the Note, and never wider than the
     Note, so a narrow window shrinks the bar rather than cutting it off. Only the bar itself takes clicks. */
  .find-anchor {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    left: 0;
    display: flex;
    align-items: flex-start;
    justify-content: flex-end;
    pointer-events: none;
  }

  .find-anchor > :global(*) {
    pointer-events: auto;
  }

  /* Spans the screen under the back bar, above the scrolling Note, so it never covers the title. */
  .find-strip {
    display: flex;
    flex: none;
    padding: 4px max(8px, env(safe-area-inset-right)) 8px max(8px, env(safe-area-inset-left));
  }

  .body {
    position: relative;
  }

  .mobile {
    flex: 1;
    min-height: 0;
  }

  .mobile .editor-scroll {
    display: block;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px max(20px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom))
      max(20px, env(safe-area-inset-left));
  }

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

  .mobile .toolbar {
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

  .mobile .toolbar::-webkit-scrollbar {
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
    font-size: 12px;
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
      font-size: 10px;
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
      font-size: 12.5px;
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
      font-size: 11px;
      color: var(--accent-text);
    }
  }

  .mobile .heading-select {
    min-height: 44px;
    padding: 0 8px;
    font-size: 13px;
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

  .note-heading {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
  }

  .title {
    flex: 1;
    min-width: 0;
    padding: 0;
    font: inherit;
    font-size: 22px;
    font-weight: 600;
    line-height: 1.25;
    letter-spacing: -0.02em;
    color: var(--tx);
    background: none;
    border: none;
    outline: none;
  }

  .mobile .note-heading {
    gap: 10px;
    margin-bottom: 12px;
  }

  .title::placeholder {
    color: var(--tx-5);
  }

  .body :global(.ProseMirror) {
    position: relative;
    min-height: 240px;
    font-size: 13.5px;
    line-height: 1.6;
    color: var(--tx-2);
    white-space: pre-wrap;
    white-space: break-spaces;
    word-wrap: break-word;
    font-variant-ligatures: none;
    outline: none;
  }

  .embed .body :global(.ProseMirror) {
    min-height: 0;
    font-size: 13px;
    line-height: 1.55;
  }

  .embed .body :global(.ProseMirror h1) {
    font-size: 16px;
  }

  .embed .body :global(.ProseMirror h2) {
    font-size: 14.5px;
  }

  .embed .body :global(.ProseMirror h3) {
    font-size: 13.5px;
  }

  .embed .body :global(.ProseMirror > :first-child) {
    margin-top: 0;
  }

  .embed .body :global(.ProseMirror > p:not(:only-child):last-child:has(> br.ProseMirror-trailingBreak:only-child)) {
    display: none;
  }

  .embed .body :global(.ProseMirror code),
  .embed .body :global(.ProseMirror .code-block-wrap),
  .embed .body :global(.ProseMirror [data-type="callout"]) {
    background: var(--bg-3);
  }

  .embed .body :global(.ProseMirror .code-block-header) {
    background: color-mix(in srgb, var(--tx) 4%, var(--bg-3));
  }

  .body :global(.ProseMirror [contenteditable="false"]) {
    white-space: normal;
  }

  .body :global(.ProseMirror > * + *) {
    margin-top: 0.6em;
  }

  .body :global(.ProseMirror p) {
    margin: 0;
  }

  .body :global(.ProseMirror p.is-editor-empty:first-child::before) {
    content: attr(data-placeholder);
    float: left;
    height: 0;
    color: var(--tx-5);
    pointer-events: none;
  }

  .body :global(.ProseMirror h1),
  .body :global(.ProseMirror h2),
  .body :global(.ProseMirror h3),
  .body :global(.ProseMirror h4),
  .body :global(.ProseMirror h5),
  .body :global(.ProseMirror h6) {
    margin-top: 1.1em;
    line-height: 1.3;
  }

  .body :global(.ProseMirror h1) {
    font-size: 19px;
  }

  .body :global(.ProseMirror h2) {
    font-size: 16px;
  }

  .body :global(.ProseMirror h3) {
    font-size: 14.5px;
  }

  .body :global(.ProseMirror h4) {
    font-size: 13.5px;
  }

  .body :global(.ProseMirror h5) {
    font-size: 12.5px;
    color: var(--tx-3);
  }

  .body :global(.ProseMirror h6) {
    font-size: 12px;
    color: var(--tx-3);
  }

  .body :global(.ProseMirror ul),
  .body :global(.ProseMirror ol) {
    margin: 0;
    padding-left: 1.5em;
  }

  .body :global(.ProseMirror li > p) {
    margin: 0;
  }

  .body :global(.ProseMirror li + li) {
    margin-top: 0.2em;
  }

  .body :global(.ProseMirror ul[data-type="taskList"]) {
    padding-left: 0.2em;
    list-style: none;
  }

  .body :global(.ProseMirror ul[data-type="taskList"] > li) {
    display: flex;
    gap: 8px;
    align-items: flex-start;
  }

  .body :global(.ProseMirror ul[data-type="taskList"] > li > label) {
    flex: none;
    margin-top: 0.2em;
    user-select: none;
  }

  .body :global(.ProseMirror ul[data-type="taskList"] > li > div) {
    flex: 1;
    min-width: 0;
  }

  .body :global(.ProseMirror ul[data-type="taskList"] > li[data-checked="true"] > div) {
    color: var(--tx-4);
    text-decoration: line-through;
  }

  .body :global(.ProseMirror input[type="checkbox"]) {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }

  .body :global(.ProseMirror blockquote) {
    margin: 0;
    padding-left: 14px;
    color: var(--tx-3);
    border-left: 3px solid var(--bg-4);
  }

  .body :global(.ProseMirror code) {
    padding: 1px 4px;
    font-family: var(--mono);
    font-size: 0.88em;
    color: var(--clay-text);
    background: var(--bg-2);
    border-radius: 4px;
  }

  .body :global(.ProseMirror .code-block-wrap) {
    position: relative;
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 8px;
  }

  .body :global(.ProseMirror .code-block-header) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 6px 4px 8px;
    background: color-mix(in srgb, var(--tx) 4%, var(--bg-2));
    user-select: none;
  }

  .body :global(.ProseMirror .code-lang-wrap) {
    position: relative;
    display: inline-flex;
    align-items: center;
    max-width: 60%;
  }

  .body :global(.ProseMirror .code-lang) {
    appearance: none;
    field-sizing: content;
    max-width: 100%;
    height: 22px;
    padding: 0 20px 0 6px;
    font-family: var(--mono);
    font-size: 11px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border: none;
    border-radius: 5px;
    outline: none;
    cursor: pointer;
    align-items: center;
  }

  .body :global(.ProseMirror .code-lang option) {
    color: var(--tx);
    background: var(--bg-2);
  }

  @supports (appearance: base-select) {
    .body :global(.ProseMirror .code-lang),
    .body :global(.ProseMirror .code-lang::picker(select)) {
      appearance: base-select;
    }

    .body :global(.ProseMirror .code-lang::picker-icon) {
      display: none;
    }

    .body :global(.ProseMirror .code-lang::picker(select)) {
      margin-top: 4px;
      padding: 4px;
      min-width: 148px;
      max-height: 240px;
      overflow-y: auto;
      background: var(--bg-2);
      border: 1px solid var(--bg-4);
      border-radius: 8px;
      box-shadow: none;
      color: var(--tx);
    }

    .body :global(.ProseMirror .code-lang option) {
      padding: 4px 8px;
      border-radius: 5px;
      font-family: var(--mono);
      font-size: 11.5px;
      color: var(--tx-2);
      background: transparent;
      gap: 6px;
    }

    .body :global(.ProseMirror .code-lang option:hover) {
      color: var(--tx);
      background: var(--bg-3);
    }

    .body :global(.ProseMirror .code-lang option:checked) {
      color: var(--accent-text);
      background: var(--accent-tint);
      font-weight: 500;
    }

    .body :global(.ProseMirror .code-lang option::checkmark) {
      font-size: 10px;
      color: var(--accent-text);
    }
  }

  .body :global(.ProseMirror .code-lang:hover:not(:disabled)),
  .body :global(.ProseMirror .code-lang:focus-visible) {
    color: var(--tx);
    background: var(--bg-3);
  }

  .body :global(.ProseMirror .code-lang:disabled) {
    padding-right: 6px;
    cursor: default;
  }

  .body :global(.ProseMirror .code-lang-chevron) {
    position: absolute;
    right: 5px;
    width: 12px;
    height: 12px;
    color: var(--tx-4);
    pointer-events: none;
  }

  .body :global(.ProseMirror .code-copy) {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 7px;
    font-family: inherit;
    font-size: 11px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border: none;
    border-radius: 5px;
    cursor: pointer;
  }

  .body :global(.ProseMirror .code-copy:hover) {
    color: var(--tx);
    background: var(--bg-3);
  }

  .body :global(.ProseMirror .code-copy.copied) {
    color: var(--moss-text);
  }

  .mobile .body :global(.ProseMirror .code-block-header) {
    padding: 0 4px 0 6px;
  }

  .mobile .body :global(.ProseMirror .code-lang),
  .mobile .body :global(.ProseMirror .code-copy) {
    height: auto;
    min-height: 44px;
    font-size: 13px;
  }

  .mobile .body :global(.ProseMirror .code-copy) {
    min-width: 44px;
    padding: 0 10px;
  }

  .body :global(.ProseMirror pre) {
    margin: 0;
    padding: 10px 12px;
    overflow-x: auto;
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.55;
    white-space: pre-wrap;
    color: var(--tx);
    background: transparent;
    border: none;
    border-radius: 0;
  }

  .body :global(.ProseMirror pre code) {
    padding: 0;
    font-size: inherit;
    color: inherit;
    background: none;
  }

  .body :global(.ProseMirror pre .hljs-comment),
  .body :global(.ProseMirror pre .hljs-quote) {
    font-style: italic;
    color: var(--code-comment);
  }

  .body :global(.ProseMirror pre .hljs-keyword),
  .body :global(.ProseMirror pre .hljs-selector-tag),
  .body :global(.ProseMirror pre .hljs-literal),
  .body :global(.ProseMirror pre .hljs-doctag) {
    color: var(--code-keyword);
  }

  .body :global(.ProseMirror pre .hljs-string),
  .body :global(.ProseMirror pre .hljs-regexp),
  .body :global(.ProseMirror pre .hljs-template-tag) {
    color: var(--code-string);
  }

  .body :global(.ProseMirror pre .hljs-number),
  .body :global(.ProseMirror pre .hljs-symbol),
  .body :global(.ProseMirror pre .hljs-bullet) {
    color: var(--code-number);
  }

  .body :global(.ProseMirror pre .hljs-title),
  .body :global(.ProseMirror pre .hljs-section) {
    color: var(--code-function);
  }

  .body :global(.ProseMirror pre .hljs-type),
  .body :global(.ProseMirror pre .hljs-built_in),
  .body :global(.ProseMirror pre .hljs-title.class_) {
    color: var(--code-type);
  }

  .body :global(.ProseMirror pre .hljs-attr),
  .body :global(.ProseMirror pre .hljs-attribute),
  .body :global(.ProseMirror pre .hljs-property),
  .body :global(.ProseMirror pre .hljs-variable),
  .body :global(.ProseMirror pre .hljs-template-variable),
  .body :global(.ProseMirror pre .hljs-selector-attr),
  .body :global(.ProseMirror pre .hljs-selector-class),
  .body :global(.ProseMirror pre .hljs-selector-id) {
    color: var(--code-attr);
  }

  .body :global(.ProseMirror pre .hljs-meta),
  .body :global(.ProseMirror pre .hljs-selector-pseudo),
  .body :global(.ProseMirror pre .hljs-link) {
    color: var(--code-meta);
  }

  .body :global(.ProseMirror pre .hljs-addition) {
    color: var(--code-addition);
  }

  .body :global(.ProseMirror pre .hljs-deletion) {
    color: var(--code-deletion);
  }

  .body :global(.ProseMirror pre .hljs-emphasis) {
    font-style: italic;
  }

  .body :global(.ProseMirror pre .hljs-strong) {
    font-weight: 600;
  }

  .body :global(.ProseMirror s) {
    color: var(--tx-4);
  }

  .body :global(.ProseMirror a) {
    color: var(--accent-text);
  }

  .body :global(.ProseMirror hr) {
    margin: 1.2em 0;
    border: none;
    border-top: 1px solid var(--bg-4);
  }

  .body :global(.ProseMirror-gapcursor) {
    position: absolute;
    display: none;
    pointer-events: none;
  }

  .body :global(.ProseMirror-gapcursor::after) {
    position: absolute;
    top: -2px;
    display: block;
    width: 20px;
    content: "";
    border-top: 1px solid var(--tx);
  }

  .body :global(.ProseMirror-focused .ProseMirror-gapcursor) {
    display: block;
  }

  .body :global(.ProseMirror-hideselection *::selection) {
    background: transparent;
  }

  .body :global(.ProseMirror-selectednode) {
    outline: 2px solid var(--accent);
  }

  .body :global(img.ProseMirror-separator) {
    display: inline !important;
    border: none !important;
    margin: 0 !important;
  }
</style>
