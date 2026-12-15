<!-- Edits one Page property's value with the control its type calls for, holding unfinished drafts locally. -->
<script lang="ts">
  import { tick } from "svelte";
  import { rankTags, type NoteProperty, type PropertyValue } from "@jukpo/core/note-doc";
  import type { OpenMode } from "../tabs";
  import Icon from "./Icon.svelte";

  let {
    prop,
    canEdit,
    pageTitles,
    listTags,
    onset,
    onopen,
  }: {
    prop: NoteProperty;
    canEdit: boolean;
    /** The Pages a page property may link to, by id, in the order its picker lists them. */
    pageTitles: ReadonlyMap<string, string>;
    listTags?: () => Promise<string[]>;
    onset: (key: string, value: PropertyValue) => void;
    onopen: (noteId: string, mode: OpenMode) => void;
  } = $props();

  type ChipProperty = Extract<NoteProperty, { type: "list" | "tags" }>;
  type TagsProperty = Extract<NoteProperty, { type: "tags" }>;

  let chipDraft = $state("");
  let numberDraft = $state<string | undefined>(undefined);
  let chipInput = $state<HTMLInputElement | null>(null);
  let tagsFocused = $state(false);
  let spaceTags = $state.raw<string[]>([]);
  let tagSeq = 0;

  function addChip(chips: ChipProperty): void {
    const draft = chipDraft.trim();
    if (draft.length === 0) return;
    const cleaned = chips.type === "tags" ? draft.replace(/^#+/, "") : draft;
    if (cleaned.length === 0) {
      chipDraft = "";
      return;
    }
    onset(chips.key, { type: chips.type, value: [...chips.value, cleaned] });
    chipDraft = "";
  }

  function removeChip(chips: ChipProperty, index: number): void {
    onset(chips.key, { type: chips.type, value: chips.value.filter((_, i) => i !== index) });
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

  function pickTagSuggestion(tags: TagsProperty, tag: string): void {
    onset(tags.key, { type: "tags", value: [...tags.value, tag] });
    chipDraft = "";
    void tick().then(() => chipInput?.focus());
  }
</script>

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
    value={numberDraft ?? (prop.value === null ? "" : String(prop.value))}
    oninput={(event) => {
      const target = event.currentTarget;
      numberDraft = target.value;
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
      numberDraft = undefined;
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
  {@const chips = prop}
  <div
    class="prop-chips"
    onfocusout={(event) => {
      const next = event.relatedTarget;
      if (next instanceof Node && event.currentTarget.contains(next)) return;
      addChip(chips);
      tagsFocused = false;
    }}
  >
    {#each chips.value as item, idx (`${item}:${idx}`)}
      <span class="prop-chip" class:tag={chips.type === "tags"}>
        <span>{chips.type === "tags" ? `#${item}` : item}</span>
        {#if canEdit}
          <button
            type="button"
            class="chip-remove"
            aria-label="Remove {item} from {chips.key}"
            onclick={() => removeChip(chips, idx)}
          >
            <Icon name="close" />
          </button>
        {/if}
      </span>
    {/each}
    {#if canEdit}
      <input
        bind:this={chipInput}
        type="text"
        class="chip-input"
        aria-label="Add to {chips.key}"
        placeholder={chips.value.length === 0 ? (chips.type === "tags" ? "Add tag…" : "Add item…") : ""}
        value={chipDraft}
        onfocus={() => {
          if (chips.type === "tags") {
            tagsFocused = true;
            loadSpaceTags();
          }
        }}
        oninput={(event) => (chipDraft = event.currentTarget.value)}
        onkeydown={(event) => {
          if (event.key === "Enter" || (chips.type === "tags" && event.key === ",")) {
            event.preventDefault();
            addChip(chips);
          } else if (event.key === "Backspace" && chipDraft === "" && chips.value.length > 0) {
            removeChip(chips, chips.value.length - 1);
          }
        }}
      />
    {:else if chips.value.length === 0}
      <span class="prop-empty">Empty</span>
    {/if}
    {#if canEdit && chips.type === "tags" && tagsFocused}
      {@const tagChoices = rankTags(chipDraft, spaceTags, { limit: 6, exclude: chips.value })}
      {#if tagChoices.length > 0}
        <div class="tag-suggestions" role="group" aria-label="Tag suggestions">
          {#each tagChoices as tag (tag)}
            <button
              type="button"
              class="suggestion-chip"
              onpointerdown={(event) => event.preventDefault()}
              onclick={() => pickTagSuggestion(chips, tag)}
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
        {#each pageTitles as [id, title] (id)}
          <option value={id}>{title}</option>
        {/each}
      </select>
    {/if}
    {#if prop.value !== null}
      {@const linkedId = prop.value}
      {@const targetTitle = pageTitles.get(linkedId)}
      {#if targetTitle !== undefined}
        <button
          type="button"
          class="prop-page-link"
          onclick={(event) => onopen(linkedId, event.metaKey || event.ctrlKey ? "new-tab" : "current")}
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

<style>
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

  .tag-suggestions {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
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

  /* PagePropertiesBar's section carries the mobile class, outside this component. */
  :global(.properties.mobile) .chip-remove {
    position: relative;
    width: 22px;
    height: 22px;
    margin-right: -4px;
  }

  :global(.properties.mobile) .chip-remove::after {
    content: "";
    position: absolute;
    inset: -11px;
  }

  :global(.properties.mobile) .prop-check {
    min-width: 44px;
    min-height: 44px;
    justify-content: center;
    margin-left: -12px;
  }

  :global(.properties.mobile) .prop-check input {
    width: 18px;
    height: 18px;
  }

  :global(.properties.mobile) .chip-input {
    min-height: 36px;
    height: 36px;
    font-size: 16px;
  }

  :global(.properties.mobile) .prop-page-link,
  :global(.properties.mobile) .suggestion-chip {
    min-height: 36px;
    padding: 6px 10px;
    font-size: 14px;
  }

  :global(.properties.mobile) .prop-input {
    height: 36px;
    font-size: 16px;
  }
</style>
