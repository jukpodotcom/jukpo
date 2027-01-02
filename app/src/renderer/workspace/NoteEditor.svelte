<!--
  Collaborative Page editor that opens a shared NoteDoc and runs its Tiptap body, with the same Block schema, menus,
  and find-in-page in every layout so a Page syncs between Devices intact. Desktop and mobile differ only in chrome;
  the read-only `embed` layout renders a live body-only preview, such as an overview README. Given a comments bridge
  (Desktop), it also owns the Page's comments, drawing their spans and the popover; its `comments` lets the workspace
  show their panel.
-->
<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import { Editor, type AnyExtension } from "@tiptap/core";
  import { Collaboration } from "@tiptap/extension-collaboration";
  import { Placeholder } from "@tiptap/extension-placeholder";
  import type { SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";
  import { yUndoPluginKey } from "@tiptap/y-tiptap";
  import type { NoteDoc, NoteProperty, PropertyValue } from "@jukpo/core/note-doc";
  import { collectBlockIds, collectHeadings, type NoteAnchor } from "@jukpo/core/wikilinks";
  import type { Bridge, CommentsBridge, FolderSummary, NoteSummary } from "../../bridge";
  import type { BasePreviewOptions } from "../editor/base-preview";
  import { textBlocks } from "../editor/blocks";
  import {
    captureCommentAnchor,
    commentableSelection,
    CommentAnchors,
    commentDraftIn,
    resolvedCommentsIn,
    showCommentAnchors,
    type ResolvedSpan,
  } from "../editor/comments";
  import "../editor/editor-styles.css";
  import { findAgain, FindInNote, foundIn, showFound, type Found } from "../editor/find-in-note";
  import { MarkdownPaste } from "../editor/markdown-paste";
  import { Media } from "../editor/media";
  import { MentionMenu } from "../editor/mentions";
  import { NoteEmbeds } from "../editor/note-embeds";
  import { NoteLinks, scrollToNoteAnchor } from "../editor/note-links";
  import type { QueryOptions } from "../editor/query-preview";
  import { sanitizePastedHtml } from "../editor/sanitize";
  import { SlashMenu } from "../editor/slash-menu";
  import { InlineTags } from "../editor/tags";
  import type { OpenNotes } from "../open-notes";
  import { createPageComments, type CommentFocus, type PageComments } from "../page-comments.svelte";
  import type { OpenMode } from "../tabs";
  import { themeChoice } from "../theme-choice.svelte";
  import BaseEditor from "./BaseEditor.svelte";
  import BlockHandle from "./BlockHandle.svelte";
  import BubbleMenuBar from "./BubbleMenuBar.svelte";
  import CommentPopover from "./CommentPopover.svelte";
  import FindBar from "./FindBar.svelte";
  import FormattingToolbar, { type NoteSheet } from "./FormattingToolbar.svelte";
  import Icon from "./Icon.svelte";
  import InsertSheet from "./InsertSheet.svelte";
  import LinkedFrom from "./LinkedFrom.svelte";
  import MediaLinkDialog from "./MediaLinkDialog.svelte";
  import NoteLinkSheet from "./NoteLinkSheet.svelte";
  import NoteTitle from "./NoteTitle.svelte";
  import PagePropertiesBar from "./PagePropertiesBar.svelte";
  import SuggestionPopup, { type PopupAnchor, type PopupItem } from "./SuggestionPopup.svelte";
  import TableMenu from "./TableMenu.svelte";
  import WebLinkSheet from "./WebLinkSheet.svelte";

  let {
    notes,
    bridge,
    commentsBridge,
    accountId,
    spaceId,
    noteId,
    spaceNotes,
    spaceFolders,
    canEdit,
    canComment = false,
    commentsVersion = 0,
    ontitle,
    onerror,
    onopen,
    oncreatepage,
    pendingAnchor,
    onanchorconsumed,
    layout = "desktop",
    active = true,
    covered = false,
    header,
    leading,
  }: {
    notes: OpenNotes;
    bridge: Pick<Bridge, "attachments" | "index" | "web" | "onWorkspaceEvent">;
    /** Turns on the Page's inline comments for Desktop's panel or Mobile's sheet. */
    commentsBridge?: CommentsBridge;
    accountId: string;
    spaceId: string;
    noteId: string;
    /** The Space's Notes, for link titles, the "[[" menu, and backlinks. */
    spaceNotes: readonly NoteSummary[];
    spaceFolders: readonly FolderSummary[];
    canEdit: boolean;
    /** Whether the Account may comment on the Page, as any Member of a Space they can still reach may. */
    canComment?: boolean;
    /** Changes whenever comments may have changed somewhere, so the Page's threads load again. */
    commentsVersion?: number;
    /** Receives the live title on every local or remote change, then null once the editor closes. */
    ontitle?: (noteId: string, title: string | null) => void;
    onerror: (error: unknown) => void;
    /** Opens a linked Note, optionally scrolling to a heading or block-ID anchor. */
    onopen: (noteId: string, mode: OpenMode, anchor?: NoteAnchor) => void;
    /** Creates an empty Note beside this one, for a page Block, without opening it. */
    oncreatepage?: () => Promise<string | undefined>;
    /** Heading or block-ID anchor to scroll to once this editor mounts or updates. */
    pendingAnchor?: { anchor: NoteAnchor; seq: number };
    /** Called once `pendingAnchor` has been consumed so remounts do not replay it. */
    onanchorconsumed?: (seq: number) => void;
    layout?: "desktop" | "mobile" | "embed";
    /** True when this editor is in the active pane and should receive window shortcuts like Cmd/Ctrl+F. */
    active?: boolean;
    /** True while a dialog, such as search, covers the Note; menus open in it give way. */
    covered?: boolean;
    /** Scrolls with the title, above it. */
    header?: Snippet;
    leading?: Snippet;
  } = $props();

  // Fixed at mount, so a title reported while the editor closes still names its own Page.
  // svelte-ignore state_referenced_locally
  const openedId = noteId;

  /** The Page's comment threads and their focus, when the shell supplied a comments bridge. */
  // svelte-ignore state_referenced_locally
  export const comments: PageComments | undefined =
    commentsBridge === undefined
      ? undefined
      : createPageComments(commentsBridge, { accountId, spaceId, noteId: openedId }, { canComment, onerror });

  // The mobile toolbar opens one of these sheets in place of Desktop's menus.
  let sheet = $state<NoteSheet>();

  // However a sheet closes, typing carries on at the cursor it opened from; synchronous, so the soft keyboard stays up.
  function closeSheet(): void {
    sheet = undefined;
    editor?.view.focus();
  }

  let lastAnchorSeq = 0;
  let currentSelfAnchors =
    $state.raw<() => { headings: ReturnType<typeof collectHeadings>; blockIds: ReturnType<typeof collectBlockIds> }>();
  $effect(() => {
    const currentEditor = editor;
    const target = pendingAnchor;
    if (currentEditor === undefined || target === undefined || target.seq === lastAnchorSeq) return;
    lastAnchorSeq = target.seq;
    onanchorconsumed?.(target.seq);
    queueMicrotask(() => {
      if (!currentEditor.isDestroyed) scrollToNoteAnchor(currentEditor, target.anchor);
    });
  });

  /** Scrolls to a heading or block-ID anchor inside this Page. */
  export function scrollToAnchor(anchor: NoteAnchor): boolean {
    return editor === undefined ? false : scrollToNoteAnchor(editor, anchor);
  }

  let bodyHost = $state<HTMLDivElement>();
  let editor = $state.raw<Editor>();
  let titleView = $state<NoteTitle>();
  let baseDoc = $state.raw<NoteDoc>();
  let baseViewOptions = $state.raw<BasePreviewOptions>();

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

  onMount(() => {
    const embedded = layout === "embed";
    let closed = false;
    let close: (() => void) | undefined;
    notes.acquire(accountId, spaceId, openedId).then(
      (handle) => {
        if (handle === undefined) return;
        if (closed || bodyHost === undefined || (!embedded && titleView === undefined)) {
          handle.release();
          return;
        }
        const { doc } = handle;
        // Each step registers its undo as soon as it holds something, so a throw part way releases only what exists.
        const undo: (() => void)[] = [() => handle.release()];
        const release = (): void => {
          for (const step of undo.splice(0).reverse()) step();
        };
        close = release;
        try {
          if (!embedded) {
            noteProperties = doc.properties;
            undo.push(
              doc.onUpdate(() => {
                if (!closed) noteProperties = doc.properties;
              }),
            );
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
          const stopTitle = embedded ? undefined : titleView?.follow(doc);
          if (stopTitle !== undefined) undo.push(stopTitle);

          const initialEditable = canEdit && !embedded;
          const queryOptions: QueryOptions = {
            search: (query) => bridge.index.search(spaceId, query),
            open: (linked, mode) => onopen(linked, mode),
            watchChanges: (refresh) => {
              const stopNotes = watch(refresh);
              const stopEvents = bridge.onWorkspaceEvent((event) => {
                if ((event.kind === "space-changed" || event.kind === "note-updated") && event.spaceId === spaceId) {
                  refresh();
                }
              });
              return () => {
                stopNotes();
                stopEvents();
              };
            },
          };
          const baseOptions: BasePreviewOptions = {
            query: (source, viewName) =>
              bridge.index.queryBase(spaceId, source, {
                hostNoteId: openedId,
                ...(viewName !== undefined ? { viewName } : {}),
              }),
            open: (linked, mode) => onopen(linked, mode),
            canEdit: () => canEdit,
            editProperty: async (targetNoteId, key, value) => {
              if (!canEdit) return;
              const open = await notes.acquire(accountId, spaceId, targetNoteId);
              if (open === undefined) return;
              try {
                if (value === null) open.doc.deleteProperty(key);
                else open.doc.setProperty(key, value);
                await notes.flushNote(accountId, spaceId, targetNoteId);
              } finally {
                open.release();
              }
            },
            watchChanges: queryOptions.watchChanges,
          };
          const createPageWithProps =
            oncreatepage !== undefined
              ? async (initialProperties?: Readonly<Record<string, PropertyValue>>) => {
                  const created = await oncreatepage();
                  if (created === undefined) return;
                  if (initialProperties !== undefined) {
                    for (const [key, value] of Object.entries(initialProperties)) {
                      await baseOptions.editProperty(created, key, value);
                    }
                  }
                  onopen(created, "new-tab");
                }
              : undefined;
          const inlineBaseOptions: BasePreviewOptions = {
            ...baseOptions,
            rowLimit: 4,
            ...(createPageWithProps !== undefined ? { onCreatePage: createPageWithProps } : {}),
          };
          if (!embedded && doc.kind === "base") {
            baseDoc = doc;
            baseViewOptions = baseOptions;
            undo.push(() => {
              baseDoc = undefined;
              baseViewOptions = undefined;
            });
            return;
          }
          const buildNoteEmbeds = (selfNoteId: string, embedChain: readonly string[]): AnyExtension =>
            NoteEmbeds.configure({
              spaceId,
              selfNoteId,
              embedChain,
              notes: () => spaceNotes,
              watchNotes: watch,
              acquireNote: (targetId) => notes.acquire(accountId, spaceId, targetId),
              previewExtensions: (targetId, nextChain) => [
                ...textBlocks(openLink, queryOptions, inlineBaseOptions),
                NoteLinks.configure({
                  spaceId,
                  notes: () => spaceNotes,
                  watchNotes: watch,
                  open: (linked, mode, anchor) => onopen(linked, mode, anchor),
                  createPage: () => Promise.resolve(undefined),
                  onerror: (error) => onerror(error),
                }),
                Media.configure({
                  attachments: bridge.attachments,
                  note: { accountId, spaceId, noteId: targetId },
                  askImageLink,
                  watchNotes: watch,
                  onerror: (error) => onerror(error),
                }),
                buildNoteEmbeds(targetId, nextChain),
              ],
              open: (linked, mode, anchor) => onopen(linked, mode, anchor),
              base: inlineBaseOptions,
            });
          const created = new Editor({
            element: bodyHost,
            editable: initialEditable,
            injectCSS: false,
            extensions: [
              ...textBlocks(openLink, queryOptions, inlineBaseOptions),
              NoteLinks.configure({
                spaceId,
                notes: () => spaceNotes,
                watchNotes: watch,
                open: (linked, mode, anchor) => onopen(linked, mode, anchor),
                createPage: () => oncreatepage?.() ?? Promise.resolve(undefined),
                onerror: (error) => onerror(error),
              }),
              buildNoteEmbeds(openedId, [openedId]),
              Media.configure({
                attachments: bridge.attachments,
                note: { accountId, spaceId, noteId: openedId },
                askImageLink,
                watchNotes: watch,
                onerror: (error) => onerror(error),
              }),
              MarkdownPaste.configure({ notes: () => spaceNotes }),
              FindInNote,
              ...(comments === undefined
                ? []
                : [CommentAnchors.configure({ onopen: (threadId) => comments.openThread(threadId, "highlight") })]),
              SlashMenu.configure({ render: suggestionRender("Insert block") }),
              MentionMenu.configure({
                sources: () => ({
                  notes: spaceNotes,
                  self: openedId,
                  selfAnchors: () => ({
                    headings: collectHeadings(doc.blocks),
                    blockIds: collectBlockIds(doc.blocks),
                  }),
                }),
                loadAnchors: async (targetId) => {
                  const target = await notes.acquire(accountId, spaceId, targetId);
                  if (target === undefined) return { headings: [], blockIds: [] };
                  try {
                    return {
                      headings: collectHeadings(target.doc.blocks),
                      blockIds: collectBlockIds(target.doc.blocks),
                    };
                  } finally {
                    target.release();
                  }
                },
                render: suggestionRender("Link page"),
              }),
              InlineTags.configure({
                loadTags: async () => [...(await bridge.index.tags(spaceId, openedId)), ...doc.propertyTags],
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
              const docChanged = transaction.docChanged;
              if (docChanged) revealPending = false;
              // After the transaction, since the find effect below dispatches transactions of its own.
              queueMicrotask(() => {
                if (closed) return;
                const found = foundIn(created.state);
                if (found !== bodyFound) bodyFound = found;
                if (comments === undefined) return;
                const spans = resolvedCommentsIn(created.state);
                const spansChanged = spans !== commentSpans;
                if (spansChanged) commentSpans = spans;
                const draftGone = comments?.focus.kind === "composing" && commentDraftIn(created.state) === undefined;
                if (draftGone !== draftDetached) draftDetached = draftGone;
                const selectable = commentableSelection(created) !== undefined && liveSelectionInBody(created);
                if (selectable !== hasCommentableSelection) hasCommentableSelection = selectable;
                if (docChanged || spansChanged) commentLayoutVersion++;
              });
            },
          });
          const stopRestoreWatch = bridge.onWorkspaceEvent((event) => {
            if (event.kind !== "note-updated" || event.restored !== true) return;
            if (event.spaceId !== spaceId || event.noteId !== openedId) return;
            const undoState: { undoManager?: { clear(): void } } | undefined = yUndoPluginKey.getState(created.state);
            undoState?.undoManager?.clear();
          });
          undo.push(stopRestoreWatch);
          undo.push(() => {
            currentSelfAnchors = undefined;
            created.destroy();
          });
          currentSelfAnchors = () => ({
            headings: collectHeadings(doc.blocks),
            blockIds: collectBlockIds(doc.blocks),
          });
          editor = created;
          if (focusWanted) {
            focusWanted = false;
            if (!covered && !embedded) created.view.focus();
          }
        } catch (error) {
          release();
          close = undefined;
          editor = undefined;
          propertyActions = undefined;
          noteProperties = [];
          onerror(error);
        }
      },
      (error: unknown) => onerror(error),
    );
    return () => {
      closed = true;
      comments?.close();
      editor = undefined;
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
    if (!mod || event.shiftKey) return;
    // A dialog, such as the image link one, keeps its own keys; the bar would open unseen behind it.
    if (event.target instanceof Element && event.target.closest("dialog, [role='dialog']") !== null) return;
    // By key code, since Alt turns M into another character on a Mac.
    if (event.altKey && event.code === "KeyM" && commentSelection()) {
      event.preventDefault();
    } else if (!event.altKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      openFind();
    }
  }

  // Each thread's span as last drawn, read after each transaction so the panel can tell which threads lost their words.
  let commentSpans = $state.raw<ReadonlyMap<string, ResolvedSpan>>(new Map());
  let commentLayoutVersion = $state(0);
  let draftDetached = $state(false);
  let hasCommentableSelection = $state(false);

  /** Reactive counter bumped whenever edits or comment-span updates may shift highlighted text vertically. */
  export function commentLayout(): number {
    return commentLayoutVersion;
  }

  /** Whether a thread's words are gone from the Page, once it has opened. */
  export function isDetached(threadId: string): boolean {
    return editor !== undefined && !commentSpans.has(threadId);
  }

  /** Whether the words a new comment is being written on were removed while composing. */
  export function isDraftDetached(): boolean {
    return draftDetached;
  }

  /** Where `threadId`'s highlighted words start in the viewport, and their doc offset, or undefined if detached. */
  export function commentAnchor(threadId: string): { top: number; pos: number } | undefined {
    const current = editor;
    if (current === undefined || current.isDestroyed) return undefined;
    const span = resolvedCommentsIn(current.state).get(threadId);
    if (span === undefined || span.from > current.state.doc.content.size) return undefined;
    try {
      return { top: current.view.coordsAtPos(span.from).top, pos: span.from };
    } catch {
      return undefined;
    }
  }

  // A ProseMirror selection outlives blur and read-only deselection, so check that the browser still selects inside
  // the body before offering or starting a comment. Focus inside a selection toolbar keeps the body selection active.
  function liveSelectionInBody(current: Editor): boolean {
    const active = document.activeElement;
    const inToolbar = active instanceof Element && active.closest('[role="toolbar"]') !== null;
    if (current.isEditable && !current.view.hasFocus() && !inToolbar) return false;
    const dom = current.view.dom;
    const selection = document.getSelection();
    if (selection === null || selection.isCollapsed) return false;
    return dom.contains(selection.anchorNode) && dom.contains(selection.focusNode);
  }

  $effect(() => {
    const current = editor;
    if (current === undefined) {
      hasCommentableSelection = false;
      return;
    }
    const sync = (): void => {
      if (current.isDestroyed) return;
      const selectable = commentableSelection(current) !== undefined && liveSelectionInBody(current);
      if (selectable !== hasCommentableSelection) hasCommentableSelection = selectable;
    };
    sync();
    document.addEventListener("selectionchange", sync);
    document.addEventListener("focusin", sync);
    document.addEventListener("focusout", sync);
    return () => {
      document.removeEventListener("selectionchange", sync);
      document.removeEventListener("focusin", sync);
      document.removeEventListener("focusout", sync);
    };
  });

  /** Starts a comment on the selected words; false when there are none, a draft is open, or the Account may not. */
  function commentSelection(): boolean {
    const current = editor;
    if (current === undefined || comments === undefined || !comments.canComment || covered) return false;
    if (!liveSelectionInBody(current)) return false;
    const span = commentableSelection(current);
    const anchor = span === undefined ? undefined : captureCommentAnchor(current.state, span.from, span.to);
    if (span === undefined || anchor === undefined) return false;
    return comments.startComposing(anchor);
  }

  $effect(() => {
    comments?.setCanComment(canComment);
  });

  $effect(() => {
    void commentsVersion;
    untrack(() => void comments?.reload());
  });

  // The thread last picked in the panel, whose words were brought into view.
  let revealed: CommentFocus | undefined;

  $effect(() => {
    const view = editor?.view;
    if (view === undefined || comments === undefined) return;
    const { threads, focus } = comments;
    untrack(() => {
      const draft = focus.kind === "composing" ? focus.anchor : undefined;
      const activeThreadId = focus.kind === "thread" ? focus.threadId : undefined;
      showCommentAnchors(view, { threads, activeThreadId, draft });
      if (focus.kind !== "thread" || focus.via !== "panel" || focus === revealed) return;
      revealed = focus;
      const span = view.dom.querySelector(`[data-comment-thread="${CSS.escape(focus.threadId)}"]`);
      span?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  });

  const popoverShown = $derived(
    comments !== undefined &&
      !covered &&
      (comments.focus.kind === "composing" || (comments.focus.kind === "thread" && !comments.panelOpen)),
  );

  // When the popover goes away and leaves nothing focused, such as its thread deleted here or elsewhere, focus returns
  // to the Page.
  let popoverWasShown = false;
  $effect(() => {
    const shown = popoverShown;
    const closed = popoverWasShown && !shown;
    popoverWasShown = shown;
    if (!closed) return;
    void tick().then(() => {
      if (document.activeElement === document.body && editor?.isEditable === true) editor.view.focus();
    });
  });

  $effect(() => {
    editor?.setEditable(editable);
    if (!editable) sheet = undefined;
  });

  function enterBody(): void {
    // Tiptap's focus command waits a frame to focus, which would send the next keystrokes to the title.
    editor?.view.focus();
    editor?.commands.focus("start");
  }

  // While finding, in a sheet, or in any dialog, a menu left open in the Page must not sit behind it or take a tap.
  const suggestionShown = $derived(
    !isEmbed && find === undefined && sheet === undefined && asking === undefined && !covered,
  );
</script>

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

<!-- editor-styles.css styles every Page body through the `note-editor`, layout, and `note-body` classes below. -->
<div class="note-editor {layout}">
  {#if layout === "desktop"}
    {@const showToolbar = editable && baseDoc === undefined && themeChoice.current.showEditorBar}
    <div class="top-bar" class:with-toolbar={showToolbar}>
      {#if showToolbar}<FormattingToolbar {editor} layout="desktop" onsheet={(opened) => (sheet = opened)} />{/if}
      {#if find !== undefined}<div class="find-anchor">{@render findInNote(find)}</div>{/if}
    </div>
  {:else if layout === "mobile" && find !== undefined}
    <div class="find-strip">{@render findInNote(find)}</div>
  {/if}

  <div class="editor-scroll">
    {@render header?.()}

    {#if !isEmbed}
      <NoteTitle
        bind:this={titleView}
        layout={layout === "mobile" ? "mobile" : "desktop"}
        {editable}
        {leading}
        ontitle={(title) => ontitle?.(openedId, title)}
        onenter={enterBody}
      />
      {#if baseDoc === undefined && propertyActions !== undefined}
        <PagePropertiesBar
          layout={layout === "mobile" ? "mobile" : "desktop"}
          properties={noteProperties}
          {spaceNotes}
          selfNoteId={noteId}
          canEdit={editable}
          listKeys={() => bridge.index.propertyKeys(spaceId)}
          listTags={() => bridge.index.tags(spaceId)}
          onset={propertyActions.set}
          onrename={propertyActions.rename}
          ondelete={propertyActions.remove}
          {onopen}
        />
      {/if}
    {/if}

    {#if baseDoc !== undefined && baseViewOptions !== undefined}
      <BaseEditor
        doc={baseDoc}
        {editable}
        query={baseViewOptions.query}
        open={baseViewOptions.open}
        editProperty={baseViewOptions.editProperty}
        watchChanges={baseViewOptions.watchChanges}
        onCreatePage={oncreatepage !== undefined
          ? async (initialProperties) => {
              const created = await oncreatepage();
              if (created === undefined) return;
              if (initialProperties !== undefined && baseViewOptions !== undefined) {
                for (const [key, value] of Object.entries(initialProperties)) {
                  await baseViewOptions.editProperty(created, key, value);
                }
              }
              onopen(created, "new-tab");
            }
          : undefined}
      />
    {/if}

    <div class="note-body" hidden={baseDoc !== undefined} bind:this={bodyHost}></div>

    {#if !isEmbed && baseDoc === undefined}
      <LinkedFrom index={bridge.index} {spaceId} {noteId} notes={spaceNotes} folders={spaceFolders} {onopen} />
    {/if}
  </div>

  {#if layout === "mobile" && baseDoc === undefined}
    {#if editable}
      <FormattingToolbar
        {editor}
        layout="mobile"
        onsheet={(opened) => (sheet = opened)}
        oncomment={comments?.canComment === true ? commentSelection : undefined}
        commentable={hasCommentableSelection}
      />
    {:else if comments?.canComment === true && hasCommentableSelection && !covered && comments.focus.kind === "idle"}
      <div class="reader-comment-bar" role="toolbar" aria-label="Selection">
        <button
          type="button"
          class="reader-comment-btn"
          onpointerdown={(event) => event.preventDefault()}
          onmousedown={(event) => event.preventDefault()}
          onclick={() => {
            commentSelection();
          }}
        >
          <Icon name="comment" />
          <span>Comment</span>
        </button>
      </div>
    {/if}
  {/if}
</div>

{#if editor !== undefined && layout === "desktop"}
  {#if editable}
    <BlockHandle {editor} {covered} />
    <TableMenu {editor} />
  {/if}
  <BubbleMenuBar
    {editor}
    {covered}
    onopenlink={openLink}
    oncomment={comments?.canComment === true ? commentSelection : undefined}
  />
  {#if comments !== undefined && popoverShown}
    <CommentPopover {editor} {comments} />
  {/if}
{/if}

{#if suggestion !== undefined && suggestionShown}
  <SuggestionPopup bind:this={popup} label={suggestion.label} items={suggestion.items} anchor={suggestion.anchor} />
{/if}

{#if editable && editor !== undefined && sheet !== undefined}
  {#if sheet === "insert"}
    <InsertSheet {editor} onclose={closeSheet} />
  {:else if sheet === "note link"}
    <NoteLinkSheet {editor} notes={spaceNotes} self={noteId} selfAnchors={currentSelfAnchors} onclose={closeSheet} />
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

  .top-bar.with-toolbar {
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

  .note-body {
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

  .reader-comment-bar {
    display: flex;
    flex: none;
    justify-content: center;
    padding: 6px max(12px, env(safe-area-inset-right))
      max(6px, calc(env(safe-area-inset-bottom) - var(--keyboard-inset, 0px))) max(12px, env(safe-area-inset-left));
    background: var(--bg-2);
    border-top: 1px solid var(--bg-4);
  }

  .reader-comment-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 18px;
    font-size: 1.5rem;
    font-weight: 500;
    color: var(--tx);
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 10px;
    -webkit-tap-highlight-color: transparent;
  }

  .reader-comment-btn:active {
    background: var(--bg-3);
  }

  .reader-comment-btn :global(svg) {
    width: 18px;
    height: 18px;
  }
</style>
