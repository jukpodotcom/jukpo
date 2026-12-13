<!-- Collaborative Note editor: an auto-sizing title and a Tiptap body sharing one open NoteDoc and undo history. -->
<script lang="ts">
  import { Editor } from "@tiptap/core";
  import type { NoteDoc } from "@jukpo/core/note-doc";
  import { onMount, type Snippet } from "svelte";
  import type * as Y from "yjs";
  import type { OpenNotes, OpenNoteState } from "../open-notes";
  import {
    formats,
    noteExtensions,
    shiftTitleOffset,
    type CaretAffinity,
    type Formatting,
    type TitleDelta,
  } from "./editor-extensions";

  let {
    notes,
    accountId,
    spaceId,
    noteId,
    canEdit,
    icon,
    toolbar,
  }: {
    notes: OpenNotes;
    accountId: string;
    spaceId: string;
    noteId: string;
    canEdit: boolean;
    /** Rendered beside the title, e.g. the Note's icon button. */
    icon?: Snippet;
    /** Rendered after the body with the current formatting state, e.g. a touch toolbar. */
    toolbar?: Snippet<[Formatting]>;
  } = $props();

  let noteState = $state.raw<OpenNoteState>({ kind: "loading" });
  let editor = $state.raw<Editor | undefined>(undefined);
  let revision = $state(0);
  let titleField = $state<HTMLTextAreaElement>();
  let body = $state<HTMLDivElement>();
  let typingTitle = false;
  let composingTitle = false;
  let compStart = 0;
  let compEnd = 0;
  let pendingRemoteTitle = false;

  onMount(() => {
    const lease = notes.acquire(accountId, spaceId, noteId);
    let close = (): void => {};
    const show = (state: OpenNoteState): void => {
      noteState = state;
      if (state.kind === "ready" && editor === undefined) close = open(state.doc, state.undoManager);
    };
    show(lease.getState());
    const unsubscribe = lease.subscribe(show);
    return () => {
      unsubscribe();
      close();
      lease.release();
    };
  });

  $effect(() => {
    editor?.setEditable(canEdit, false);
  });

  const formatting = $derived.by((): Formatting | undefined => {
    if (revision < 0 || editor === undefined || noteState.kind !== "ready") return undefined;
    const current = editor;
    const { undoManager } = noteState;
    return {
      formats: formats.map(({ name, group, label, icon: iconName, isActive }) => ({
        name,
        group,
        label,
        icon: iconName,
        active: isActive(current),
      })),
      canUndo: undoManager.canUndo(),
      canRedo: undoManager.canRedo(),
      toggle: (name) => formats.find((format) => format.name === name)?.toggle(current),
      undo: () => undoManager.undo(),
      redo: () => undoManager.redo(),
    };
  });

  function open(doc: NoteDoc, undoManager: Y.UndoManager): () => void {
    if (body === undefined || titleField === undefined) return () => {};
    const field = titleField;
    // Snapshot stack-item-added listeners so we can detach yUndoPlugin's
    // EditorView listener before Collaboration saves _observers.
    const beforeStackListeners = new Set<unknown>(undoManager._observers.get("stack-item-added"));
    const created = new Editor({
      element: body,
      injectCSS: false,
      editable: canEdit,
      extensions: noteExtensions(doc.body, undoManager),
      editorProps: { attributes: { class: "note-body", "aria-label": "Note body" } },
      onTransaction: () => revision++,
      onFocus: () => undoManager.stopCapturing(),
    });
    const pluginStackListeners = [...(undoManager._observers.get("stack-item-added") ?? [])].filter(
      (listener) => !beforeStackListeners.has(listener),
    );
    const bump = (): void => {
      revision++;
    };
    const historyEvents = ["stack-item-added", "stack-item-popped", "stack-item-updated", "stack-cleared"] as const;
    for (const name of historyEvents) undoManager.on(name, bump);
    const syncTitleFromDoc = (event: Y.YTextEvent): void => {
      if (typingTitle) return;
      if (composingTitle) {
        compStart = shiftTitleOffset(compStart, event.delta);
        compEnd = shiftTitleOffset(compEnd, event.delta);
        pendingRemoteTitle = true;
        return;
      }
      const affinity: CaretAffinity = event.transaction.origin === undoManager ? "after" : "before";
      replaceTitle(field, doc.title, event.delta, affinity);
    };
    doc.titleText.observe(syncTitleFromDoc);

    let lastWidth = field.clientWidth;
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            const width = field.clientWidth;
            if (width === lastWidth) return;
            lastWidth = width;
            if (width > 0) fitTitle(field);
          });
    resizeObserver?.observe(field);

    field.value = doc.title;
    fitTitle(field);
    editor = created;
    if (canEdit && doc.title === "") field.focus();

    return () => {
      resizeObserver?.disconnect();
      doc.titleText.unobserve(syncTitleFromDoc);
      for (const name of historyEvents) undoManager.off(name, bump);
      for (const listener of pluginStackListeners) undoManager.off("stack-item-added", listener);
      created.destroy();
      // yUndoPlugin destroys the shared UndoManager when one view unmounts; restore it so sibling editors stay live.
      const restore: unknown = Reflect.get(undoManager, "restore");
      if (typeof restore === "function") {
        Reflect.apply(restore, undoManager, []);
        Reflect.set(undoManager, "restore", undefined);
      }
      editor = undefined;
    };
  }

  function replaceTitle(
    field: HTMLTextAreaElement,
    title: string,
    delta: TitleDelta,
    affinity: CaretAffinity = "before",
  ): void {
    const { selectionStart, selectionEnd, selectionDirection } = field;
    const focused = document.activeElement === field;
    field.value = title;
    if (focused) {
      field.setSelectionRange(
        shiftTitleOffset(selectionStart, delta, affinity),
        shiftTitleOffset(selectionEnd, delta, affinity),
        selectionDirection ?? "none",
      );
    }
    fitTitle(field);
  }

  // CSSOM height writes stay within the `style-src 'self'` policy.
  function fitTitle(field: HTMLTextAreaElement): void {
    if (field.clientWidth === 0) return;
    const previous = field.style.height;
    field.style.height = "auto";
    if (field.scrollHeight === 0) {
      field.style.height = previous;
      return;
    }
    field.style.height = `${field.scrollHeight}px`;
  }

  function commitTitle(field: HTMLTextAreaElement): void {
    if (!canEdit || noteState.kind !== "ready") return;
    const singleLine = field.value.replace(/[\r\n]+/g, " ");
    if (singleLine !== field.value) {
      const caret = field.value.slice(0, field.selectionStart).replace(/[\r\n]+/g, " ").length;
      field.value = singleLine;
      field.setSelectionRange(caret, caret);
    }
    typingTitle = true;
    try {
      noteState.doc.title = singleLine;
    } finally {
      typingTitle = false;
    }
    fitTitle(field);
  }

  function typeTitle(event: Event & { currentTarget: HTMLTextAreaElement }): void {
    if (!canEdit || noteState.kind !== "ready") return;
    if (composingTitle) {
      fitTitle(event.currentTarget);
      return;
    }
    commitTitle(event.currentTarget);
  }

  function startTitleComposition(event: CompositionEvent & { currentTarget: HTMLTextAreaElement }): void {
    if (!canEdit || noteState.kind !== "ready") return;
    composingTitle = true;
    compStart = event.currentTarget.selectionStart;
    compEnd = event.currentTarget.selectionEnd;
    pendingRemoteTitle = false;
  }

  function endTitleComposition(event: CompositionEvent & { currentTarget: HTMLTextAreaElement }): void {
    const field = event.currentTarget;
    const hadRemote = pendingRemoteTitle;
    composingTitle = false;
    pendingRemoteTitle = false;
    if (!canEdit || noteState.kind !== "ready") return;
    if (!hadRemote) {
      commitTitle(field);
      return;
    }
    const current = noteState.doc.title;
    const start = Math.max(0, Math.min(compStart, current.length));
    const end = Math.max(start, Math.min(compEnd, current.length));
    const committed = event.data.replace(/[\r\n]+/g, " ");
    if (committed.length === 0) {
      field.value = current;
      field.setSelectionRange(start, end);
      fitTitle(field);
      return;
    }
    const next = current.slice(0, start) + committed + current.slice(end);
    typingTitle = true;
    try {
      noteState.doc.title = next;
    } finally {
      typingTitle = false;
    }
    field.value = next;
    const caret = start + committed.length;
    field.setSelectionRange(caret, caret);
    fitTitle(field);
  }

  function titleKeydown(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }): void {
    if (!canEdit || noteState.kind !== "ready") return;
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && !event.altKey && (key === "z" || key === "y")) {
      event.preventDefault();
      if (key === "y" || event.shiftKey) noteState.undoManager.redo();
      else noteState.undoManager.undo();
      return;
    }
    const field = event.currentTarget;
    const atEnd = field.selectionStart === field.value.length && field.selectionEnd === field.value.length;
    if (
      editor !== undefined &&
      ((event.key === "Enter" && !event.isComposing) || (event.key === "ArrowDown" && atEnd))
    ) {
      event.preventDefault();
      // Tiptap's focus command waits a frame; focusing the view now keeps the next keystroke out of the title.
      editor.view.focus();
      editor.commands.focus("start");
    }
  }
