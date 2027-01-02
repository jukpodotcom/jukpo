<!--
  Mobile sheet for linking another Note of the Space inline at the cursor: a search field over the Notes that match it,
  ranked as the "[[" menu ranks them. Picking one inserts its `noteMention` and closes the sheet.
-->
<script lang="ts">
  import type { Editor } from "@tiptap/core";
  import type { NoteSummary } from "../../bridge";
  import { matchMentions, mentionItemLinkArgs, type MentionItem, type PageAnchors } from "../editor/mentions";
  import BottomSheet from "./BottomSheet.svelte";
  import Icon from "./Icon.svelte";

  let {
    editor,
    notes,
    self,
    selfAnchors,
    onclose,
  }: {
    editor: Editor;
    notes: readonly NoteSummary[];
    /** The Note being edited, which the sheet leaves out. */
    self: string;
    /** Current Page's headings and block IDs, for `#...` and `#^...` queries. */
    selfAnchors?: () => PageAnchors;
    /** Closes the sheet and focuses `editor` again, within the tap, so the soft keyboard stays up. */
    onclose: () => void;
  } = $props();

  let query = $state("");
  const matches = $derived(matchMentions(query, { notes, self, selfAnchors }));

  function focus(node: HTMLInputElement): void {
    node.focus();
  }

  function link(item: MentionItem): void {
    onclose();
    const { noteId, options } = mentionItemLinkArgs(item);
    editor.chain().focus().insertNoteLink(noteId, options).run();
  }
</script>

<BottomSheet label="Link page" {onclose}>
  <input
    type="search"
    aria-label="Search pages"
    placeholder="Search pages"
    spellcheck="false"
    autocomplete="off"
    enterkeyhint="go"
    bind:value={query}
    use:focus
    onkeydown={(event) => {
      const first = matches.at(0);
      if (event.isComposing || event.key !== "Enter" || first === undefined) return;
      event.preventDefault();
      link(first);
    }}
  />
  <ul class="rows" aria-label="Pages">
    {#each matches as match, index (`${match.kind}:${match.noteId ?? ""}:${match.label}:${index}`)}
      <li>
        <button type="button" onclick={() => link(match)}>
          <Icon name="note" icon={match.icon} />
          <span class="label">{match.label}</span>
        </button>
      </li>
    {:else}
      <li class="none">{query.trim() === "" ? "No other pages in this space" : "No matching pages"}</li>
    {/each}
  </ul>
</BottomSheet>

<style>
  input {
    flex: none;
    min-height: 44px;
    padding: 0 14px;
    font-size: 1.6rem;
    color: var(--tx);
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
    outline: none;
  }

  input:focus {
    border-color: var(--accent);
  }

  .rows {
    display: flex;
    flex-direction: column;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    list-style: none;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
  }

  li + li {
    border-top: 1px solid var(--bg-3);
  }

  button {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 52px;
    padding: 0 16px;
    font-size: 1.6rem;
    font-weight: 500;
    color: var(--tx);
    text-align: left;
    background: transparent;
    -webkit-tap-highlight-color: transparent;
  }

  button:active {
    background: var(--bg-3);
  }

  button :global(svg) {
    flex: none;
    width: 18px;
    height: 18px;
    color: var(--tx-3);
  }

  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .none {
    display: flex;
    align-items: center;
    min-height: 52px;
    padding: 0 16px;
    font-size: 1.5rem;
    color: var(--tx-4);
  }
</style>
