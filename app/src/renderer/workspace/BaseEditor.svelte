<!-- Full-pane standalone Base editor backed by NoteDoc's Y.Text("base") with live Table/Cards/List views. -->
<script lang="ts">
  import type { NoteDoc, PropertyValue } from "@jukpo/core/note-doc";
  import type { BaseQueryResponse } from "../../bridge";
  import { basePreview, type BasePreview } from "../editor/base-preview";
  import type { OpenMode } from "../tabs";

  let {
    doc,
    editable,
    query,
    open,
    editProperty,
    watchChanges,
  }: {
    doc: NoteDoc;
    editable: boolean;
    query: (source: string, viewName?: string) => Promise<BaseQueryResponse>;
    open: (noteId: string, mode: OpenMode) => void;
    editProperty: (noteId: string, key: string, value: PropertyValue | null) => Promise<void>;
    watchChanges: (refresh: () => void) => () => void;
  } = $props();

  let yamlText = $state("");
  let editingYaml = $state(false);
  let host: HTMLDivElement | undefined = $state();
  let preview: BasePreview | undefined = $state.raw(undefined);

  $effect(() => {
    const activeDoc = doc;
    yamlText = activeDoc.baseYaml;
    const stop = activeDoc.onEdit(() => {
      const next = activeDoc.baseYaml;
      if (next !== yamlText) yamlText = next;
    });
    return stop;
  });

  $effect(() => {
    const container = host;
    if (container === undefined) return;
    const created: BasePreview = basePreview({
      query,
      open,
      canEdit: () => editable,
      editProperty,
      watchChanges,
      showSourceToggle: false,
    });
    container.replaceChildren(created.element);
    preview = created;
    return () => {
      preview = undefined;
      created.destroy();
      container.replaceChildren();
    };
  });

  $effect(() => {
    preview?.show(yamlText);
  });

  function onYamlInput(event: Event): void {
    if (!editable || !(event.currentTarget instanceof HTMLTextAreaElement)) return;
    const next = event.currentTarget.value;
    yamlText = next;
    doc.setBaseYaml(next);
  }
</script>

<div class="standalone-base">
  {#if editable}
    <div class="standalone-base-bar">
      <button type="button" class="yaml-toggle" aria-pressed={editingYaml} onclick={() => (editingYaml = !editingYaml)}>
        {editingYaml ? "Hide YAML" : "Edit YAML"}
      </button>
    </div>
    {#if editingYaml}
      <div class="standalone-yaml-wrap">
        <textarea
          class="standalone-yaml"
          aria-label="Base YAML definition"
          spellcheck="false"
          rows={10}
          value={yamlText}
          oninput={onYamlInput}></textarea>
      </div>
    {/if}
  {/if}
  <div class="standalone-base-host ProseMirror" bind:this={host}></div>
</div>

<style>
  .standalone-base {
    width: 100%;
    max-width: 1120px;
    padding: 0 28px 40px;
    margin: 0 auto;
  }

  .standalone-base-bar {
    display: flex;
    justify-content: flex-end;
    margin-bottom: 8px;
  }

  .yaml-toggle {
    padding: 4px 10px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-3);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 6px;
  }

  .yaml-toggle:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .yaml-toggle[aria-pressed="true"] {
    color: var(--tx);
    background: var(--bg-3);
    border-color: var(--accent);
  }

  .standalone-yaml-wrap {
    margin-bottom: 12px;
  }

  .standalone-yaml {
    width: 100%;
    padding: 10px 12px;
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--tx);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
    resize: vertical;
  }

  .standalone-yaml:focus {
    outline: none;
    border-color: var(--accent);
  }

  .standalone-base-host :global(.base-preview) {
    padding: 0;
    border-top: none;
  }
</style>
