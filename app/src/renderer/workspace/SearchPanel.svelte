<!--
  Desktop search over one Space's Pages: recent Pages on a blank query, ranked matches with marked words otherwise,
  all usable from the keyboard. Only the answer to the latest query shows, however the answers arrive.
-->
<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import type { HighlightedText, SearchResult } from "../../bridge";
  import { returnFocus } from "../focus-return";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import Icon from "./Icon.svelte";

  let {
    search,
    placeholder = "Search pages…",
    emptySpaceText = "No pages in this space yet",
    onopen,
    onclose,
  }: {
    search: (query: string) => Promise<readonly SearchResult[]>;
    placeholder?: string;
    emptySpaceText?: string;
    /** Called once at most; the opener moves focus to the Page. */
    onopen: (noteId: string, mode: OpenMode) => void;
    /** Called on Escape or a click outside, after focus went back to where it was before the panel opened. */
    onclose: () => void;
  } = $props();

  const typingPauseMs = 80;
  const mac = document.documentElement.dataset.platform === "mac";
  const previous = document.activeElement;

  let query = $state("");
  let results = $state.raw<readonly SearchResult[]>([]);
  /** The query `results` answer, undefined until the first answer arrives. */
  let answered = $state<string | undefined>(undefined);
  let selected = $state(0);
  let panel = $state<HTMLDivElement | undefined>(undefined);
  let input = $state<HTMLInputElement | undefined>(undefined);
  /** The latest search asked for; only its answer shows. */
  let asking: { query: string; answer: Promise<readonly SearchResult[]> } | undefined;
  let typingTimer: ReturnType<typeof setTimeout> | undefined;
  /** Set once the panel opened a Page or was cancelled; nothing opens after that. */
  let closed = false;
  /** Moves on each time the Space's Pages change, so an answer asked for before then no longer counts. */
  let version = 0;
  /** Whether the pointer went down on the backdrop itself, so only a click that also started there closes. */
  let backdropDown = false;

  const recent = $derived((answered ?? query).trim() === "");
  const heading = $derived(recent ? "Recent pages" : "Pages");
  const listed = $derived(results.length > 0);
  // Rows left from an earlier query stay on screen until the new answer comes, but must not open.
  const stale = $derived(query !== answered);

  $effect(() => {
    const current = query;
    typingTimer = setTimeout(() => void ask(current), current.trim() === "" ? 0 : typingPauseMs);
    return () => clearTimeout(typingTimer);
  });

  $effect(() => {
    input?.focus();
  });

  onDestroy(() => {
    closed = true;
  });

  $effect(() => {
    document.getElementById(optionId(selected))?.scrollIntoView({ block: "nearest" });
  });

  /** Answers `current`, joining a search for it that is still running; a selected Page stays selected if listed. */
  function ask(current: string): Promise<readonly SearchResult[]> {
    if (asking?.query === current) return asking.answer;
    const entry = { query: current, answer: search(current).catch((): readonly SearchResult[] => []) };
    asking = entry;
    void entry.answer.then((found) => {
      if (asking !== entry) return;
      asking = undefined;
      const kept = answered === current ? results[selected]?.noteId : undefined;
      results = found;
      answered = current;
      selected = Math.max(
        0,
        found.findIndex((result) => result.noteId === kept),
      );
    });
    return entry.answer;
  }

  /** Asks the shown query again, as the Space's Pages changed. */
  export function refresh(): void {
    version += 1;
    asking = undefined;
    void ask(query);
  }

  const optionId = (index: number): string => `search-result-${index}`;

  function open(result: SearchResult | undefined, mode: OpenMode): void {
    if (result === undefined || closed) return;
    closed = true;
    onopen(result.noteId, mode);
  }

  // Enter opens what the typed query finds, never a row left from an earlier one, waiting for its answer if needed;
  // closing the panel, typing on, or the Pages changing meanwhile drops it.
  async function openChosen(mode: OpenMode): Promise<void> {
    if (!stale) {
      open(results[selected], mode);
      return;
    }
    clearTimeout(typingTimer);
    const current = query;
    const asked = version;
    const found = await ask(current);
    if (query === current && version === asked) open(found[0], mode);
  }

  function cancel(): void {
    if (closed) return;
    closed = true;
    onclose();
    // Wait for the backdrop to unmount and hover state to settle before returning focus to hover-revealed buttons.
    void tick().then(() => {
      requestAnimationFrame(() => returnFocus(previous));
    });
  }

  // On the window, so the panel keeps every key while open wherever focus is, and shortcuts behind it stay still.
  function handleKeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const inside = event.target instanceof Node && panel?.contains(event.target) === true;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    } else if (event.key === "Tab") {
      // The query field is the panel's only stop.
      event.preventDefault();
      input?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      if (results.length > 0) selected = (selected + step + results.length) % results.length;
    } else if (event.key === "Enter") {
      event.preventDefault();
      void openChosen(event.metaKey || event.ctrlKey ? "new-tab" : "current");
    } else if (!inside) {
      input?.focus();
    } else {
      return;
    }
    event.stopPropagation();
  }
</script>

