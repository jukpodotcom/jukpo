<!-- Full-pane standalone Base editor backed by NoteDoc's Y.Text("base") with a collapsible YAML panel above. -->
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
    onCreatePage?: (initialProperties?: Readonly<Record<string, PropertyValue>>) => Promise<void>;
  } = $props();

  let yamlText = $state("");
  let editorYaml = $state("");
  let editingYaml = $state(false);
  let draftDirty = $state(false);
  let previewYaml = $state("");
  let yamlTab: "saved" | "preview" = $state("saved");
  let copied = $state(false);
  let host: HTMLDivElement | undefined = $state();
  let preview: BasePreview | undefined = $state.raw(undefined);

  const diffLines = $derived.by(() => {
    const saved = yamlText.replace(/\r\n?/g, "\n").split("\n");
    const next = previewYaml.replace(/\r\n?/g, "\n").split("\n");
    return next.map((line, idx) => ({ line, changed: saved[idx] !== line }));
  });

  $effect(() => {
    const activeDoc = doc;
    yamlText = activeDoc.baseYaml;
    editorYaml = activeDoc.baseYaml;
    const stop = activeDoc.onEdit(() => {
      const next = activeDoc.baseYaml;
      if (next !== yamlText) {
        yamlText = next;
        editorYaml = next;
      }
    });
    return stop;
  });

  $effect(() => {
    if (!draftDirty && yamlTab === "preview") yamlTab = "saved";
  });

  $effect(() => {
    if (!editingYaml) return;
    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") closeYamlPanel();
    };
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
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
        if (editing) editorYaml = yamlText;
      },
      onSaveYaml: (nextYaml) => {
        if (!editable) return;
        yamlText = nextYaml;
        editorYaml = nextYaml;
        doc.setBaseYaml(nextYaml);
      },
      onDraftChange: (snapshot) => {
        draftDirty = snapshot.dirty;
        previewYaml = snapshot.previewYaml;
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

  function closeYamlPanel(): void {
    editingYaml = false;
    preview?.setSourceOpen(false);
  }

  function onYamlInput(event: Event): void {
    if (!editable || !(event.currentTarget instanceof HTMLTextAreaElement)) return;
    const next = event.currentTarget.value;
    editorYaml = next;
    yamlText = next;
    doc.setBaseYaml(next);
  }

  async function copyYaml(): Promise<void> {
    const text = yamlTab === "preview" && draftDirty ? previewYaml : editorYaml;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => {
        copied = false;
      }, 1600);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }
</script>

<div class="standalone-base">
  {#if editable && editingYaml}
    <section class="standalone-yaml-panel" aria-label="Base YAML configuration">
      <div class="yaml-panel-header">
        <div class="yaml-panel-left">
          <span class="yaml-panel-title">YAML</span>
          {#if draftDirty}
            <div class="yaml-panel-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                class="yaml-panel-tab"
                class:active={yamlTab === "saved"}
                aria-selected={yamlTab === "saved"}
                onclick={() => (yamlTab = "saved")}
              >
                Saved
              </button>
              <button
                type="button"
                role="tab"
                class="yaml-panel-tab preview"
                class:active={yamlTab === "preview"}
                aria-selected={yamlTab === "preview"}
                onclick={() => (yamlTab = "preview")}
              >
                <span class="yaml-amber-dot"></span>
                <span>Preview (unsaved)</span>
              </button>
            </div>
          {/if}
        </div>
        <div class="yaml-panel-actions">
          <button type="button" class="yaml-panel-btn" onclick={copyYaml}>{copied ? "Copied" : "Copy"}</button>
          <button type="button" class="yaml-panel-btn" aria-label="Hide YAML" onclick={closeYamlPanel}>Hide</button>
        </div>
      </div>

      {#if yamlTab === "preview" && draftDirty}
        <pre class="standalone-yaml-preview">{#each diffLines as item, i (i)}<span
              class="yaml-preview-line"
              class:yaml-diff-line={item.changed}>{item.line || " "}</span
            >{/each}</pre>
      {:else}
        <textarea
          class="standalone-yaml"
          aria-label="Base YAML definition"
          spellcheck="false"
          rows={8}
          value={editorYaml}
          oninput={onYamlInput}></textarea>
      {/if}
    </section>
  {/if}

  <div class="standalone-base-host" bind:this={host}></div>
</div>

<style>
  .standalone-base {
    width: 100%;
    padding: 4px 0 40px;
  }

  .standalone-base-host :global(.base-preview) {
    padding: 0;
  }

  .standalone-yaml-panel {
    margin-bottom: 12px;
    overflow: hidden;
    background: var(--bg-2);
    border: 1px solid var(--bg-3);
    border-radius: 10px;
  }

  .yaml-panel-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--bg-3);
  }

  .yaml-panel-left,
  .yaml-panel-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .yaml-panel-title {
    font-size: 1.15rem;
    font-weight: 600;
    color: var(--tx-3);
  }

  .yaml-panel-tabs {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    background: var(--bg);
    border: 1px solid var(--bg-3);
    border-radius: 6px;
  }

  .yaml-panel-tab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    font: inherit;
    font-size: 1.1rem;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }

  .yaml-panel-tab.active {
    color: var(--tx);
    background: var(--bg-3);
  }

  .yaml-panel-tab.preview.active {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .yaml-amber-dot {
    width: 6px;
    height: 6px;
    background: var(--accent);
    border-radius: 50%;
  }

  .yaml-panel-btn {
    padding: 3px 8px;
    font: inherit;
    font-size: 1.15rem;
    color: var(--tx-3);
    background: transparent;
    border: 1px solid transparent;
    border-radius: 5px;
    cursor: pointer;
  }

  .yaml-panel-btn:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .standalone-yaml,
  .standalone-yaml-preview {
    display: block;
    width: 100%;
    margin: 0;
    padding: 10px 14px;
    font-family: var(--mono);
    font-size: 1.2rem;
    line-height: 1.55;
    color: var(--tx);
    background: var(--bg);
    border: none;
  }

  .standalone-yaml {
    resize: vertical;
  }

  .standalone-yaml:focus {
    outline: none;
  }

  .standalone-yaml-preview {
    max-height: 240px;
    overflow: auto;
    white-space: pre;
  }

  .yaml-preview-line {
    display: block;
    min-height: 1.55em;
  }

  .yaml-diff-line {
    width: calc(100% + 28px);
    margin: 0 -14px;
    padding: 0 14px;
    color: var(--accent-text);
    background: var(--accent-tint);
    border-left: 2px solid var(--accent);
  }

  @media (max-width: 520px), (pointer: coarse) {
    .yaml-panel-header {
      flex-wrap: wrap;
    }

    .yaml-panel-tab,
    .yaml-panel-btn {
      min-height: 36px;
    }

    .standalone-yaml {
      font-size: max(16px, 1.3rem);
    }
  }
</style>
