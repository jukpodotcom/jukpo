<!--
  Desktop search over one Space's Pages: recent Pages on a blank query, ranked matches with marked words otherwise,
  all usable from the keyboard. Only the answer to the latest query shows, however the answers arrive.
-->
<script lang="ts">
  import type { HighlightedText, SearchResult } from "../../bridge";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import { noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";

  let {
    search,
    onopen,
    onclose,
  }: {
    search: (query: string) => Promise<readonly SearchResult[]>;
    onopen: (noteId: string, mode: OpenMode) => void;
    onclose: () => void;
  } = $props();

  const typingPauseMs = 80;
  const mac = document.documentElement.dataset.platform === "mac";

  let query = $state("");
  let results = $state.raw<readonly SearchResult[]>([]);
  /** The query `results` answer, undefined until the first answer arrives. */
  let answered = $state<string | undefined>(undefined);
  let selected = $state(0);
  let input = $state<HTMLInputElement | undefined>(undefined);
  let asked = 0;

  const recent = $derived((answered ?? query).trim() === "");
  const heading = $derived(recent ? "Recent pages" : "Pages");

  $effect(() => {
    const current = query;
    const ask = ++asked;
    const timer = setTimeout(
      () => {
        search(current).then(
          (found) => {
            if (ask !== asked) return;
            results = found;
            answered = current;
            selected = 0;
          },
          () => {
            if (ask !== asked) return;
            results = [];
            answered = current;
          },
        );
      },
      current.trim() === "" ? 0 : typingPauseMs,
    );
    return () => clearTimeout(timer);
  });

  $effect(() => {
    const previous = document.activeElement;
    input?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  });

  $effect(() => {
    document.getElementById(optionId(selected))?.scrollIntoView({ block: "nearest" });
  });

  const optionId = (index: number): string => `search-result-${index}`;

  function plain(text: HighlightedText): string {
    return text.map((part) => part.text).join("");
  }

  function open(result: SearchResult | undefined, mode: OpenMode): void {
    if (result !== undefined) onopen(result.noteId, mode);
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      selected = (selected + step + results.length) % results.length;
    } else if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      open(results[selected], event.metaKey || event.ctrlKey ? "new-tab" : "current");
    }
  }
</script>

{#snippet marked(text: HighlightedText)}
  {#each text as part, index (index)}
    {#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}
  {/each}
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onclose}>
  <div
    class="panel"
    role="dialog"
    aria-modal="true"
    aria-label="Search pages"
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
    onkeydown={handleKeydown}
  >
    <div class="query">
      <Icon name="search" />
      <input
        bind:this={input}
        bind:value={query}
        type="text"
        role="combobox"
        aria-label="Search pages"
        aria-expanded="true"
        aria-controls="search-results"
        aria-activedescendant={results.length > 0 ? optionId(selected) : undefined}
        aria-autocomplete="list"
        placeholder="Search pages…"
        autocomplete="off"
        spellcheck="false"
      />
    </div>

    <div class="body">
      {#if answered !== undefined && results.length === 0}
        <p class="empty" role="status">{recent ? "No pages in this space yet" : "No matching pages"}</p>
      {:else}
        <h2 id="search-heading">{heading}</h2>
        <ul id="search-results" role="listbox" aria-labelledby="search-heading">
          {#each results as result, index (result.noteId)}
            {@const title =
              plain(result.title).trim() === "" ? [{ text: noteDisplayTitle(""), match: false }] : result.title}
            <li
              id={optionId(index)}
              role="option"
              aria-selected={index === selected}
              class:selected={index === selected}
              onpointermove={() => (selected = index)}
              onclick={(event) => open(result, openModeForEvent(event))}
              onauxclick={(event) => {
                if (event.button === 1) open(result, "new-tab");
              }}
            >
              <span class="icon"><Icon name="note" icon={result.icon} /></span>
              <span class="text">
                <span class="line">
                  <span class="title">{@render marked(title)}</span>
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
    background: rgb(16 14 12 / 0.45);
  }

  .panel {
    display: flex;
    flex-direction: column;
    width: min(620px, 100% - 48px);
    max-height: min(560px, 100dvh - 96px);
    overflow: hidden;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 14px;
    box-shadow: var(--dialog-shadow);
  }

  .panel:focus {
    outline: none;
  }

  .query {
    display: flex;
    flex: none;
    align-items: center;
    gap: 10px;
    padding: 0 16px;
    color: var(--tx-4);
    border-bottom: 1px solid var(--bg-4);
  }

  .query :global(svg) {
    flex: none;
    width: 17px;
    height: 17px;
  }

  .query input {
    flex: 1;
    min-width: 0;
    height: 52px;
    padding: 0;
    font: inherit;
    font-size: 16px;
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
    padding: 8px;
  }

  h2 {
    margin: 4px 8px 6px;
    font-size: 11.5px;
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
    gap: 10px;
    align-items: flex-start;
    padding: 8px 10px;
    color: var(--tx-2);
    border-radius: 8px;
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
    height: 20px;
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
    gap: 10px;
    align-items: baseline;
    min-width: 0;
  }

  .title {
    overflow: hidden;
    font-size: 14px;
    font-weight: 500;
    line-height: 20px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .path {
    flex: none;
    max-width: 45%;
    margin-left: auto;
    overflow: hidden;
    font-size: 12px;
    color: var(--tx-4);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .snippet {
    display: -webkit-box;
    overflow: hidden;
    font-size: 12.5px;
    line-height: 1.45;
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
    gap: 6px 16px;
    padding: 8px 16px;
    font-size: 11.5px;
    color: var(--tx-4);
    border-top: 1px solid var(--bg-4);
  }

  kbd {
    display: inline-grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    margin-right: 3px;
    padding: 0 4px;
    font-family: inherit;
    font-size: 11px;
    color: var(--tx-3);
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 4px;
  }
</style>