{#snippet marked(text: HighlightedText)}
  {#each text as part, index (index)}
    {#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}
  {/each}
{/snippet}

<svelte:window onkeydowncapture={handleKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="backdrop"
  onpointerdown={(event) => (backdropDown = event.target === event.currentTarget)}
  onclick={(event) => {
    if (backdropDown && event.target === event.currentTarget) cancel();
    backdropDown = false;
  }}
>
  <!-- A press anywhere in the panel but the query field leaves the focus in that field, ready for typing. -->
  <div
    bind:this={panel}
    class="panel"
    role="dialog"
    aria-modal="true"
    aria-label="Search pages"
    tabindex="-1"
    onmousedown={(event) => {
      if (event.target !== input) event.preventDefault();
    }}
  >
    <div class="query">
      <Icon name="search" />
      <input
        bind:this={input}
        bind:value={query}
        type="text"
        role="combobox"
        aria-label="Search pages"
        aria-expanded={listed}
        aria-controls={listed ? "search-results" : undefined}
        aria-activedescendant={listed ? optionId(selected) : undefined}
        aria-autocomplete="list"
        {placeholder}
        autocomplete="off"
        spellcheck="false"
      />
    </div>

    <div class="body">
      {#if answered !== undefined && results.length === 0}
        <p class="empty" role="status">{recent ? emptySpaceText : "No matching pages"}</p>
      {:else}
        <h2 id="search-heading">{heading}</h2>
        <ul id="search-results" role="listbox" aria-labelledby="search-heading" aria-busy={stale}>
          {#each results as result, index (result.noteId)}
            <li
              id={optionId(index)}
              role="option"
              aria-selected={index === selected}
              class:selected={index === selected}
              onpointermove={() => (selected = index)}
              onclick={(event) => {
                if (!stale) open(result, openModeForEvent(event));
              }}
              onauxclick={(event) => {
                if (event.button === 1 && !stale) open(result, "new-tab");
              }}
            >
              <span class="icon"><Icon name="note" icon={result.icon} /></span>
              <span class="text">
                <span class="line">
                  <span class="title">{@render marked(result.title)}</span>
                  {#if result.folderPath.length > 0}
                    <span class="path">{result.folderPath.join(" › ")}</span>
                  {/if}
                </span>
                {#if result.snippet.length > 0}
                  <span class="snippet">{@render marked(result.snippet)}</span>
                {/if}
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    </div>

    <footer aria-hidden="true">
      <span><kbd>↑</kbd><kbd>↓</kbd> to move</span>
      <span><kbd>↵</kbd> to open</span>
      <span><kbd>{mac ? "⌘" : "Ctrl"}</kbd><kbd>↵</kbd> in a new tab</span>
      <span><kbd>esc</kbd> to close</span>
    </footer>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: min(14vh, 120px);
    background: var(--modal-backdrop);
    backdrop-filter: blur(6px);
  }

  .panel {
    display: flex;
    flex-direction: column;
    width: min(520px, 100% - 48px);
    max-height: min(520px, 100dvh - 96px);
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 10px;
  }

  .panel:focus {
    outline: none;
  }

  .query {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    margin: 10px 10px 4px;
    padding: 0 10px;
    color: var(--tx-4);
    background: var(--bg-3);
    border-radius: 6px;
  }

  .query :global(svg) {
    flex: none;
    width: 15px;
    height: 15px;
  }

  .query input {
    flex: 1;
    min-width: 0;
    height: 34px;
    padding: 0;
    font: inherit;
    font-size: 13.5px;
    color: var(--tx);
    background: none;
    border: none;
    outline: none;
  }

  .query input::placeholder {
    color: var(--tx-4);
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 10px 8px;
  }

  h2 {
    margin: 4px 6px 5px;
    font-size: 11px;
    font-weight: 600;
    color: var(--tx-4);
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    padding: 6px 8px;
    color: var(--tx-2);
    border-radius: 6px;
    cursor: pointer;
    user-select: none;
  }

  li.selected {
    color: var(--tx);
    background: var(--bg-3);
  }

  .icon {
    display: grid;
    flex: none;
    place-items: center;
    height: 18px;
    color: var(--tx-3);
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .line {
    display: flex;
    gap: 8px;
    align-items: baseline;
    min-width: 0;
  }

  .title {
    overflow: hidden;
    font-size: 13px;
    font-weight: 500;
    line-height: 18px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .path {
    flex: none;
    max-width: 45%;
    margin-left: auto;
    overflow: hidden;
    font-size: 11.5px;
    color: var(--tx-4);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .snippet {
    display: -webkit-box;
    overflow: hidden;
    font-size: 12px;
    line-height: 1.4;
    color: var(--tx-3);
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  mark {
    padding: 0 1px;
    color: inherit;
    background: var(--accent-tint);
    border-radius: 3px;
  }

  .title mark {
    color: var(--accent-text);
    background: none;
  }

  .empty {
    margin: 0;
    padding: 28px 12px;
    font-size: 13px;
    color: var(--tx-3);
    text-align: center;
  }

  footer {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 6px 12px;
    padding: 4px 12px 10px;
    font-size: 11px;
    color: var(--tx-4);
  }

  kbd {
    display: inline-grid;
    place-items: center;
    min-width: 17px;
    height: 17px;
    margin-right: 3px;
    padding: 0 4px;
    font-family: inherit;
    font-size: 10.5px;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 4px;
  }
</style>
