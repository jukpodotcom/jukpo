<!-- The element a Note's Tiptap body mounts into, and how that body's Blocks look in each editor layout. -->
<script lang="ts">
  let { host = $bindable() }: { host?: HTMLDivElement } = $props();
</script>

<div class="body" bind:this={host}></div>

<style>
  /* NoteEditor's root carries the layout class; :where keeps each layout rule's specificity as one class. */
  .body {
    position: relative;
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

  :global(:where(.note-editor).embed) .body :global(.ProseMirror) {
    min-height: 0;
    font-size: 13px;
    line-height: 1.55;
  }

  :global(:where(.note-editor).embed) .body :global(.ProseMirror h1) {
    font-size: 16px;
  }

  :global(:where(.note-editor).embed) .body :global(.ProseMirror h2) {
    font-size: 14.5px;
  }

  :global(:where(.note-editor).embed) .body :global(.ProseMirror h3) {
    font-size: 13.5px;
  }

  :global(:where(.note-editor).embed) .body :global(.ProseMirror > :first-child) {
    margin-top: 0;
  }

  :global(:where(.note-editor).embed)
    .body
    :global(.ProseMirror > p:not(:only-child):last-child:has(> br.ProseMirror-trailingBreak:only-child)) {
    display: none;
  }

  :global(:where(.note-editor).embed) .body :global(.ProseMirror code),
  :global(:where(.note-editor).embed) .body :global(.ProseMirror .code-block-wrap),
  :global(:where(.note-editor).embed) .body :global(.ProseMirror [data-type="callout"]) {
    background: var(--bg-3);
  }

  :global(:where(.note-editor).embed) .body :global(.ProseMirror .code-block-header) {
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

  :global(:where(.note-editor).mobile) .body :global(.ProseMirror .code-block-header) {
    padding: 0 4px 0 6px;
  }

  :global(:where(.note-editor).mobile) .body :global(.ProseMirror .code-lang),
  :global(:where(.note-editor).mobile) .body :global(.ProseMirror .code-copy) {
    height: auto;
    min-height: 44px;
    font-size: 13px;
  }

  :global(:where(.note-editor).mobile) .body :global(.ProseMirror .code-copy) {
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
