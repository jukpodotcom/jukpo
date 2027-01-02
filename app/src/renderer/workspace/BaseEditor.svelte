<!-- Full-pane standalone Base editor backed by NoteDoc's Y.Text("base") with live Table/Board/Cards/List views. -->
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
    onCreatePage,
  }: {
    doc: NoteDoc;
    editable: boolean;
    query: (source: string, viewName?: string) => Promise<BaseQueryResponse>;
    open: (noteId: string, mode: OpenMode) => void;
    editProperty: (noteId: string, key: string, value: PropertyValue | null) => Promise<void>;
    watchChanges: (refresh: () => void) => () => void;
    onCreatePage?: () => Promise<void>;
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
      showSourceToggle: editable,
      initialSourceHidden: true,
      onToggleSource: (editing) => {
        editingYaml = editing;
      },
      onSaveYaml: (nextYaml) => {
        if (!editable) return;
        yamlText = nextYaml;
        doc.setBaseYaml(nextYaml);
      },
      ...(onCreatePage !== undefined ? { onCreatePage } : {}),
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
  {#if editable && editingYaml}
    <div class="standalone-yaml-wrap">
      <textarea
        class="standalone-yaml"
        aria-label="Base YAML definition"
        spellcheck="false"
        rows={8}
        value={yamlText}
        oninput={onYamlInput}></textarea>
    </div>
  {/if}
  <div class="standalone-base-host" bind:this={host}></div>
</div>

<style>
  .standalone-base {
    width: 100%;
    padding: 4px 0 40px;
  }

  .standalone-yaml-wrap {
    margin-bottom: 14px;
  }

  .standalone-yaml {
    width: 100%;
    padding: 12px 14px;
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.55;
    color: var(--tx);
    background: var(--bg-2);
    border: 1px solid var(--bg-3);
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
