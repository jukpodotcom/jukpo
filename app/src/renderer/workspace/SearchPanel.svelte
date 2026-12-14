<!--
  Search over one Space's Pages as a Desktop modal dialog or Mobile full-screen touch pane, showing recent Pages on a
  blank query and ranked matches with marked words otherwise. Only the answer to the latest query shows, however the
  answers arrive.
-->
<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import type { HighlightedText, SearchResult } from "../../bridge";
  import { returnFocus } from "../focus-return";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import Icon from "./Icon.svelte";

  let {
    search,
    layout = "desktop",
    placeholder = "Search pages…",
    emptySpaceText = "No pages in this space yet",
    onopen,
    onclose,
  }: {
    search: (query: string) => Promise<readonly SearchResult[]>;
    layout?: "desktop" | "mobile";
    placeholder?: string;
    emptySpaceText?: string;
    /** Called once at most when the user chooses a Page. */
    onopen: (noteId: string, mode: OpenMode) => void;
    /** Called on Escape, Cancel, or a click outside, after focus returns to where it was before the panel opened. */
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
  let keyboardNav = $state(false);
  let panel = $state<HTMLDivElement | undefined>(undefined);
  let input = $state<HTMLInputElement | undefined>(undefined);
  /** The latest search asked for; only its answer shows. */
  let asking: { query: string; version: number; answer: Promise<readonly SearchResult[]> } | undefined;
  let typingTimer: ReturnType<typeof setTimeout> | undefined;
  /** Set once the panel opened a Page or was cancelled; nothing opens after that. */
  let closed = false;
  /** Moves on each time the Space's Pages change, so an answer asked for before then no longer counts. */
  let version = $state(0);
  let answeredVersion = $state(-1);
  /** Whether the pointer went down on the backdrop itself, so only a click that also started there closes. */
  let backdropDown = false;

  const recent = $derived((answered ?? query).trim() === "");
  const heading = $derived(recent ? "Recent pages" : "Pages");
  const listed = $derived(results.length > 0);
  const showSelection = $derived(layout === "desktop" || keyboardNav);
  // Rows from an earlier query or pre-refresh answer stay shown until the new answer arrives, but must not open.
  const stale = $derived(query !== answered || answeredVersion !== version);

  $effect(() => {
    const current = query;
    keyboardNav = false;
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
    if (showSelection) {
      document.getElementById(optionId(selected))?.scrollIntoView({ block: "nearest" });
    }
  });

  /** Answers `current`, joining a search for it that is still running; a selected Page stays selected if listed. */
  function ask(current: string): Promise<readonly SearchResult[]> {
    const requestVersion = version;
    if (asking?.query === current && asking.version === requestVersion) return asking.answer;
    const entry: { query: string; version: number; answer: Promise<readonly SearchResult[]> } = {
      query: current,
      version: requestVersion,
      answer: Promise.resolve([]),
    };
    entry.answer = search(current)
      .catch((): readonly SearchResult[] => [])
      .then((found) => {
        if (asking === entry) {
          asking = undefined;
          const kept = answered === current ? results[selected]?.noteId : undefined;
          results = found;
          answered = current;
          answeredVersion = requestVersion;
          selected = Math.max(
            0,
            found.findIndex((result) => result.noteId === kept),
          );
        }
        return found;
      });
    asking = entry;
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

  // Opens what the current query finds, never a row left from an earlier query, waiting for any in-flight search or
  // refresh to settle; closing the panel or typing a new query drops it.
  async function openChosen(mode: OpenMode, noteId?: string): Promise<void> {
    if (!stale) {
      const target = noteId !== undefined ? results.find((result) => result.noteId === noteId) : results[selected];
      open(target, mode);
      return;
    }
    if (noteId !== undefined && query !== answered) return;
    clearTimeout(typingTimer);
    const current = query;
    while (!closed && query === current) {
      const asked = version;
      await ask(current);
      if (closed || query !== current) return;
      if (version === asked) {
        const target = noteId !== undefined ? results.find((result) => result.noteId === noteId) : results[selected];
        open(target, mode);
        return;
      }
    }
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
      event.preventDefault();
      if (layout === "desktop") {
        // The query field is the desktop panel's only stop.
        input?.focus();
      } else if (panel !== undefined) {
        const stops = [...panel.querySelectorAll<HTMLElement>("input, button")];
        if (stops.length > 0) {
          const current = document.activeElement instanceof HTMLElement ? stops.indexOf(document.activeElement) : -1;
          const step = event.shiftKey ? -1 : 1;
          const from = current === -1 && event.shiftKey ? 0 : current;
          stops[(from + step + stops.length) % stops.length]?.focus();
        }
      }
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      if (results.length > 0) {
        if (!showSelection) {
          keyboardNav = true;
          selected = step > 0 ? 0 : results.length - 1;
        } else {
          selected = (selected + step + results.length) % results.length;
        }
      }
    } else if (event.key === "Enter" && !(inside && event.target instanceof HTMLButtonElement)) {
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
  class:mobile={layout === "mobile"}
  onpointerdown={(event) => {
    backdropDown = layout === "desktop" && event.target === event.currentTarget;
  }}
  onclick={(event) => {
    if (layout === "desktop" && backdropDown && event.target === event.currentTarget) cancel();
    backdropDown = false;
  }}
>
  <!-- On Desktop, a press anywhere in the panel but the query field leaves focus in that field, ready for typing. -->
  <div
    bind:this={panel}
    class="panel"
    class:mobile={layout === "mobile"}
    role="dialog"
    aria-modal="true"
    aria-label="Search pages"
    tabindex="-1"
    onmousedown={(event) => {
      if (layout === "desktop" && event.target !== input) event.preventDefault();
    }}
  >
    <div class="header">
      <div class="query">
        <Icon name="search" />
        <input
          bind:this={input}
          bind:value={query}
          type="text"
          enterkeyhint="go"
          role="combobox"
          aria-label="Search pages"
          aria-expanded={listed}
          aria-controls={listed ? "search-results" : undefined}
          aria-activedescendant={listed && showSelection ? optionId(selected) : undefined}
          aria-autocomplete="list"
          {placeholder}
          autocomplete="off"
          spellcheck="false"
        />
        {#if layout === "mobile" && query !== ""}
          <button
            type="button"
            class="clear"
            aria-label="Clear search"
            onclick={() => {
              query = "";
              input?.focus();
            }}
          >
            <Icon name="close" />
          </button>
        {/if}
      </div>
      {#if layout === "mobile"}
        <button type="button" class="cancel" onclick={cancel}>Cancel</button>
      {/if}
    </div>

    <div class="body">
      {#if answered !== undefined && results.length === 0}
        <p class="empty" role="status">{recent ? emptySpaceText : "No matching pages"}</p>
      {:else if results.length > 0}
        <h2 id="search-heading">{heading}</h2>
        <ul id="search-results" role="listbox" aria-labelledby="search-heading" aria-busy={stale}>
          {#each results as result, index (result.noteId)}
            <li
              id={optionId(index)}
              role="option"
              aria-selected={showSelection && index === selected}
              class:selected={showSelection && index === selected}
              onpointermove={() => {
                if (layout === "desktop") selected = index;
              }}
              onclick={(event) => {
                void openChosen(layout === "desktop" ? openModeForEvent(event) : "current", result.noteId);
              }}
              onauxclick={(event) => {
                if (layout === "desktop" && event.button === 1) void openChosen("new-tab", result.noteId);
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

    {#if layout === "desktop"}
      <footer aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> to move</span>
        <span><kbd>↵</kbd> to open</span>
        <span><kbd>{mac ? "⌘" : "Ctrl"}</kbd><kbd>↵</kbd> in a new tab</span>
        <span><kbd>esc</kbd> to close</span>
      </footer>
    {/if}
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

  .backdrop.mobile {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    height: calc(100dvh - var(--keyboard-inset, 0px));
    padding: 0;
    background: var(--bg);
    backdrop-filter: none;
  }

  .panel.mobile {
    flex: 1;
    width: 100%;
    min-height: 0;
    max-height: none;
    background: var(--bg);
    border-radius: 0;
  }

  .panel.mobile .header {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    min-height: calc(56px + env(safe-area-inset-top));
    padding: calc(env(safe-area-inset-top) + 6px) max(12px, env(safe-area-inset-right)) 8px
      max(12px, env(safe-area-inset-left));
    border-bottom: 1px solid var(--bg-4);
  }

  .panel.mobile .query {
    flex: 1;
    min-width: 0;
    min-height: 44px;
    margin: 0;
    padding: 0 12px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 10px;
  }

  .panel.mobile .query :global(svg) {
    width: 16px;
    height: 16px;
  }

  .panel.mobile .query input {
    height: 42px;
    font-size: 16px;
  }

  .clear {
    display: grid;
    flex: none;
    place-items: center;
    min-width: 44px;
    height: 44px;
    margin-right: -10px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    -webkit-tap-highlight-color: transparent;
  }

  .clear:active {
    color: var(--tx);
  }

  .cancel {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0 8px;
    font-size: 16px;
    font-weight: 500;
    color: var(--accent-text);
    background: transparent;
    -webkit-tap-highlight-color: transparent;
  }

  .cancel:active {
    background: var(--bg-2);
    border-radius: 8px;
  }

  .panel.mobile .body {
    padding: 12px max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
  }

  .panel.mobile h2 {
    margin: 0 4px 8px;
    font-size: 12px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .panel.mobile ul {
    overflow: hidden;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 14px;
  }

  .panel.mobile li {
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 10px 14px;
    border-radius: 0;
    -webkit-tap-highlight-color: transparent;
  }

  .panel.mobile li + li {
    border-top: 1px solid var(--bg-4);
  }

  .panel.mobile li:active {
    background: var(--bg-3);
  }

  .panel.mobile .icon {
    width: 32px;
    height: 32px;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 8px;
  }

  .panel.mobile .icon :global(svg) {
    width: 18px;
    height: 18px;
  }

  .panel.mobile .title {
    font-size: 15px;
    line-height: 20px;
    color: var(--tx);
  }

  .panel.mobile .path {
    font-size: 12.5px;
  }

  .panel.mobile .snippet {
    font-size: 13.5px;
    line-height: 1.4;
  }

  .panel.mobile .empty {
    padding: 40px 16px;
    font-size: 15px;
  }
</style>
