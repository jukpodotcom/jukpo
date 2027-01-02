<!--
  A Page's Version history: its Versions newest first beside how the Page changed since the one selected, with Save
  version and Restore this version for those who may edit it. Desktop shows both side by side in a modal; Mobile shows
  the list full screen and drills into one Version.
-->
<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import type { Bridge, ConnectionState, VersionSummary } from "../../bridge";
  import { scheduleFocusReturn } from "../focus-return";
  import { describeConnection } from "../format";
  import { noteDisplayTitle } from "../tree";
  import { createVersionHistory, type VersionedPage } from "../version-history.svelte";
  import Icon from "./Icon.svelte";
  import VersionDiff from "./VersionDiff.svelte";

  let {
    layout,
    bridge,
    page,
    title,
    canEdit,
    connection = "connected",
    serverName = "the server",
    flush,
    pageTitle,
    onrestored,
    onclose,
  }: {
    layout: "desktop" | "mobile";
    bridge: Pick<Bridge, "versions" | "onWorkspaceEvent">;
    page: VersionedPage;
    /** The Page's current title, so a Version saved under another one shows its own. */
    title: string;
    /** Whether the Account may save and restore Versions: an Owner or Editor in a Space they can write to. */
    canEdit: boolean;
    connection?: ConnectionState;
    serverName?: string;
    /** Saves the Page's unsaved local edits. */
    flush: () => Promise<void>;
    pageTitle: (noteId: string) => string;
    /** Called once a Version is restored, with how to take the restore back; the history should then close. */
    onrestored: (undo: () => Promise<void>) => void;
    onclose: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  const history = createVersionHistory(bridge, page, flush);
  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
    history.close();
  });

  const previous = document.activeElement;
  let dialogEl = $state<HTMLDivElement>();
  let listEl = $state<HTMLElement>();
  let backBtnEl = $state<HTMLButtonElement>();
  // Mobile drills from the list into one Version; Desktop always shows both.
  let drilled = $state(false);
  let lastDrilledId = $state<string>();
  const now = Date.now();

  const selectedSummary = $derived(history.versions?.find((version) => version.id === history.selectedId));
  const canRestore = $derived(
    canEdit && history.busy === undefined && history.selected !== undefined && !history.matchesPage,
  );
  const connectionNotice = $derived.by(() => {
    if (connection === "connected") return undefined;
    if (connection === "offline" || connection === "connecting") {
      return (
        `Not connected to ${serverName} — showing versions saved on this device. ` +
        "Full history will sync when reconnected."
      );
    }
    return `${describeConnection(connection, serverName).statusLabel}. Showing versions saved on this device.`;
  });

  onMount(() => {
    dialogEl?.focus();
  });

  // Desktop hands focus to the list once it loads, so Up and Down step through Versions straight away.
  $effect(() => {
    if (listEl !== undefined && document.activeElement === dialogEl) listEl.focus();
  });

  function close(): void {
    if (history.busy === "restoring") return;
    onclose();
    void tick().then(() => scheduleFocusReturn(previous));
  }

  async function restore(): Promise<void> {
    const undo = await history.restore();
    if (destroyed || undo === undefined) return;
    onrestored(undo);
    void tick().then(() => scheduleFocusReturn(previous));
  }

  function drillInto(versionId: string): void {
    lastDrilledId = versionId;
    history.select(versionId);
    drilled = true;
    void tick().then(() => backBtnEl?.focus());
  }

  function leaveDetail(): void {
    if (history.busy === "restoring") return;
    drilled = false;
    const returnId = lastDrilledId;
    void tick().then(() => {
      const target =
        returnId === undefined
          ? undefined
          : dialogEl?.querySelector<HTMLElement>(`[data-version-id="${CSS.escape(returnId)}"]`);
      (target ?? dialogEl)?.focus();
    });
  }

  function savedAt(timestamp: number): string {
    const saved = new Date(timestamp);
    const today = new Date(now);
    const time = saved.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const days = Math.round((startOfDay(today) - startOfDay(saved)) / 86_400_000);
    if (days === 0) return `today at ${time}`;
    if (days === 1) return `yesterday at ${time}`;
    const sameYear = saved.getFullYear() === today.getFullYear();
    const date = saved.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
    });
    return `${date} at ${time}`;
  }

  const shownTitle = (version: VersionSummary): string | undefined =>
    version.title === title ? undefined : noteDisplayTitle(version.title);

  function handleListKeydown(event: KeyboardEvent): void {
    const versions = history.versions ?? [];
    let target: string | undefined;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      history.step(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Home") target = versions[0]?.id;
    else if (event.key === "End") target = versions.at(-1)?.id;
    else return;
    event.preventDefault();
    if (target !== undefined) history.select(target);
  }

  // The selected option stays in view as Up and Down step past the list's edge.
  $effect(() => {
    const id = history.selectedId;
    if (id === undefined || listEl === undefined) return;
    listEl.querySelector(`#version-${CSS.escape(id)}`)?.scrollIntoView({ block: "nearest" });
  });

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (drilled) leaveDetail();
      else close();
      return;
    }
    if (event.key !== "Tab" || dialogEl === undefined) return;
    const focusables = [
      ...dialogEl.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
    ];
    const first = focusables[0];
    const last = focusables.at(-1);
    if (first === undefined || last === undefined) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (!dialogEl.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && (active === first || active === dialogEl)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#snippet versionText(version: VersionSummary)}
  {@const other = shownTitle(version)}
  <span class="when">{savedAt(version.savedAt)}</span>
  <span class="who">
    {version.author.displayName}
    {#if version.pending}<span class="pending" title="Saved on this device, not yet on the server">Unsynced</span>{/if}
  </span>
  {#if other !== undefined}<span class="was-titled">“{other}”</span>{/if}
{/snippet}

{#snippet saveButton()}
  {#if canEdit}
    <button type="button" class="ghost" disabled={history.busy !== undefined} onclick={() => void history.save()}>
      {history.busy === "saving" ? "Saving…" : "Save version"}
    </button>
  {/if}
{/snippet}

{#snippet emptyHistory()}
  <div class="empty">
    <Icon name="history" />
    <p class="empty-title">No versions yet.</p>
    <p class="empty-sub">A version is saved as you pause editing, and as the page closes.</p>
  </div>
{/snippet}

{#snippet selectedDetail()}
  {#if selectedSummary !== undefined}
    <div class="detail-head">
      <p class="saved-by">
        Saved {savedAt(selectedSummary.savedAt)} by {selectedSummary.author.displayName}
      </p>
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="diff-scroll" role="region" aria-label="Version changes" tabindex="0">
      {#if history.selected !== undefined}
        <VersionDiff diff={history.selected.diff} {pageTitle} {layout} />
      {:else if history.missingSelected}
        <p class="loading" role="status">This version is no longer available.</p>
      {:else}
        <p class="loading" role="status">Loading version…</p>
      {/if}
    </div>
    {#if canEdit}
      <footer>
        <button type="button" class="primary" disabled={!canRestore} onclick={() => void restore()}>
          {history.busy === "restoring" ? "Restoring…" : "Restore this version"}
        </button>
      </footer>
    {/if}
  {:else if history.missingSelected}
    <div class="diff-scroll" role="region" aria-label="Version changes">
      <p class="loading" role="status">This version is no longer available.</p>
    </div>
  {/if}
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="backdrop"
  class:mobile={layout === "mobile"}
  onclick={(event) => {
    if (event.target === event.currentTarget) close();
  }}
>
  <div
    bind:this={dialogEl}
    class="dialog"
    class:mobile={layout === "mobile"}
    role="dialog"
    aria-modal="true"
    aria-label="Version history"
    tabindex="-1"
  >
    {#if layout === "desktop"}
      <header>
        <div class="title-group">
          <h2>Version history</h2>
          <span class="page-tag">{noteDisplayTitle(title)}</span>
        </div>
        <div class="header-actions">
          {@render saveButton()}
          <button
            type="button"
            class="icon-close"
            aria-label="Close version history"
            disabled={history.busy === "restoring"}
            onclick={close}
          >
            <Icon name="close" />
          </button>
        </div>
      </header>
      {#if connectionNotice !== undefined}<p class="connection-notice" role="status">{connectionNotice}</p>{/if}
      {#if history.error !== undefined}<p class="error" role="alert">{history.error}</p>{/if}
      {#if history.versions === undefined}
        <p class="loading" role="status">Loading versions…</p>
      {:else if history.versions.length === 0}
        {@render emptyHistory()}
      {:else}
        <div class="panes">
          <ul
            bind:this={listEl}
            class="versions"
            role="listbox"
            aria-label="Versions"
            tabindex="0"
            aria-activedescendant={selectedSummary === undefined ? undefined : `version-${selectedSummary.id}`}
            onkeydown={handleListKeydown}
          >
            {#each history.versions as version (version.id)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <li
                id="version-{version.id}"
                class="version"
                role="option"
                aria-selected={version.id === history.selectedId}
                onclick={() => {
                  history.select(version.id);
                  listEl?.focus();
                }}
              >
                {@render versionText(version)}
              </li>
            {/each}
          </ul>
          <section class="detail" aria-label="Selected version">
            {@render selectedDetail()}
          </section>
        </div>
      {/if}
    {:else if !drilled}
      <header>
        <button type="button" class="icon-close" aria-label="Close version history" onclick={close}>
          <Icon name="close" />
        </button>
        <h2>Version history</h2>
        {@render saveButton()}
      </header>
      {#if connectionNotice !== undefined}<p class="connection-notice" role="status">{connectionNotice}</p>{/if}
      {#if history.error !== undefined}<p class="error" role="alert">{history.error}</p>{/if}
      {#if history.versions === undefined}
        <p class="loading" role="status">Loading versions…</p>
      {:else if history.versions.length === 0}
        {@render emptyHistory()}
      {:else}
        <ul class="versions" aria-label="Versions">
          {#each history.versions as version (version.id)}
            <li>
              <button type="button" class="version" data-version-id={version.id} onclick={() => drillInto(version.id)}>
                <span class="version-text">{@render versionText(version)}</span>
                <Icon name="chevron" />
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {:else}
      <header>
        <button
          bind:this={backBtnEl}
          type="button"
          class="back"
          disabled={history.busy === "restoring"}
          onclick={leaveDetail}
        >
          <Icon name="back" />
          <span>Versions</span>
        </button>
      </header>
      {#if connectionNotice !== undefined}<p class="connection-notice" role="status">{connectionNotice}</p>{/if}
      {#if history.error !== undefined}<p class="error" role="alert">{history.error}</p>{/if}
      <section class="detail" aria-label="Selected version">
        {@render selectedDetail()}
      </section>
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    background: var(--modal-backdrop);
    backdrop-filter: blur(6px);
  }

  .dialog {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(920px, 100% - 48px);
    height: min(640px, 100dvh - 48px);
    padding: 14px 16px 16px;
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 10px;
    box-shadow: var(--dialog-shadow);
    outline: none;
  }

  header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .title-group {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  h2 {
    margin: 0;
    font-size: 1.4rem;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--tx);
  }

  .page-tag {
    overflow: hidden;
    font-size: 1.2rem;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .header-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
  }

  .icon-close {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    margin-right: -4px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border-radius: 6px;
  }

  .icon-close:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .connection-notice {
    flex: none;
    margin: 0;
    padding: 8px 10px;
    font-size: 1.3rem;
    color: var(--clay-text);
    background: var(--clay-tint);
    border-radius: 6px;
    overflow-wrap: anywhere;
  }

  .error {
    flex: none;
    margin: 0;
    padding: 8px 10px;
    font-size: 1.3rem;
    color: var(--ember-on-tint);
    background: var(--ember-tint);
    border-radius: 8px;
  }

  .loading {
    margin: 0;
    padding: 24px;
    font-size: 1.3rem;
    color: var(--tx-3);
    text-align: center;
  }

  .empty {
    display: grid;
    place-items: center;
    gap: 6px;
    margin: auto 0;
    padding: 40px 20px;
    color: var(--tx-3);
    text-align: center;
  }

  .empty :global(svg) {
    width: 22px;
    height: 22px;
  }

  .empty-title {
    margin: 4px 0 0;
    font-size: 1.35rem;
    font-weight: 500;
    color: var(--tx-2);
  }

  .empty-sub {
    max-width: 320px;
    margin: 0;
    font-size: 1.2rem;
  }

  .panes {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(200px, 260px) minmax(0, 1fr);
    gap: 12px;
    min-height: 0;
  }

  .versions {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 0;
    margin: 0;
    padding: 4px;
    overflow-y: auto;
    list-style: none;
    border-radius: 8px;
    outline: none;
  }

  .versions[role="listbox"]:focus-visible {
    box-shadow: 0 0 0 2px var(--accent);
  }

  .version {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 7px 10px;
    cursor: default;
    border-radius: 7px;
  }

  .version:hover {
    background: var(--bg-3);
  }

  .version[aria-selected="true"] {
    background: var(--bg-4);
  }

  .when {
    display: block;
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--tx);
  }

  /* "today at…" reads mid-sentence in the detail, but starts the line in the list. */
  .when::first-letter {
    text-transform: uppercase;
  }

  .who {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 1.2rem;
    color: var(--tx-3);
  }

  .was-titled {
    overflow: hidden;
    font-size: 1.2rem;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pending {
    padding: 0 6px;
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 16px;
    color: var(--clay-text);
    background: var(--clay-tint);
    border-radius: 4px;
  }

  .detail {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--bg);
    border-radius: 8px;
  }

  .detail-head {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 2px;
    padding: 12px 18px 10px;
    border-bottom: 1px solid var(--bg-3);
  }

  .saved-by {
    margin: 0;
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--tx);
  }

  .diff-scroll {
    flex: 1;
    min-height: 0;
    padding: 14px 18px 18px;
    overflow-y: auto;
  }

  footer {
    display: flex;
    flex: none;
    justify-content: flex-end;
    padding: 10px 12px;
    border-top: 1px solid var(--bg-3);
  }

  .ghost,
  .primary {
    padding: 5px 12px;
    font-size: 1.25rem;
    font-weight: 500;
    border-radius: 6px;
  }

  .ghost {
    color: var(--tx-2);
    background: var(--bg-4);
  }

  .ghost:hover:not(:disabled) {
    color: var(--tx);
    filter: brightness(1.06);
  }

  .primary {
    font-weight: 600;
    color: var(--on-accent);
    background: var(--accent);
  }

  .primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  button:disabled {
    cursor: default;
    opacity: 0.5;
  }

  /* Mobile: a full-screen sheet that drills from the list into one Version. */
  .backdrop.mobile {
    place-items: stretch;
    background: var(--bg);
    backdrop-filter: none;
  }

  .dialog.mobile {
    gap: 0;
    width: 100%;
    height: calc(100dvh - var(--keyboard-inset, 0px));
    padding: 0;
    background: var(--bg);
    border-radius: 0;
    box-shadow: none;
  }

  .dialog.mobile header {
    justify-content: flex-start;
    min-height: calc(52px + env(safe-area-inset-top));
    padding: calc(env(safe-area-inset-top) + 4px) max(12px, env(safe-area-inset-right)) 4px
      max(8px, env(safe-area-inset-left));
    border-bottom: 1px solid var(--bg-3);
  }

  .dialog.mobile h2 {
    flex: 1;
    min-width: 0;
    font-size: 1.7rem;
  }

  .dialog.mobile .icon-close {
    width: 44px;
    height: 44px;
    margin: 0;
  }

  .dialog.mobile .ghost {
    min-height: 44px;
    padding: 0 14px;
    font-size: 1.35rem;
  }

  .back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 10px 0 6px;
    font-size: 1.6rem;
    color: var(--accent-text);
    background: none;
    border-radius: 10px;
  }

  .dialog.mobile .connection-notice,
  .dialog.mobile .error {
    margin: 12px max(16px, env(safe-area-inset-right)) 0 max(16px, env(safe-area-inset-left));
  }

  .dialog.mobile .versions {
    flex: 1;
    gap: 8px;
    padding: 12px max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
  }

  .dialog.mobile .version {
    flex-direction: row;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 56px;
    padding: 10px 12px;
    color: var(--tx-4);
    text-align: left;
    background: var(--bg-2);
    border-radius: 10px;
  }

  .dialog.mobile .version:active {
    background: var(--bg-3);
  }

  .version-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .dialog.mobile .when {
    font-size: 1.5rem;
  }

  .dialog.mobile .who,
  .dialog.mobile .was-titled {
    font-size: 1.3rem;
  }

  .dialog.mobile .detail {
    flex: 1;
    border-radius: 0;
  }

  .dialog.mobile .detail-head {
    padding: 14px max(20px, env(safe-area-inset-right)) 12px max(20px, env(safe-area-inset-left));
  }

  .dialog.mobile .saved-by {
    font-size: 1.5rem;
  }

  .dialog.mobile .diff-scroll {
    padding: 16px max(20px, env(safe-area-inset-right)) 24px max(20px, env(safe-area-inset-left));
  }

  .dialog.mobile footer {
    padding: 10px max(16px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
    background: var(--bg-2);
  }

  .dialog.mobile .primary {
    flex: 1;
    min-height: 44px;
    font-size: 1.5rem;
    border-radius: 10px;
  }
</style>
