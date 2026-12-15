<!--
  A Note's title field, two-way bound to its NoteDoc title so local typing and remote edits merge, and the writer's
  selection stays on the same characters while someone else edits the title.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { NoteDoc } from "@jukpo/core/note-doc";

  let {
    editable,
    leading,
    ontitle,
    onenter,
  }: {
    editable: boolean;
    leading?: Snippet;
    /** Receives the live title on every local or remote change, then null once the field lets go of the Note. */
    ontitle?: (title: string | null) => void;
    /** Enter in the title moves the writer on to the body. */
    onenter: () => void;
  } = $props();

  type TitleDelta = { retain?: number; insert?: unknown; delete?: number }[];

  let field = $state<HTMLInputElement>();
  // Undefined until the Note opens, which keeps the field read-only.
  let doc = $state.raw<NoteDoc>();

  /**
   * Shows and edits `current`'s title until the returned function lets go of it. Called where the Note opens rather
   * than from an effect, so the first `ontitle` report never writes state in the middle of a render.
   */
  export function follow(current: NoteDoc): () => void {
    const input = field;
    if (input === undefined) return () => {};
    doc = current;
    input.value = current.title;
    ontitle?.(current.title);
    const showTitle = (event: { delta: TitleDelta }): void => {
      const title = current.title;
      if (input.value !== title) {
        const start = mapThroughDelta(input.selectionStart, event.delta);
        const end = mapThroughDelta(input.selectionEnd, event.delta);
        input.value = title;
        if (document.activeElement === input && start !== null && end !== null) {
          input.setSelectionRange(start, end);
        }
      }
      ontitle?.(title);
    };
    current.titleText.observe(showTitle);
    return () => {
      current.titleText.unobserve(showTitle);
      doc = undefined;
      ontitle?.(null);
    };
  }

  function mapThroughDelta(index: number | null, delta: TitleDelta): number | null {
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

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      onenter();
    }
  }
</script>

<div class="note-heading">
  {@render leading?.()}
  <input
    bind:this={field}
    class="title"
    type="text"
    aria-label="Page title"
    placeholder="Untitled"
    spellcheck="false"
    autocomplete="off"
    readonly={!editable || doc === undefined}
    oninput={(event) => {
      if (doc !== undefined) doc.title = event.currentTarget.value;
    }}
    onkeydown={handleKeydown}
  />
</div>

<style>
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

  /* NoteEditor's root carries the layout class; :where keeps the rule's specificity as one class. */
  :global(:where(.note-editor).mobile) .note-heading {
    gap: 10px;
    margin-bottom: 12px;
  }

  .title::placeholder {
    color: var(--tx-5);
  }
</style>
