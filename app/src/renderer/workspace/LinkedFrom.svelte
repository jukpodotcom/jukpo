<!--
  Backlinks under a Note's body: the other Notes that link to it, each with its icon, title, and folder path. It asks
  the Bridge again whenever the Space's Notes change, and shows nothing while no Note links here.
-->
<script lang="ts">
  import type { FolderSummary, NoteSummary, WorkspaceBridge } from "../../bridge";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import { ancestorsOf, noteDisplayTitle } from "../tree";
  import Icon from "./Icon.svelte";

  let {
    workspace,
    spaceId,
    noteId,
    notes,
    folders,
    onopen,
  }: {
    workspace: Pick<WorkspaceBridge, "linkedFrom">;
    spaceId: string;
    noteId: string;
    /** The Space's Notes; any change to them, such as a save that adds a link, asks the Bridge again. */
    notes: readonly NoteSummary[];
    folders: readonly FolderSummary[];
    onopen: (noteId: string, mode: OpenMode) => void;
  } = $props();

  let linking = $state.raw<readonly NoteSummary[]>([]);
  // Only the latest answer shows, in whatever order the answers arrive.
  let asked = 0;

  $effect(() => {
    void notes;
    const ask = ++asked;
    workspace.linkedFrom(spaceId, noteId).then(
      (found) => {
        if (ask === asked) linking = found;
      },
      () => {
        if (ask === asked) linking = [];
      },
    );
  });

  function pathOf(parentId: string | null): string {
    const names = new Map(folders.map((folder) => [folder.id, folder.name]));
    return ancestorsOf(folders, parentId)
      .flatMap((id) => names.get(id) ?? [])
      .join(" › ");
  }
</script>

{#if linking.length > 0}
  <section class="linked-from" aria-label="Linked from">
    <h2>Linked from</h2>
    <ul>
      {#each linking as found (found.id)}
        <!-- The Bridge says which Notes link here; their titles and places come from the newer live list. -->
        {@const note = notes.find((candidate) => candidate.id === found.id) ?? found}
        {@const path = pathOf(note.parentId)}
        <li>
          <button
            type="button"
            onclick={(event) => onopen(note.id, openModeForEvent(event))}
            onauxclick={(event) => {
              if (event.button === 1) onopen(note.id, openModeForEvent(event));
            }}
          >
            <Icon name="note" icon={note.icon} />
            <span class="title">{noteDisplayTitle(note.title)}</span>
            {#if path !== ""}<span class="path">{path}</span>{/if}
          </button>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .linked-from {
    margin-top: 40px;
    padding-top: 12px;
    border-top: 1px solid var(--bg-4);
    user-select: none;
  }

  h2 {
    margin: 0 0 6px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0;
    color: var(--tx-4);
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: calc(100% + 16px);
    margin: 0 -8px;
    padding: 5px 8px;
    font-size: 14px;
    color: var(--tx-2);
    text-align: left;
    background: none;
    border-radius: 6px;
  }

  button:hover {
    color: var(--tx);
    background: var(--bg-2);
  }

  button :global(svg) {
    flex: none;
    color: var(--tx-3);
  }

  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .path {
    flex: none;
    max-width: 40%;
    margin-left: auto;
    overflow: hidden;
    font-size: 12px;
    color: var(--tx-4);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (pointer: coarse) {
    .linked-from {
      margin-top: 32px;
    }

    h2 {
      font-size: 13px;
    }

    button {
      gap: 10px;
      min-height: 44px;
      font-size: 15px;
      border-radius: 8px;
    }

    button:hover {
      color: var(--tx-2);
      background: none;
    }

    button:active {
      color: var(--tx);
      background: var(--bg-2);
    }
  }
</style>
