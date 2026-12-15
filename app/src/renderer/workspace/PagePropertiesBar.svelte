<!-- Collapsible Page properties editor bar for Desktop and Mobile, bound to a NoteDoc's Y.Map("properties"). -->
<script lang="ts">
  import { tick } from "svelte";
  import {
    defaultPropertyValue,
    normalizePropertyKey,
    propertyTypes,
    type NoteProperty,
    type PropertyType,
    type PropertyValue,
  } from "@jukpo/core/note-doc";
  import type { NoteSummary } from "../../bridge";
  import type { OpenMode } from "../tabs";
  import { noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";

  let {
    layout,
    properties,
    spaceNotes,
    selfNoteId,
    canEdit,
    onset,
    onrename,
    ondelete,
    onopen,
  }: {
    layout: "desktop" | "mobile";
    properties: readonly NoteProperty[];
    spaceNotes: readonly NoteSummary[];
    selfNoteId: string;
    canEdit: boolean;
    onset: (key: string, value: PropertyValue) => void;
    onrename: (oldKey: string, newKey: string) => boolean;
    ondelete: (key: string) => void;
    onopen: (noteId: string, mode: OpenMode) => void;
  } = $props();

  const typeLabels: Record<PropertyType, string> = {
    text: "Text",
    number: "Number",
    checkbox: "Checkbox",
    date: "Date",
    list: "List",
    tags: "Tags",
    page: "Page link",
  };

  const panelId = $props.id();
  let expanded = $state(true);
  let adding = $state(false);
  let newKey = $state("");
  let newType = $state<PropertyType>("text");
  let addError = $state<string | undefined>(undefined);
  let newKeyInput = $state<HTMLInputElement | null>(null);
  let chipDrafts = $state<Record<string, string>>({});

  const linkablePages = $derived(
    spaceNotes
      .filter((note) => note.id !== selfNoteId)
      .map((note) => ({ id: note.id, title: noteDisplayTitle(note.title) }))
      .sort((a, b) => a.title.localeCompare(b.title)),
  );

  const pageTitleById = $derived(new Map(linkablePages.map((page) => [page.id, page.title])));

  function isPropertyType(value: string): value is PropertyType {
    return propertyTypes.some((candidate) => candidate === value);
  }

  function openAdd(): void {
    expanded = true;
    adding = true;
    newKey = "";
    newType = "text";
    addError = undefined;
    void tick().then(() => newKeyInput?.focus());
  }

  function cancelAdd(): void {
    adding = false;
    newKey = "";
    addError = undefined;
  }

  function submitAdd(event: SubmitEvent): void {
    event.preventDefault();
    const normalized = normalizePropertyKey(newKey);
    if (normalized === undefined) {
      addError = "Enter a property name without colons.";
      return;
    }
    if (properties.some((prop) => prop.key.toLowerCase() === normalized.toLowerCase())) {
      addError = `Property "${normalized}" already exists.`;
      return;
    }
    onset(normalized, defaultPropertyValue(newType));
    adding = false;
    newKey = "";
    addError = undefined;
  }

  function handleRename(oldKey: string, input: HTMLInputElement): void {
    const raw = input.value;
    const normalized = normalizePropertyKey(raw);
    if (normalized === undefined || normalized === oldKey) {
      input.value = oldKey;
      return;
    }
    if (!onrename(oldKey, normalized)) {
      input.value = oldKey;
    }
  }

  function handleTypeChange(key: string, next: string): void {
    if (!isPropertyType(next)) return;
    onset(key, defaultPropertyValue(next));
  }

  function addChip(prop: Extract<NoteProperty, { type: "list" | "tags" }>): void {
    const draft = (chipDrafts[prop.key] ?? "").trim();
    if (draft.length === 0) return;
    const cleaned = prop.type === "tags" ? draft.replace(/^#+/, "") : draft;
    if (cleaned.length === 0) {
      chipDrafts[prop.key] = "";
      return;
    }
    onset(prop.key, { type: prop.type, value: [...prop.value, cleaned] });
    chipDrafts[prop.key] = "";
  }

  function removeChip(prop: Extract<NoteProperty, { type: "list" | "tags" }>, index: number): void {
    onset(prop.key, { type: prop.type, value: prop.value.filter((_, i) => i !== index) });
  }
</script>

{#if properties.length > 0 || adding}
  <section class="properties" class:mobile={layout === "mobile"} aria-label="Page properties">
    <div class="prop-header">
      <button
        type="button"
        class="prop-toggle"
        aria-expanded={expanded}
        aria-controls={panelId}
        onclick={() => (expanded = !expanded)}
      >
        <span class="prop-chevron" class:open={expanded} aria-hidden="true"><Icon name="chevron" /></span>
        <span>Properties</span>
        {#if properties.length > 0}
          <span class="prop-count">{properties.length}</span>
        {/if}
      </button>
      {#if canEdit && !adding}
        <button type="button" class="prop-add-inline" onclick={openAdd}>
          <Icon name="plus" />
          <span>Add property</span>
        </button>
      {/if}
    </div>

    {#if expanded}
      <div id={panelId} class="prop-body">
        {#if properties.length > 0}
          <div class="prop-list" role="list">
            {#each properties as prop (prop.key)}
              <div class="prop-row" role="listitem">
                <div class="prop-key-col">
                  {#if canEdit}
                    <select
                      class="prop-type"
                      aria-label="Type for {prop.key}"
                      value={prop.type}
                      onchange={(event) => handleTypeChange(prop.key, event.currentTarget.value)}
                    >
                      {#each propertyTypes as option (option)}
                        <option value={option}>{typeLabels[option]}</option>
                      {/each}
                    </select>
                    <input
                      type="text"
                      class="prop-key-input"
                      aria-label="Property name {prop.key}"
                      value={prop.key}
                      onblur={(event) => handleRename(prop.key, event.currentTarget)}
                      onkeydown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          event.currentTarget.blur();
                        } else if (event.key === "Escape") {
                          event.currentTarget.value = prop.key;
                          event.currentTarget.blur();
                        }
                      }}
                    />
                  {:else}
                    <span class="prop-type-static">{typeLabels[prop.type]}</span>
                    <span class="prop-key-static">{prop.key}</span>
                  {/if}
                  {#if canEdit && layout === "mobile"}
                    <button
                      type="button"
                      class="prop-remove"
                      aria-label="Remove property {prop.key}"
                      onclick={() => ondelete(prop.key)}
                    >
                      <Icon name="close" />
                    </button>
                  {/if}
                </div>

                <div class="prop-val-col">
                  {#if prop.type === "text"}
                    <input
                      type="text"
                      class="prop-input"
                      aria-label={prop.key}
                      placeholder={canEdit ? "Empty" : ""}
                      readonly={!canEdit}
                      value={prop.value}
                      oninput={(event) => onset(prop.key, { type: "text", value: event.currentTarget.value })}
                    />
                  {:else if prop.type === "number"}
                    <input
                      type="number"
                      step="any"
                      class="prop-input"
                      aria-label={prop.key}
                      placeholder={canEdit ? "Empty" : ""}
                      readonly={!canEdit}
                      value={prop.value ?? ""}
                      oninput={(event) => {
                        const raw = event.currentTarget.value.trim();
                        if (raw === "") {
                          onset(prop.key, { type: "number", value: null });
                        } else {
                          const parsed = Number(raw);
                          if (Number.isFinite(parsed)) onset(prop.key, { type: "number", value: parsed });
                        }
                      }}
                    />
                  {:else if prop.type === "checkbox"}
                    <label class="prop-check">
                      <input
                        type="checkbox"
                        aria-label={prop.key}
                        disabled={!canEdit}
                        checked={prop.value}
                        onchange={(event) => onset(prop.key, { type: "checkbox", value: event.currentTarget.checked })}
                      />
                      <span>{prop.value ? "Checked" : "Unchecked"}</span>
                    </label>
                  {:else if prop.type === "date"}
                    <input
                      type="date"
                      class="prop-input prop-date"
                      aria-label={prop.key}
                      readonly={!canEdit}
                      disabled={!canEdit}
                      value={prop.value ?? ""}
                      onchange={(event) => {
                        const raw = event.currentTarget.value;
                        onset(prop.key, { type: "date", value: raw === "" ? null : raw });
                      }}
                    />
                  {:else if prop.type === "list" || prop.type === "tags"}
                    <div class="prop-chips">
                      {#each prop.value as item, idx (`${item}:${idx}`)}
                        <span class="prop-chip" class:tag={prop.type === "tags"}>
                          <span>{prop.type === "tags" ? `#${item}` : item}</span>
                          {#if canEdit}
                            <button
                              type="button"
                              class="chip-remove"
                              aria-label="Remove {item} from {prop.key}"
                              onclick={() => removeChip(prop, idx)}
                            >
                              <Icon name="close" />
                            </button>
                          {/if}
                        </span>
                      {/each}
                      {#if canEdit}
                        <input
                          type="text"
                          class="chip-input"
                          aria-label="Add to {prop.key}"
                          placeholder={prop.type === "tags" ? "Add tag…" : "Add item…"}
                          value={chipDrafts[prop.key] ?? ""}
                          oninput={(event) => (chipDrafts[prop.key] = event.currentTarget.value)}
                          onkeydown={(event) => {
                            if (event.key === "Enter" || (prop.type === "tags" && event.key === ",")) {
                              event.preventDefault();
                              addChip(prop);
                            } else if (
                              event.key === "Backspace" &&
                              (chipDrafts[prop.key] ?? "") === "" &&
                              prop.value.length > 0
                            ) {
                              removeChip(prop, prop.value.length - 1);
                            }
                          }}
                          onblur={() => addChip(prop)}
                        />
                      {:else if prop.value.length === 0}
                        <span class="prop-empty">Empty</span>
                      {/if}
                    </div>
                  {:else if prop.type === "page"}
                    <div class="prop-page">
                      {#if canEdit}
                        <select
                          class="prop-input prop-select"
                          aria-label={prop.key}
                          value={prop.value ?? ""}
                          onchange={(event) => {
                            const nextId = event.currentTarget.value;
                            onset(prop.key, { type: "page", value: nextId === "" ? null : nextId });
                          }}
                        >
                          <option value="">None</option>
                          {#each linkablePages as target (target.id)}
                            <option value={target.id}>{target.title}</option>
                          {/each}
                        </select>
                      {/if}
                      {#if prop.value !== null}
                        {@const linkedId = prop.value}
                        {@const targetTitle = pageTitleById.get(linkedId)}
                        {#if targetTitle !== undefined}
                          <button
                            type="button"
                            class="prop-page-link"
                            onclick={(event) =>
                              onopen(linkedId, event.metaKey || event.ctrlKey ? "new-tab" : "current")}
                          >
                            <Icon name="note" />
                            <span>{targetTitle}</span>
                          </button>
                        {:else}
                          <span class="prop-empty">Missing page</span>
                        {/if}
                      {:else if !canEdit}
                        <span class="prop-empty">Empty</span>
                      {/if}
                    </div>
                  {/if}
                </div>

                {#if canEdit && layout === "desktop"}
                  <button
                    type="button"
                    class="prop-remove"
                    aria-label="Remove property {prop.key}"
                    onclick={() => ondelete(prop.key)}
                  >
                    <Icon name="close" />
                  </button>
                {/if}
              </div>
            {/each}
          </div>
        {/if}

        {#if adding && canEdit}
          <form class="add-form" onsubmit={submitAdd}>
            <input
              bind:this={newKeyInput}
              type="text"
              class="add-key"
              aria-label="New property name"
              placeholder="Property name"
              autocomplete="off"
              bind:value={newKey}
              oninput={() => (addError = undefined)}
              onkeydown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  cancelAdd();
                }
              }}
            />
            <select class="add-type" aria-label="New property type" bind:value={newType}>
              {#each propertyTypes as option (option)}
                <option value={option}>{typeLabels[option]}</option>
              {/each}
            </select>
            <div class="add-actions">
              <button type="submit" class="add-submit">Add</button>
              <button type="button" class="add-cancel" onclick={cancelAdd}>Cancel</button>
            </div>
            {#if addError !== undefined}
              <p class="add-error" role="alert">{addError}</p>
            {/if}
          </form>
        {/if}
      </div>
    {/if}
  </section>
{:else if canEdit}
  <div class="prop-empty-trigger" class:mobile={layout === "mobile"}>
    <button type="button" class="prop-add-quiet" onclick={openAdd}>
      <Icon name="plus" />
      <span>Add property</span>
    </button>
  </div>
{/if}

<style>
  .prop-empty-trigger {
    margin: -6px 0 14px;
  }

  .prop-add-quiet {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    margin-left: -8px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--tx-4);
    background: transparent;
    border-radius: 6px;
  }

  .prop-add-quiet:hover {
    color: var(--tx-2);
    background: var(--bg-2);
  }

  .prop-add-quiet :global(svg) {
    width: 13px;
    height: 13px;
  }

  .properties {
    container-type: inline-size;
    margin: 0 0 18px;
    padding: 8px 10px;
    background: var(--bg-2);
    border-radius: 10px;
  }

  .prop-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .prop-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 6px;
    margin-left: -6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--tx-3);
    background: transparent;
    border-radius: 6px;
  }

  .prop-toggle:hover {
    color: var(--tx-2);
    background: var(--bg-3);
  }

  .prop-chevron {
    display: inline-flex;
    transition: transform 0.12s ease;
  }

  .prop-chevron.open {
    transform: rotate(90deg);
  }

  .prop-chevron :global(svg) {
    width: 12px;
    height: 12px;
  }

  .prop-count {
    padding: 0 6px;
    font-size: 11px;
    font-weight: 600;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 999px;
  }

  .prop-add-inline {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 6px;
  }

  .prop-add-inline:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .prop-add-inline :global(svg) {
    width: 12px;
    height: 12px;
  }

  .prop-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 6px;
  }

  .prop-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .prop-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 30px;
  }

  .prop-key-col {
    display: flex;
    align-items: center;
    gap: 6px;
    width: clamp(140px, 38%, 210px);
    flex: none;
    min-width: 0;
  }

  .prop-type {
    flex: none;
    width: 78px;
    height: 26px;
    padding: 0 4px;
    font-size: 11.5px;
    color: var(--tx-3);
    background: var(--bg-3);
    border: none;
    border-radius: 5px;
  }

  .prop-key-input {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 6px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--tx-2);
    background: transparent;
    border: none;
    border-radius: 5px;
  }

  .prop-key-input:hover,
  .prop-key-input:focus {
    color: var(--tx);
    background: var(--bg-3);
    outline: none;
  }

  .prop-type-static {
    flex: none;
    padding: 2px 6px;
    font-size: 11px;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 5px;
  }

  .prop-key-static {
    flex: 1;
    min-width: 0;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--tx-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .prop-val-col {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .prop-input {
    width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 8px;
    font-size: 13px;
    color: var(--tx);
    background: transparent;
    border: none;
    border-radius: 6px;
  }

  .prop-input:hover:not(:read-only),
  .prop-input:focus:not(:read-only) {
    background: var(--bg-3);
    outline: none;
  }

  .prop-date {
    width: auto;
    max-width: 100%;
  }

  .prop-check {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 6px;
    font-size: 13px;
    color: var(--tx-2);
    cursor: pointer;
  }

  .prop-check input {
    width: 15px;
    height: 15px;
    accent-color: var(--accent);
  }

  .prop-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    width: 100%;
    min-width: 0;
    padding: 2px 4px;
  }

  .prop-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    padding: 2px 8px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-2);
    background: var(--bg-3);
    border-radius: 999px;
  }

  .prop-chip.tag {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .chip-remove {
    display: inline-grid;
    place-items: center;
    width: 16px;
    height: 16px;
    margin-right: -4px;
    padding: 0;
    color: inherit;
    background: transparent;
    border-radius: 999px;
    opacity: 0.7;
  }

  .chip-remove:hover {
    opacity: 1;
    background: var(--bg-4);
  }

  .chip-remove :global(svg) {
    width: 10px;
    height: 10px;
  }

  .chip-input {
    flex: 1;
    min-width: 84px;
    height: 24px;
    padding: 0 4px;
    font-size: 12.5px;
    color: var(--tx);
    background: transparent;
    border: none;
    outline: none;
  }

  .prop-page {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    width: 100%;
  }

  .prop-select {
    flex: 1;
    min-width: 120px;
    background: var(--bg-3);
  }

  .prop-page-link {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    padding: 3px 8px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--accent-text);
    background: var(--accent-tint);
    border-radius: 6px;
  }

  .prop-page-link span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .prop-page-link :global(svg) {
    width: 13px;
    height: 13px;
    flex: none;
  }

  .prop-empty {
    padding: 0 6px;
    font-size: 12.5px;
    color: var(--tx-4);
  }

  .prop-remove {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    flex: none;
    color: var(--tx-4);
    background: transparent;
    border-radius: 5px;
  }

  .prop-remove:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .prop-remove :global(svg) {
    width: 13px;
    height: 13px;
  }

  .add-form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--bg-3);
  }

  .add-key {
    flex: 1;
    min-width: 120px;
    height: 30px;
    padding: 0 8px;
    font-size: 13px;
    color: var(--tx);
    background: var(--bg-3);
    border: none;
    border-radius: 6px;
  }

  .add-type {
    height: 30px;
    padding: 0 8px;
    font-size: 12.5px;
    color: var(--tx-2);
    background: var(--bg-3);
    border: none;
    border-radius: 6px;
  }

  .add-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .add-submit,
  .add-cancel {
    height: 30px;
    padding: 0 10px;
    font-size: 12.5px;
    font-weight: 500;
    border-radius: 6px;
  }

  .add-submit {
    color: var(--accent-on);
    background: var(--accent);
  }

  .add-cancel {
    color: var(--tx-2);
    background: var(--bg-3);
  }

  .add-error {
    flex-basis: 100%;
    margin: 0;
    font-size: 12px;
    color: var(--ember-text);
  }

  @container (max-width: 380px) {
    .prop-list {
      gap: 8px;
    }

    .prop-row {
      flex-wrap: wrap;
      gap: 4px 6px;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--bg-3);
    }

    .prop-row:last-child {
      padding-bottom: 0;
      border-bottom: none;
    }

    .prop-key-col {
      width: auto;
      flex: 1 1 0;
    }

    .prop-val-col {
      order: 3;
      flex-basis: 100%;
    }
  }

  .prop-empty-trigger.mobile .prop-add-quiet {
    min-height: 36px;
    font-size: 13.5px;
  }

  .properties.mobile {
    padding: 10px 12px;
  }

  .properties.mobile .prop-list {
    gap: 10px;
  }

  .properties.mobile .prop-row {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--bg-3);
  }

  .properties.mobile .prop-row:last-child {
    padding-bottom: 0;
    border-bottom: none;
  }

  .properties.mobile .prop-key-col {
    width: 100%;
  }

  .properties.mobile .prop-type,
  .properties.mobile .prop-key-input {
    height: 34px;
    font-size: 13.5px;
  }

  .properties.mobile .prop-input,
  .properties.mobile .add-key,
  .properties.mobile .add-type,
  .properties.mobile .add-submit,
  .properties.mobile .add-cancel {
    height: 38px;
    font-size: 14px;
  }

  .properties.mobile .prop-input {
    background: var(--bg-3);
  }

  .properties.mobile .prop-remove {
    width: 34px;
    height: 34px;
  }
</style>