</script>

<div class="note-editor" data-saving={noteState.kind === "ready" && noteState.saving ? "true" : "false"}>
  {#if noteState.kind === "error"}
    <p class="load-error" role="alert">{noteState.message}</p>
  {/if}
  <div class="title-row" class:hidden={noteState.kind === "error"}>
    {@render icon?.()}
    <textarea
      bind:this={titleField}
      class="title"
      rows="1"
      aria-label="Note title"
      placeholder="Untitled"
      spellcheck="true"
      readonly={!canEdit || noteState.kind !== "ready"}
      oninput={typeTitle}
      oncompositionstart={startTitleComposition}
      oncompositionend={endTitleComposition}
      onkeydown={titleKeydown}
      onfocus={() => noteState.kind === "ready" && noteState.undoManager.stopCapturing()}></textarea>
  </div>
  <div class="body" bind:this={body}></div>
</div>

{#if formatting !== undefined && canEdit}
  {@render toolbar?.(formatting)}
{/if}

<style>
  .note-editor {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .hidden {
    display: none;
  }

  .load-error {
    margin: 0;
    font-size: 14px;
    color: var(--ember-text);
  }

  .title-row {
    position: relative;
    margin-bottom: 12px;
  }

  .title {
    display: block;
    width: 100%;
    margin: 0;
    padding: 0;
    overflow: hidden;
    font: inherit;
    font-size: var(--note-title-size, 28px);
    font-weight: 600;
    line-height: 1.25;
    letter-spacing: -0.025em;
    color: var(--tx);
    background: transparent;
    border: none;
    outline: none;
    resize: none;
    overflow-wrap: anywhere;
  }

  .title::placeholder {
    color: var(--tx-5);
  }

  .body :global(.ProseMirror) {
    position: relative;
    min-height: 8em;
    padding-bottom: 4em;
    font-size: var(--note-body-size, 15px);
    line-height: 1.65;
    color: var(--tx-2);
    white-space: pre-wrap;
    white-space: break-spaces;
    overflow-wrap: break-word;
    font-variant-ligatures: none;
    font-feature-settings: "liga" 0;
    outline: none;
    caret-color: var(--accent);
  }

  .body :global(.ProseMirror [contenteditable="false"]) {
    white-space: normal;
  }

  .body :global(.ProseMirror [contenteditable="false"] [contenteditable="true"]) {
    white-space: pre-wrap;
  }

  .body :global(img.ProseMirror-separator) {
    display: inline !important;
    width: 0 !important;
    height: 0 !important;
    margin: 0 !important;
    border: none !important;
  }

  .body :global(.ProseMirror-gapcursor) {
    position: absolute;
    display: none;
    margin: 0;
    pointer-events: none;
  }

  .body :global(.ProseMirror-gapcursor::after) {
    position: absolute;
    top: -2px;
    display: block;
    width: 20px;
    content: "";
    border-top: 1px solid var(--tx);
    animation: gapcursor-blink 1.1s steps(2, start) infinite;
  }

  .body :global(.ProseMirror-focused .ProseMirror-gapcursor) {
    display: block;
  }

  .body :global(.ProseMirror-hideselection *::selection) {
    background: transparent;
  }

  .body :global(.ProseMirror-hideselection *) {
    caret-color: transparent;
  }

  @keyframes gapcursor-blink {
    to {
      visibility: hidden;
    }
  }

  .body :global(.ProseMirror > * + *) {
    margin-top: 0.55em;
  }

  .body :global(.ProseMirror p) {
    margin: 0;
  }

  .body :global(.ProseMirror p.is-editor-empty:first-child::before) {
    float: left;
    height: 0;
    color: var(--tx-5);
    content: attr(data-placeholder);
    pointer-events: none;
  }

  .body :global(.ProseMirror h1),
  .body :global(.ProseMirror h2),
  .body :global(.ProseMirror h3) {
    margin: 1.1em 0 0.2em;
    line-height: 1.3;
    color: var(--tx);
  }

  .body :global(.ProseMirror h1) {
    font-size: 1.6em;
  }

  .body :global(.ProseMirror h2) {
    font-size: 1.35em;
  }

  .body :global(.ProseMirror h3) {
    font-size: 1.15em;
  }

  .body :global(.ProseMirror > :first-child) {
    margin-top: 0;
  }

  .body :global(.ProseMirror ul),
  .body :global(.ProseMirror ol) {
    margin: 0;
    padding-left: 1.5em;
  }

  .body :global(.ProseMirror li > p) {
    margin: 0.1em 0;
  }

  .body :global(.ProseMirror li::marker) {
    color: var(--tx-4);
  }

  .body :global(.ProseMirror ul[data-type="taskList"]) {
    padding-left: 0.2em;
    list-style: none;
  }

  .body :global(.ProseMirror ul[data-type="taskList"] > li) {
    display: flex;
    gap: 0.55em;
    align-items: flex-start;
  }

  .body :global(.ProseMirror ul[data-type="taskList"] > li > label) {
    display: flex;
    flex: none;
    align-items: center;
    height: 1.65em;
    user-select: none;
  }

  .body :global(.ProseMirror ul[data-type="taskList"] > li > label input) {
    width: 1.05em;
    height: 1.05em;
    margin: 0;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .body :global(.ProseMirror ul[data-type="taskList"] > li > div) {
    flex: 1;
    min-width: 0;
  }

  .body :global(.ProseMirror li[data-checked="true"] > div) {
    color: var(--tx-4);
    text-decoration: line-through;
  }

  .body :global(.ProseMirror blockquote) {
    margin-left: 0;
    margin-right: 0;
    padding-left: 1em;
    color: var(--tx-3);
    border-left: 3px solid var(--bg-4);
  }

  .body :global(.ProseMirror code) {
    padding: 0.1em 0.3em;
    font-family: var(--mono);
    font-size: 0.88em;
    color: var(--tx);
    background: var(--bg-2);
    border-radius: 4px;
  }

  .body :global(.ProseMirror pre) {
    margin-left: 0;
    margin-right: 0;
    padding: 0.8em 1em;
    overflow-x: auto;
    white-space: pre-wrap;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
  }

  .body :global(.ProseMirror pre code) {
    padding: 0;
    font-size: 0.86em;
    background: none;
  }

  .body :global(.ProseMirror hr) {
    margin: 1.4em 0;
    border: none;
    border-top: 1px solid var(--bg-4);
  }

  .body :global(.ProseMirror hr.ProseMirror-selectednode) {
    border-top-color: var(--accent);
  }

  .body :global(.ProseMirror strong) {
    font-weight: 650;
    color: var(--tx);
  }

  .body :global(.ProseMirror ::selection) {
    background: var(--accent-tint);
  }
</style>
