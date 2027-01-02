<!-- Full-pane standalone Base editor backed by NoteDoc's Y.Text("base") with a slide-over YAML drawer. -->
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
  let drawerYaml = $state("");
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
    drawerYaml = activeDoc.baseYaml;
    const stop = activeDoc.onEdit(() => {
      const next = activeDoc.baseYaml;
      if (next !== yamlText) {
        yamlText = next;
        drawerYaml = next;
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
      if (event.key === "Escape") closeDrawer();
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
        if (editing) drawerYaml = yamlText;
      },
      onSaveYaml: (nextYaml) => {
        if (!editable) return;
        yamlText = nextYaml;
        drawerYaml = nextYaml;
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

  function closeDrawer(): void {
    editingYaml = false;
    preview?.setSourceOpen(false);
  }

  function applyDrawerYaml(): void {
    if (!editable) return;
    yamlText = drawerYaml;
    doc.setBaseYaml(drawerYaml);
  }

  async function copyYaml(): Promise<void> {
    const text = yamlTab === "preview" && draftDirty ? previewYaml : drawerYaml;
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
  <div class="standalone-base-host" bind:this={host}></div>

  {#if editable}
    <aside class="yaml-drawer" class:open={editingYaml} aria-label="Base YAML configuration" aria-hidden={!editingYaml}>
      <div class="yaml-drawer-header">
        <span class="yaml-drawer-title">Base YAML</span>
        <div class="yaml-drawer-header-actions">
          <button type="button" class="yaml-drawer-btn" onclick={copyYaml}>{copied ? "Copied" : "Copy"}</button>
          <button type="button" class="yaml-drawer-close" aria-label="Close YAML drawer" onclick={closeDrawer}>
            ✕
          </button>
        </div>
      </div>

      {#if draftDirty}
        <div class="yaml-drawer-mode-bar">
          <div class="yaml-drawer-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              class="yaml-drawer-tab"
              class:active={yamlTab === "saved"}
              aria-selected={yamlTab === "saved"}
              onclick={() => (yamlTab = "saved")}
            >
              Saved YAML
            </button>
            <button
              type="button"
              role="tab"
              class="yaml-drawer-tab preview"
              class:active={yamlTab === "preview"}
              aria-selected={yamlTab === "preview"}
              onclick={() => (yamlTab = "preview")}
            >
              <span class="yaml-amber-dot"></span>
              <span>Preview (unsaved)</span>
            </button>
          </div>
        </div>
      {/if}

      <div class="yaml-drawer-body">
        {#if yamlTab === "preview" && draftDirty}
          <pre class="yaml-drawer-preview">{#each diffLines as item, i (i)}<span
                class="yaml-preview-line"
                class:yaml-diff-line={item.changed}>{item.line || " "}</span
              >{/each}</pre>
        {:else}
          <textarea
            class="yaml-drawer-textarea"
            aria-label="Base YAML definition"
            spellcheck="false"
            bind:value={drawerYaml}></textarea>
        {/if}
      </div>

      <div class="yaml-drawer-footer">
        <span class="yaml-drawer-status">
          {#if yamlTab === "preview" && draftDirty}
            Previewing unsaved view overrides
          {:else if draftDirty}
            Showing saved YAML (draft pending)
          {:else}
            Synced with saved views
          {/if}
        </span>
        <button
          type="button"
          class="yaml-drawer-apply"
          disabled={yamlTab === "preview" && draftDirty}
          onclick={applyDrawerYaml}
        >
          Apply YAML
        </button>
      </div>
    </aside>
  {/if}
</div>

<style>
  .standalone-base {
    width: 100%;
    padding: 4px 0 40px;
  }

  .standalone-base-host :global(.base-preview) {
    padding: 0;
  }

  .yaml-drawer {
    position: fixed;
    top: 0;
    right: 0;
    z-index: 60;
    display: flex;
    flex-direction: column;
    width: 390px;
    max-width: 92vw;
    height: 100vh;
    background: var(--bg);
    border-left: 1px solid var(--bg-4);
    box-shadow: var(--dialog-shadow);
    transform: translateX(100%);
    transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  }

  .yaml-drawer.open {
    transform: translateX(0);
  }

  .yaml-drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 46px;
    padding: 0 14px;
    background: var(--bg-2);
    border-bottom: 1px solid var(--bg-4);
  }

  .yaml-drawer-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--tx);
  }

  .yaml-drawer-header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .yaml-drawer-btn,
  .yaml-drawer-close {
    padding: 4px 8px;
    font: inherit;
    font-size: 11.5px;
    color: var(--tx-3);
    background: transparent;
    border: 1px solid transparent;
    border-radius: 5px;
    cursor: pointer;
  }

  .yaml-drawer-btn:hover,
  .yaml-drawer-close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .yaml-drawer-mode-bar {
    padding: 8px 14px;
    background: var(--bg-2);
    border-bottom: 1px solid var(--bg-4);
  }

  .yaml-drawer-tabs {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 7px;
  }

  .yaml-drawer-tab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    font: inherit;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border: none;
    border-radius: 5px;
    cursor: pointer;
  }

  .yaml-drawer-tab.active {
    color: var(--tx);
    background: var(--bg-3);
  }

  .yaml-drawer-tab.preview.active {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .yaml-amber-dot {
    width: 6px;
    height: 6px;
    background: var(--accent);
    border-radius: 50%;
  }

  .yaml-drawer-body {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: auto;
  }

  .yaml-drawer-textarea,
  .yaml-drawer-preview {
    flex: 1;
    width: 100%;
    margin: 0;
    padding: 14px 16px;
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.6;
    color: var(--tx);
    background: transparent;
    border: none;
    resize: none;
  }

  .yaml-drawer-textarea:focus {
    outline: none;
  }

  .yaml-drawer-preview {
    white-space: pre;
    overflow: auto;
  }

  .yaml-preview-line {
    display: block;
    min-height: 1.6em;
  }

  .yaml-diff-line {
    width: calc(100% + 32px);
    margin: 0 -16px;
    padding: 0 16px;
    color: var(--accent-text);
    background: var(--accent-tint);
    border-left: 2px solid var(--accent);
  }

  .yaml-drawer-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 14px;
    background: var(--bg-2);
    border-top: 1px solid var(--bg-4);
  }

  .yaml-drawer-status {
    font-size: 11px;
    color: var(--tx-4);
  }

  .yaml-drawer-apply {
    padding: 5px 11px;
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    color: var(--on-accent);
    background: var(--accent);
    border: 1px solid var(--accent);
    border-radius: 6px;
    cursor: pointer;
  }

  .yaml-drawer-apply:hover:not(:disabled) {
    background: var(--accent-hover);
    border-color: var(--accent-hover);
  }

  .yaml-drawer-apply:disabled {
    opacity: 0.45;
    cursor: default;
  }
</style>
