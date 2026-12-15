<!-- Task rollup for one Space or Folder subtree, with optimistic check/uncheck saved through OpenNotes. -->
<script lang="ts">
  import { onDestroy } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import type { Bridge, FolderSummary, NoteSummary, SpaceTask } from "../../bridge";
  import type { OpenNotes } from "../open-notes";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import { noteDisplayTitle, subtreeNotes } from "../tree";
  import Icon from "./Icon.svelte";

  let {
    accountId,
    spaceId,
    folderId,
    folders,
    notes,
    openNotes,
    bridge,
    canEdit,
    tasksVersion,
    layout,
    onopen,
    onerror,
  }: {
    accountId: string;
    spaceId: string;
    folderId: string | null;
    folders: readonly FolderSummary[];
    notes: readonly NoteSummary[];
    openNotes: OpenNotes;
    bridge: Pick<Bridge, "workspace">;
    canEdit: boolean;
    tasksVersion: number;
    layout: "desktop" | "mobile";
    onopen: (noteId: string, mode: OpenMode) => void;
    onerror: (error: unknown) => void;
  } = $props();

  const sectionId = $props.id();
  const headingId = `${sectionId}-heading`;
  const listId = `${sectionId}-list`;
  const openTaskLimit = $derived(layout === "mobile" ? 3 : 8);
  const scopeKey = $derived(`${spaceId}:${folderId ?? ""}`);

  let taskResult = $state.raw<{ spaceId: string; tasks: readonly SpaceTask[] } | undefined>();
  let collapsed = $state(false);
  let showCompleted = $state(false);
  let showAllOpen = $state(false);
  const togglingKeys = new SvelteSet<string>();
  let tasksLoadSeq = 0;
  let destroyed = false;

  onDestroy(() => {
    destroyed = true;
    tasksLoadSeq++;
  });

  $effect(() => {
    void scopeKey;
    collapsed = false;
    showCompleted = false;
    showAllOpen = false;
  });

  $effect(() => {
    const targetSpaceId = spaceId;
    void tasksVersion;
    const seq = ++tasksLoadSeq;
    void openNotes
      .flushAll()
      .catch(() => undefined)
      .then(() => bridge.workspace.listTasks(targetSpaceId))
      .then((loaded) => {
        if (seq === tasksLoadSeq && targetSpaceId === spaceId) {
          taskResult = { spaceId: targetSpaceId, tasks: loaded };
        }
      })
      .catch((error: unknown) => {
        if (seq === tasksLoadSeq && targetSpaceId === spaceId) onerror(error);
      });
    return () => {
      tasksLoadSeq++;
    };
  });

  const noteById = $derived(new Map(notes.map((note) => [note.id, note])));
  const scopedNoteIds = $derived(new Set(subtreeNotes(notes, folders, folderId).map((note) => note.id)));
  const spaceTasks = $derived(taskResult?.spaceId === spaceId ? taskResult.tasks : []);
  const scopedTasks = $derived(spaceTasks.filter((task) => scopedNoteIds.has(task.noteId)));
  const openTasks = $derived(scopedTasks.filter((task) => !task.checked));
  const doneTasks = $derived(scopedTasks.filter((task) => task.checked));
  const shownOpenTasks = $derived(showAllOpen ? openTasks : openTasks.slice(0, openTaskLimit));
  const hiddenOpenCount = $derived(openTasks.length - shownOpenTasks.length);
  const visibleTasks = $derived(showCompleted ? [...shownOpenTasks, ...doneTasks] : shownOpenTasks);

  function taskKey(task: Pick<SpaceTask, "noteId" | "index">): string {
    return `${task.noteId}:${task.index}`;
  }

  function patchTaskChecked(targetSpaceId: string, key: string, checked: boolean): void {
    if (taskResult?.spaceId !== targetSpaceId) return;
    taskResult = {
      spaceId: targetSpaceId,
      tasks: taskResult.tasks.map((item) => (taskKey(item) === key ? { ...item, checked } : item)),
    };
  }

  async function toggleTask(task: SpaceTask): Promise<void> {
    if (!canEdit) return;
    const key = taskKey(task);
    if (togglingKeys.has(key)) return;
    const targetSpaceId = spaceId;
    tasksLoadSeq++;
    const nextChecked = !task.checked;
    togglingKeys.add(key);
    patchTaskChecked(targetSpaceId, key, nextChecked);
    const titleOf = (noteId: string): string | undefined => {
      const target = noteById.get(noteId);
      return target === undefined ? undefined : noteDisplayTitle(target.title);
    };
    let persisted = false;
    try {
      const handle = await openNotes.acquire(accountId, targetSpaceId, task.noteId);
      let changed = false;
      if (handle !== undefined) {
        try {
          changed = handle.doc.setTaskChecked(task.index, nextChecked, { expectedText: task.text, titleOf });
        } finally {
          handle.release();
        }
        if (changed) {
          await openNotes.flushAll();
          persisted = true;
        }
      }
      if (!destroyed && targetSpaceId === spaceId) {
        const refreshSeq = ++tasksLoadSeq;
        const refreshed = await bridge.workspace.listTasks(targetSpaceId);
        if (!destroyed && refreshSeq === tasksLoadSeq && targetSpaceId === spaceId) {
          taskResult = { spaceId: targetSpaceId, tasks: refreshed };
        }
      }
    } catch (error: unknown) {
      if (!destroyed && targetSpaceId === spaceId) {
        if (!persisted) patchTaskChecked(targetSpaceId, key, task.checked);
        onerror(error);
      }
    } finally {
      togglingKeys.delete(key);
    }
  }

  function openFromClick(event: MouseEvent, noteId: string): void {
    if (event.button !== 0 && event.button !== 1) return;
    if (event.button === 1) event.preventDefault();
    const mode = layout === "mobile" ? "current" : openModeForEvent(event);
    onopen(noteId, mode);
  }
