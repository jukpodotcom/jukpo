<!-- Compact Obsidian-style Page properties bar for Desktop and Mobile, bound to NoteDoc's Y.Map("properties"). -->
<script lang="ts">
  import { tick } from "svelte";
  import {
    convertPropertyValue,
    defaultPropertyValue,
    foldTag,
    normalizePropertyKey,
    propertyTypes,
    type NoteProperty,
    type PropertyType,
    type PropertyValue,
  } from "@jukpo/core/note-doc";
  import type { NoteSummary, PropertyKeySuggestion } from "../../bridge";
  import type { OpenMode } from "../tabs";
  import { noteDisplayTitle } from "../tree";
  import ActionSheet from "./ActionSheet.svelte";
  import ContextMenu, { type MenuAction } from "./ContextMenu.svelte";
  import Icon, { type UiIconName } from "./Icon.svelte";

  let {
    layout,
    properties,
    spaceNotes,
    selfNoteId,
    canEdit,
    listKeys,
    listTags,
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
    listKeys?: () => Promise<PropertyKeySuggestion[]>;
    listTags?: () => Promise<string[]>;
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

  const typeIcons: Record<PropertyType, UiIconName> = {
    text: "prop-text",
    number: "prop-number",
    checkbox: "prop-checkbox",
    date: "prop-date",
    list: "prop-list",
    tags: "prop-tags",
    page: "link",
  };

  const panelId = $props.id();
  let expanded = $state(true);
  let adding = $state(false);
  let newKey = $state("");
  let newType = $state<PropertyType>("text");
  let addError = $state<string | undefined>(undefined);
  let newKeyInput = $state<HTMLInputElement | null>(null);
  let addBtnEl = $state<HTMLButtonElement | null>(null);
  let panelEl = $state<HTMLDivElement | null>(null);
  let chipDrafts = $state<Record<string, string>>({});
  let numberDrafts = $state<Record<string, string>>({});
  let spaceSuggestions = $state.raw<PropertyKeySuggestion[]>([]);
  let suggestionSeq = 0;
  let spaceTags = $state.raw<string[]>([]);
  let tagSeq = 0;
  let focusedTagKey = $state<string | undefined>(undefined);
  let menuTarget = $state.raw<{ key: string; at: { x: number; y: number }; trigger: HTMLElement } | undefined>(
    undefined,
  );

  const activeMenuProp = $derived(
    menuTarget === undefined
      ? undefined
      : properties.find((prop) => prop.key.toLowerCase() === menuTarget?.key.toLowerCase()),
  );

  $effect(() => {
    if (menuTarget !== undefined && (!canEdit || activeMenuProp === undefined)) {
      menuTarget = undefined;
    }
  });

  const builtInSuggestions: readonly PropertyKeySuggestion[] = [{ key: "tags", type: "tags" }];

  const filteredSuggestions = $derived.by((): PropertyKeySuggestion[] => {
    const query = newKey.trim().toLowerCase();
    const combined: PropertyKeySuggestion[] = [];
    for (const item of [...spaceSuggestions, ...builtInSuggestions]) {
      const lower = item.key.toLowerCase();
      if (properties.some((prop) => prop.key.toLowerCase() === lower)) continue;
      if (combined.some((entry) => entry.key.toLowerCase() === lower)) continue;
      if (query.length > 0 && !lower.includes(query)) continue;
      combined.push(item);
      if (combined.length >= 6) break;
    }
    return combined;
  });

  const linkablePages = $derived(
    spaceNotes
      .filter((note) => note.id !== selfNoteId)
      .map((note) => ({ id: note.id, title: noteDisplayTitle(note.title) }))
      .sort((a, b) => a.title.localeCompare(b.title)),
  );

  const pageTitleById = $derived(new Map(linkablePages.map((page) => [page.id, page.title])));

  function openAdd(): void {
    expanded = true;
    adding = true;
    newKey = "";
    newType = "text";
    addError = undefined;
    if (listKeys !== undefined) {
      const seq = ++suggestionSeq;
      void listKeys()
        .then((keys) => {
          if (seq === suggestionSeq) spaceSuggestions = keys;
        })
        .catch(() => {});
    }
    void tick().then(() => newKeyInput?.focus());
  }

  function focusRowControl(key: string, selector: string): void {
    void tick().then(() => {
      const row = panelEl?.querySelector(`[data-prop-key="${CSS.escape(key)}"]`);
      const control = row?.querySelector(selector);
      if (control instanceof HTMLElement) control.focus();
    });
  }

  function applySuggestion(suggestion: PropertyKeySuggestion): void {
    onset(suggestion.key, defaultPropertyValue(suggestion.type));
    adding = false;
    newKey = "";
    addError = undefined;
    focusRowControl(suggestion.key, ".prop-val-col input, .prop-val-col select, .prop-val-col button");
  }

  function cancelAdd(): void {
    adding = false;
    newKey = "";
    addError = undefined;
    void tick().then(() => addBtnEl?.focus());
  }

  function submitAdd(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = newKey.trim();
    if (trimmed.length === 0) {
      addError = "Enter a property name.";
      return;
    }
    if (trimmed.length > 120) {
      addError = "Property names must be 120 characters or fewer.";
      return;
    }
    const normalized = normalizePropertyKey(newKey);
    if (normalized === undefined) {
      addError = "Property names cannot contain colons or line breaks.";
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
    focusRowControl(normalized, ".prop-val-col input, .prop-val-col select, .prop-val-col button");
  }

  function handleRename(oldKey: string, event: FocusEvent & { currentTarget: HTMLInputElement }): void {
    const input = event.currentTarget;
    const normalized = normalizePropertyKey(input.value);
    if (normalized === undefined || normalized === oldKey) {
      input.value = oldKey;
      return;
    }
    const row = input.closest(".prop-row");
    const movingToValue =
      event.relatedTarget instanceof Node &&
      row !== null &&
      row.querySelector(".prop-val-col")?.contains(event.relatedTarget) === true;
    if (!onrename(oldKey, normalized)) {
      input.value = oldKey;
      return;
    }
    if (movingToValue) {
      focusRowControl(normalized, ".prop-val-col input, .prop-val-col select, .prop-val-col button");
    }
  }

  function openPropMenu(prop: NoteProperty, trigger: HTMLElement): void {
    const rect = trigger.getBoundingClientRect();
    menuTarget = { key: prop.key, at: { x: rect.left, y: rect.bottom + 4 }, trigger };
  }

  function menuActionsFor(prop: NoteProperty): MenuAction[] {
    const typeItems: MenuAction[] = propertyTypes.map((option) => ({
      label: typeLabels[option],
      icon: typeIcons[option],
      checked: prop.type === option,
      run: () => {
        const live = properties.find((item) => item.key.toLowerCase() === prop.key.toLowerCase());
        if (live === undefined || option === live.type) return;
        onset(
          live.key,
          convertPropertyValue(live, option, (id) => pageTitleById.get(id)),
        );
      },
    }));
    typeItems.push({
      label: "Remove property",
      icon: "trash",
      destructive: true,
      dividerBefore: true,
      run: () => {
        const index = properties.findIndex((item) => item.key.toLowerCase() === prop.key.toLowerCase());
        if (index < 0) return;
        const live = properties[index];
        if (live === undefined) return;
        const neighbor = properties[index + 1] ?? properties[index - 1];
        ondelete(live.key);
        if (neighbor !== undefined) {
          focusRowControl(neighbor.key, ".prop-type-btn");
        } else {
          void tick().then(() => addBtnEl?.focus());
        }
      },
    });
    return typeItems;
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

  function loadSpaceTags(): void {
    if (listTags === undefined) return;
    const seq = ++tagSeq;
    void listTags()
      .then((tags) => {
        if (seq === tagSeq) spaceTags = tags;
      })
      .catch(() => {});
  }

  function matchingTagsFor(prop: Extract<NoteProperty, { type: "tags" }>): string[] {
    const query = foldTag((chipDrafts[prop.key] ?? "").trim().replace(/^#+/, ""));
    const prefix: string[] = [];
    const contains: string[] = [];
    for (const tag of spaceTags) {
      const folded = foldTag(tag);
      if (prop.value.some((existing) => foldTag(existing) === folded)) continue;
      if (query.length === 0 || folded.startsWith(query)) {
        prefix.push(tag);
      } else if (folded.includes(query)) {
        contains.push(tag);
      }
    }
    return [...prefix, ...contains].slice(0, 6);
  }

  function pickTagSuggestion(prop: Extract<NoteProperty, { type: "tags" }>, tag: string): void {
    onset(prop.key, { type: "tags", value: [...prop.value, tag] });
    chipDrafts[prop.key] = "";
    focusRowControl(prop.key, ".chip-input");
  }

  function removeChip(prop: Extract<NoteProperty, { type: "list" | "tags" }>, index: number): void {
    onset(prop.key, { type: prop.type, value: prop.value.filter((_, i) => i !== index) });
  }
</script>

{#if properties.length > 0 || adding}
  <section class="properties" class:mobile={layout === "mobile"} aria-label="Page properties">
    <button
      type="button"
      class="prop-toggle"
      aria-expanded={expanded}
      aria-controls={panelId}
      onclick={() => (expanded = !expanded)}
    >
      <span class="prop-chevron" class:open={expanded} aria-hidden="true"><Icon name="chevron" /></span>
      <span>Properties{properties.length > 0 ? ` (${properties.length})` : ""}</span>
    </button>

    {#if expanded}
      <div id={panelId} class="prop-panel" bind:this={panelEl}>
        {#if properties.length > 0}
          <div class="prop-list" role="list">
            {#each properties as prop (prop.key)}
              <div class="prop-row" role="listitem" data-prop-key={prop.key}>
                <div class="prop-key-col">
                  {#if canEdit}
                    <button
                      type="button"
                      class="prop-type-btn"
                      aria-label="Options for property {prop.key}"
                      onclick={(event) => openPropMenu(prop, event.currentTarget)}
                    >
                      <Icon name={typeIcons[prop.type]} />
                    </button>
                    <input
                      type="text"
                      class="prop-key-input"
                      aria-label="Property name {prop.key}"
                      value={prop.key}
                      onblur={(event) => handleRename(prop.key, event)}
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
                    <span class="prop-type-icon" aria-hidden="true"><Icon name={typeIcons[prop.type]} /></span>
                    <span class="prop-key-static">{prop.key}</span>
                  {/if}
                </div>

                <div class="prop-val-col">
                  {#if prop.type === "text"}
                    <input
                      type="text"
                      class="prop-input"
                      aria-label={prop.key}
                      placeholder={canEdit ? "Value" : ""}
                      readonly={!canEdit}
                      value={prop.value}
                      oninput={(event) => {
                        if (!(event instanceof InputEvent && event.isComposing)) {
                          onset(prop.key, { type: "text", value: event.currentTarget.value });
                        }
                      }}
                      oncompositionend={(event) => onset(prop.key, { type: "text", value: event.currentTarget.value })}
                    />
                  {:else if prop.type === "number"}
                    <input
                      type="number"
                      step="any"
                      class="prop-input"
                      aria-label={prop.key}
                      placeholder={canEdit ? "Value" : ""}
                      readonly={!canEdit}
                      value={numberDrafts[prop.key] ?? (prop.value === null ? "" : String(prop.value))}
                      oninput={(event) => {
                        const target = event.currentTarget;
                        numberDrafts[prop.key] = target.value;
                        if (target.validity.badInput) return;
                        const raw = target.value.trim();
                        if (raw === "") {
                          onset(prop.key, { type: "number", value: null });
                        } else {
                          const parsed = Number(raw);
                          if (Number.isFinite(parsed)) onset(prop.key, { type: "number", value: parsed });
                        }
                      }}
                      onblur={(event) => {
                        const target = event.currentTarget;
                        delete numberDrafts[prop.key];
                        if (target.validity.badInput) {
                          target.value = prop.value === null ? "" : String(prop.value);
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
                    <div
                      class="prop-chips"
                      onfocusout={(event) => {
                        const next = event.relatedTarget;
                        if (next instanceof Node && event.currentTarget.contains(next)) return;
                        addChip(prop);
                        if (focusedTagKey === prop.key) focusedTagKey = undefined;
                      }}
                    >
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
                          placeholder={prop.value.length === 0 ? (prop.type === "tags" ? "Add tag…" : "Add item…") : ""}
                          value={chipDrafts[prop.key] ?? ""}
                          onfocus={() => {
                            if (prop.type === "tags") {
                              focusedTagKey = prop.key;
                              loadSpaceTags();
                            }
                          }}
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
                        />
                      {:else if prop.value.length === 0}
                        <span class="prop-empty">Empty</span>
                      {/if}
                      {#if canEdit && prop.type === "tags" && focusedTagKey === prop.key}
                        {@const tagChoices = matchingTagsFor(prop)}
                        {#if tagChoices.length > 0}
                          <div class="tag-suggestions" role="group" aria-label="Tag suggestions">
                            {#each tagChoices as tag (tag)}
                              <button
                                type="button"
                                class="suggestion-chip"
                                onpointerdown={(event) => event.preventDefault()}
                                onclick={() => pickTagSuggestion(prop, tag)}
                              >
                                #{tag}
                              </button>
                            {/each}
                          </div>
                        {/if}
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
            {#if filteredSuggestions.length > 0}
              <div class="suggestions" role="group" aria-label="Property suggestions">
                {#each filteredSuggestions as suggestion (suggestion.key)}
                  <button type="button" class="suggestion-chip" onclick={() => applySuggestion(suggestion)}>
                    <span class="suggestion-icon" aria-hidden="true"><Icon name={typeIcons[suggestion.type]} /></span>
                    <span>{suggestion.key}</span>
                  </button>
                {/each}
              </div>
            {/if}
          </form>
        {:else if canEdit}
          <button type="button" class="prop-add-row" bind:this={addBtnEl} onclick={openAdd}>
            <span class="prop-add-icon" aria-hidden="true"><Icon name="plus" /></span>
            <span>Add property</span>
          </button>
        {/if}
      </div>
    {/if}
  </section>
{:else if canEdit}
  <div class="prop-empty-trigger" class:mobile={layout === "mobile"}>
    <button type="button" class="prop-add-quiet" bind:this={addBtnEl} onclick={openAdd}>
      <Icon name="plus" />
      <span>Add property</span>
    </button>
  </div>
{/if}

{#if menuTarget !== undefined && activeMenuProp !== undefined}
  {@const target = menuTarget}
  {@const menuProp = activeMenuProp}
  {#if layout === "mobile"}
    <ActionSheet label={menuProp.key} actions={menuActionsFor(menuProp)} onclose={() => (menuTarget = undefined)} />
  {:else}
    <ContextMenu
      label="Options for {menuProp.key}"
      at={target.at}
      trigger={target.trigger}
      actions={menuActionsFor(menuProp)}
      onclose={() => (menuTarget = undefined)}
    />
  {/if}
{/if}

<style>
  .prop-empty-trigger {
    margin: -4px 0 12px;
  }

  .prop-add-quiet,
  .prop-add-row {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-4);
    background: transparent;
    border-radius: 5px;
  }

  .prop-add-quiet {
    padding: 3px 6px 3px 0;
  }

  .prop-add-row {
    align-self: flex-start;
    gap: 4px;
    height: 24px;
    margin-top: 2px;
    padding: 0 6px 0 0;
  }

  .prop-add-icon {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    flex: none;
  }

  .prop-add-quiet:hover,
  .prop-add-row:hover {
    color: var(--tx-2);
    background: var(--bg-3);
  }

  .prop-add-quiet :global(svg),
  .prop-add-row :global(svg) {
    width: 12px;
    height: 12px;
  }

  .properties {
    margin: 0 0 14px;
  }

  .prop-toggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 5px 2px 0;
    margin: 0 0 4px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--tx-4);
    background: transparent;
    border-radius: 4px;
  }

  .prop-toggle:hover {
    color: var(--tx-2);
  }

  .prop-chevron {
    display: inline-flex;
    transition: transform 0.12s ease;
  }

  .prop-chevron.open {
    transform: rotate(90deg);
  }

  .prop-chevron :global(svg) {
    width: 11px;
    height: 11px;
  }

  .prop-panel {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 4px 6px;
    background: var(--bg-2);
    border-radius: 7px;
  }

  .prop-list {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .prop-row {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-height: 26px;
    border-radius: 5px;
  }

  .prop-row:hover {
    background: var(--bg-3);
  }

  .prop-key-col {
    display: flex;
    align-items: center;
    gap: 4px;
    width: clamp(92px, 30%, 148px);
    min-height: 26px;
    flex: none;
    min-width: 0;
  }

  .prop-type-btn,
  .prop-type-icon {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    flex: none;
    color: var(--tx-4);
    background: transparent;
    border-radius: 4px;
  }

  .prop-type-btn:hover {
    color: var(--tx-2);
    background: var(--bg-3);
  }

  .prop-type-btn :global(svg),
  .prop-type-icon :global(svg) {
    width: 13px;
    height: 13px;
  }

  .prop-key-input {
    flex: 1;
    min-width: 0;
    min-height: 0;
    height: 24px;
    padding: 0 4px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border: none;
    border-radius: 4px;
  }

  .prop-key-input:focus {
    color: var(--tx);
    background: var(--bg-3);
    outline: none;
  }

  .prop-key-static {
    flex: 1;
    min-width: 0;
    padding: 0 4px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--tx-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .prop-val-col {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    min-height: 26px;
  }

  .prop-input {
    width: 100%;
    min-width: 0;
    min-height: 0;
    height: 24px;
    padding: 0 5px;
    font-size: 12.5px;
    color: var(--tx);
    background: transparent;
    border: none;
    border-radius: 4px;
  }

  .prop-input::placeholder {
    color: var(--tx-4);
  }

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
    padding: 0 5px;
    cursor: pointer;
  }

  .prop-check input {
    width: 14px;
    height: 14px;
    accent-color: var(--accent);
  }

  .prop-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    width: 100%;
    min-width: 0;
    padding: 2px 4px;
  }

  .prop-chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    max-width: 100%;
    padding: 1px 6px;
    font-size: 11.5px;
    font-weight: 500;
    line-height: 1.4;
    color: var(--tx-2);
    background: var(--bg-3);
    border-radius: 4px;
  }

  .prop-chip.tag {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .chip-remove {
    display: inline-grid;
    place-items: center;
    width: 13px;
    height: 13px;
    margin-right: -2px;
    padding: 0;
    color: inherit;
    background: transparent;
    border-radius: 3px;
    opacity: 0.45;
  }

  .chip-remove:hover {
    opacity: 1;
    background: var(--bg-4);
  }

  .chip-remove :global(svg) {
    width: 9px;
    height: 9px;
  }

  .chip-input {
    flex: 1 1 16px;
    min-width: 16px;
    min-height: 0;
    height: 20px;
    padding: 0 3px;
    font-size: 12px;
    color: var(--tx);
    background: transparent;
    border: none;
    border-radius: 3px;
  }

  .chip-input::placeholder {
    color: var(--tx-4);
  }

  .prop-page {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    width: 100%;
  }

  .prop-select {
    flex: 1;
    min-width: 90px;
    background: var(--bg-3);
  }

  .prop-page-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    padding: 1px 6px;
    font-size: 12px;
    font-weight: 500;
    color: var(--accent-text);
    background: var(--accent-tint);
    border-radius: 4px;
  }

  .prop-page-link span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .prop-page-link :global(svg) {
    width: 12px;
    height: 12px;
    flex: none;
  }

  .prop-empty {
    padding: 0 5px;
    font-size: 12px;
    color: var(--tx-4);
  }

  .add-form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 3px;
    padding: 6px 2px 2px;
    border-top: 1px solid var(--bg-3);
  }

  .add-key {
    flex: 1;
    min-width: 110px;
    min-height: 0;
    height: 26px;
    padding: 0 8px;
    font-size: 12.5px;
    color: var(--tx);
    background: var(--bg-3);
    border: none;
    border-radius: 5px;
  }

  .add-type {
    height: 26px;
    padding: 0 6px;
    font-size: 12px;
    color: var(--tx-2);
    background: var(--bg-3);
    border: none;
    border-radius: 5px;
  }

  .add-actions {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .add-submit,
  .add-cancel {
    height: 26px;
    padding: 0 9px;
    font-size: 12px;
    font-weight: 500;
    border-radius: 5px;
  }

  .add-submit {
    color: var(--accent-on);
    background: var(--accent);
  }

  .add-cancel {
    color: var(--tx-3);
    background: var(--bg-3);
  }

  .add-error {
    flex-basis: 100%;
    margin: 0;
    font-size: 11.5px;
    color: var(--ember-text);
  }

  .suggestions,
  .tag-suggestions {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .tag-suggestions {
    padding-top: 2px;
  }

  .suggestion-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    font-size: 11.5px;
    color: var(--tx-2);
    background: var(--bg-3);
    border-radius: 4px;
  }

  .suggestion-chip:hover {
    color: var(--tx);
    background: var(--bg-4);
  }

  .suggestion-icon {
    display: inline-flex;
    color: var(--tx-4);
  }

  .suggestion-icon :global(svg) {
    width: 11px;
    height: 11px;
  }

  .prop-empty-trigger.mobile .prop-add-quiet {
    min-height: 44px;
    font-size: 13px;
  }

  .properties.mobile .prop-toggle {
    min-height: 44px;
  }

  .properties.mobile .prop-row {
    min-height: 44px;
  }

  .properties.mobile .prop-row:hover {
    background: transparent;
  }

  .properties.mobile .prop-key-col {
    width: clamp(96px, 34%, 132px);
    min-height: 44px;
  }

  .properties.mobile .prop-val-col {
    min-height: 44px;
  }

  .properties.mobile .prop-type-btn,
  .properties.mobile .prop-add-icon {
    width: 36px;
    height: 44px;
    margin-left: -4px;
  }

  .properties.mobile .chip-remove {
    position: relative;
    width: 22px;
    height: 22px;
    margin-right: -4px;
  }

  .properties.mobile .chip-remove::after {
    content: "";
    position: absolute;
    inset: -11px;
  }

  .properties.mobile .prop-check {
    min-width: 44px;
    min-height: 44px;
    justify-content: center;
    margin-left: -12px;
  }

  .properties.mobile .prop-check input {
    width: 18px;
    height: 18px;
  }

  .properties.mobile .chip-input {
    min-height: 36px;
    height: 36px;
    font-size: 16px;
  }

  .properties.mobile .prop-page-link,
  .properties.mobile .suggestion-chip {
    min-height: 36px;
    padding: 6px 10px;
    font-size: 14px;
  }

  .properties.mobile .prop-add-row {
    min-height: 44px;
    font-size: 13px;
  }

  .properties.mobile .prop-key-input,
  .properties.mobile .prop-input {
    height: 36px;
    font-size: 16px;
  }

  .properties.mobile .add-key,
  .properties.mobile .add-type {
    height: 44px;
    font-size: 16px;
  }

  .properties.mobile .add-submit,
  .properties.mobile .add-cancel {
    height: 44px;
    font-size: 14px;
  }
</style>