</script>

{#if scopedTasks.length > 0}
  <section class="block" class:mobile={layout === "mobile"} aria-labelledby={headingId}>
    <div class="section-head">
      <h2 class="section-heading">
        <button
          type="button"
          class="section-title"
          aria-expanded={!collapsed}
          aria-controls={listId}
          onclick={() => (collapsed = !collapsed)}
        >
          <span class="collapse-chevron" class:open={!collapsed} aria-hidden="true"><Icon name="chevron" /></span>
          <span id={headingId} class="section-label">Tasks</span>
          <span class="section-count">{openTasks.length} open</span>
        </button>
      </h2>
      {#if !collapsed && doneTasks.length > 0}
        <button type="button" class="section-toggle" onclick={() => (showCompleted = !showCompleted)}>
          {showCompleted ? "Hide completed" : `Show ${doneTasks.length} completed`}
        </button>
      {/if}
    </div>
    {#if !collapsed}
      <div id={listId} class="task-body">
        {#if visibleTasks.length === 0}
          <p class="tasks-done">All tasks completed.</p>
        {:else}
          <ul class="task-list">
            {#each visibleTasks as task (`${task.noteId}:${task.index}`)}
              {@const source = noteById.get(task.noteId)}
              {@const key = taskKey(task)}
              {@const label = task.text || "Untitled task"}
              <li class="task-row" class:checked={task.checked}>
                <label class="task-check-wrap">
                  <input
                    type="checkbox"
                    class="task-check"
                    checked={task.checked}
                    disabled={!canEdit || togglingKeys.has(key)}
                    aria-label={label}
                    onchange={() => void toggleTask(task)}
                  />
                </label>
                <button
                  type="button"
                  class="task-link"
                  onclick={(event) => openFromClick(event, task.noteId)}
                  onauxclick={(event) => {
                    if (layout === "desktop") openFromClick(event, task.noteId);
                  }}
                >
                  <span class="task-text">{label}</span>
                  {#if source !== undefined}
                    <span class="task-source">{noteDisplayTitle(source.title)}</span>
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
          {#if hiddenOpenCount > 0 || (showAllOpen && openTasks.length > openTaskLimit)}
            <button type="button" class="list-more" onclick={() => (showAllOpen = !showAllOpen)}>
              {showAllOpen ? "Show fewer open tasks" : `Show all ${openTasks.length} open tasks`}
            </button>
          {/if}
        {/if}
      </div>
    {/if}
  </section>
{/if}

<style>
  .block {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .section-heading {
    margin: 0;
  }

  .section-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 4px 2px 0;
    color: var(--tx-4);
    background: transparent;
    border-radius: 5px;
  }

  .section-title:hover {
    color: var(--tx-3);
  }

  .collapse-chevron {
    display: grid;
    flex: none;
    place-items: center;
    transition: transform 120ms ease;
  }

  .collapse-chevron.open {
    transform: rotate(90deg);
  }

  .collapse-chevron :global(svg) {
    width: 12px;
    height: 12px;
  }

  .section-label {
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: inherit;
  }

  .section-count {
    font-size: 11.5px;
    font-weight: 400;
    color: var(--tx-4);
  }

  .section-toggle {
    padding: 2px 7px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 5px;
  }

  .section-toggle:hover {
    color: var(--tx);
    background: var(--bg-2);
  }

  .task-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .tasks-done {
    margin: 0;
    padding: 7px 10px;
    font-size: 12.5px;
    color: var(--tx-4);
    background: var(--bg-2);
    border-radius: 7px;
  }

  .task-list {
    display: flex;
    flex-direction: column;
    gap: 1px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .task-row {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 5px 8px;
    border-radius: 7px;
  }

  .task-row:hover {
    background: var(--bg-2);
  }

  .task-check-wrap {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
  }

  .task-check {
    flex: none;
    width: 14px;
    height: 14px;
    margin: 0;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .task-check:disabled {
    cursor: default;
  }

  .task-link {
    display: flex;
    flex: 1;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
    padding: 0;
    font-size: 13px;
    color: var(--tx);
    text-align: left;
    background: none;
  }

  .task-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .task-row.checked .task-text {
    color: var(--tx-4);
    text-decoration: line-through;
  }

  .task-source {
    flex: none;
    max-width: 40%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
    color: var(--tx-4);
  }

  .task-row:hover .task-source {
    color: var(--tx-3);
  }

  .list-more {
    align-self: flex-start;
    padding: 4px 8px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 6px;
  }

  .list-more:hover {
    color: var(--tx);
    background: var(--bg-2);
  }

  .block.mobile {
    gap: 8px;
  }

  .block.mobile .section-head {
    padding: 0 4px;
  }

  .block.mobile .section-title {
    min-height: 44px;
    margin: -10px 0 -10px -4px;
    padding: 0 6px 0 4px;
    -webkit-tap-highlight-color: transparent;
  }

  .block.mobile .section-title:hover {
    color: var(--tx-4);
  }

  .block.mobile .section-label {
    font-size: 13px;
  }

  .block.mobile .section-count {
    font-size: 12.5px;
  }

  .block.mobile .section-toggle {
    min-height: 44px;
    margin: -10px -8px -10px 0;
    padding: 0 10px;
    font-size: 13px;
    color: var(--accent-text);
    border-radius: 8px;
    -webkit-tap-highlight-color: transparent;
  }

  .block.mobile .section-toggle:hover {
    color: var(--accent-text);
    background: transparent;
  }

  .block.mobile .section-toggle:active {
    background: var(--bg-2);
  }

  .block.mobile .tasks-done {
    padding: 12px 14px;
    font-size: 14px;
    border-radius: 12px;
  }

  .block.mobile .task-list {
    gap: 0;
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 12px;
  }

  .block.mobile .task-row {
    gap: 4px;
    min-height: 52px;
    padding: 0 12px 0 4px;
    border-radius: 0;
  }

  .block.mobile .task-row:hover {
    background: transparent;
  }

  .block.mobile .task-row + .task-row {
    border-top: 1px solid var(--bg-3);
  }

  .block.mobile .task-check-wrap {
    width: 44px;
    min-height: 44px;
  }

  .block.mobile .task-check {
    width: 18px;
    height: 18px;
  }

  .block.mobile .task-link {
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    min-height: 44px;
    justify-content: center;
    padding: 8px 0;
    font-size: 15px;
    -webkit-tap-highlight-color: transparent;
  }

  .block.mobile .task-link:active {
    opacity: 0.7;
  }

  .block.mobile .task-text {
    max-width: 100%;
    line-height: 1.3;
  }

  .block.mobile .task-source {
    max-width: 100%;
    font-size: 12.5px;
  }

  .block.mobile .list-more {
    min-height: 44px;
    padding: 0 10px;
    font-size: 13.5px;
    color: var(--accent-text);
    -webkit-tap-highlight-color: transparent;
  }

  .block.mobile .list-more:hover {
    color: var(--accent-text);
    background: transparent;
  }

  .block.mobile .list-more:active {
    background: var(--bg-2);
  }
</style>
