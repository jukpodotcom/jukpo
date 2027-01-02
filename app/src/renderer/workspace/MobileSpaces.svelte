<!-- Mobile root pane listing Spaces grouped by Account alongside cross-Space recent Pages with editor filters. -->
<script lang="ts">
  import { onDestroy } from "svelte";
  import type { AccountCatalog, Bridge, SpaceSummary } from "../../bridge";
  import { catalogOrder } from "../catalog-order.svelte";
  import { describeConnection } from "../format";
  import type { OpenNotes } from "../open-notes";
  import { personDisplayName } from "../server-admin";
  import { spaceBadgeFor } from "../space-access";
  import { createTouchDrag } from "../touch-drag.svelte";
  import { contentsSummary } from "../tree";
  import Icon from "./Icon.svelte";
  import MobileBar from "./MobileBar.svelte";
  import RecentPagesSection from "./RecentPagesSection.svelte";
  import { hasSpaceActions } from "./space-actions";
  import SpaceTile from "./SpaceTile.svelte";

  let {
    catalog,
    loading,
    openNotes,
    bridge,
    refreshVersion,
    onenter,
    onopenrecent,
    oncreatespace,
    onspaceoptions,
    onaccounts,
    onsettings,
    onerror,
  }: {
    catalog: readonly AccountCatalog[];
    loading: boolean;
    openNotes: OpenNotes;
    bridge: Pick<Bridge, "index">;
    refreshVersion: number;
    onenter: (accountId: string, spaceId: string) => void;
    onopenrecent: (accountId: string, spaceId: string, noteId: string) => void;
    oncreatespace: (entry: AccountCatalog) => void;
    onspaceoptions: (accountId: string, space: SpaceSummary) => void;
    onaccounts: () => void;
    onsettings: () => void;
    onerror: (error: unknown) => void;
  } = $props();

  type DraggedEntry =
    | { kind: "space"; accountId: string; space: SpaceSummary }
    | { kind: "account"; accountId: string; displayName: string; serverName: string };

  type ReorderTarget =
    | { kind: "space"; accountId: string; spaceId: string; position: "before" | "after" }
    | { kind: "account"; accountId: string; position: "before" | "after" };

  const ordered = $derived(catalogOrder.orderedEntries(catalog));

  let scrollEl = $state<HTMLDivElement | undefined>(undefined);
  let dropTarget = $state.raw<ReorderTarget | undefined>(undefined);

  function resolveReorderTarget(x: number, y: number, payload: DraggedEntry): ReorderTarget | undefined {
    for (const element of document.elementsFromPoint(x, y)) {
      if (!(element instanceof HTMLElement)) continue;
      if (payload.kind === "space") {
        const spaceId = element.dataset.spaceId;
        const accountId = element.dataset.accountId;
        if (spaceId !== undefined && accountId === payload.accountId) {
          if (spaceId === payload.space.id) return undefined;
          const rect = element.getBoundingClientRect();
          return {
            kind: "space",
            accountId,
            spaceId,
            position: y < rect.top + rect.height / 2 ? "before" : "after",
          };
        }
      } else {
        const accountId = element.dataset.groupAccountId;
        if (accountId !== undefined) {
          if (accountId === payload.accountId) return undefined;
          const rect = element.getBoundingClientRect();
          return {
            kind: "account",
            accountId,
            position: y < rect.top + rect.height / 2 ? "before" : "after",
          };
        }
      }
    }
    return undefined;
  }

  const drag = createTouchDrag<DraggedEntry>({
    getScrollContainer: () => scrollEl,
    onMove(x, y, payload) {
      dropTarget = resolveReorderTarget(x, y, payload);
    },
    onDrop(x, y, payload) {
      const target = resolveReorderTarget(x, y, payload);
      dropTarget = undefined;
      if (target === undefined) return;
      if (payload.kind === "space" && target.kind === "space") {
        const entry = ordered.find((candidate) => candidate.accountId === payload.accountId);
        if (entry === undefined) return;
        catalogOrder.moveSpace(
          payload.accountId,
          entry.spaces.map((space) => space.id),
          payload.space.id,
          target.spaceId,
          target.position,
        );
      } else if (payload.kind === "account" && target.kind === "account") {
        catalogOrder.moveAccount(
          ordered.map((entry) => entry.accountId),
          payload.accountId,
          target.accountId,
          target.position,
        );
      }
    },
    onCancel() {
      dropTarget = undefined;
    },
  });

  onDestroy(() => drag.cancel());

  function beginSpaceDrag(event: PointerEvent, entry: AccountCatalog, space: SpaceSummary): void {
    if (entry.spaces.length < 2) return;
    const row = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest("li") : null;
    drag.startPress(event, { kind: "space", accountId: entry.accountId, space }, row);
  }

  function beginAccountDrag(event: PointerEvent, entry: AccountCatalog): void {
    if (ordered.length < 2) return;
    const head = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest(".group-head") : null;
    drag.startPress(
      event,
      {
        kind: "account",
        accountId: entry.accountId,
        displayName: personDisplayName(entry.account),
        serverName: entry.account.serverName,
      },
      head instanceof HTMLElement ? head : null,
    );
  }
</script>

<MobileBar>
  <button type="button" aria-label="Accounts" title="Accounts" onclick={onaccounts}>
    <Icon name="person" />
  </button>
  <button type="button" aria-label="Settings" title="Settings" onclick={onsettings}>
    <Icon name="settings" />
  </button>
</MobileBar>

<div class="scroll" class:drag-active={drag.active !== undefined} bind:this={scrollEl}>
  <h1>Spaces</h1>

  {#if ordered.length === 0}
    <p class="quiet-note" role="status" aria-live="polite">{loading ? "Loading your spaces…" : "No spaces yet."}</p>
  {/if}

  {#each ordered as entry (entry.accountId)}
    {@const status = describeConnection(entry.connection, entry.account.serverName)}
    <section
      class="group"
      class:dragging={drag.active?.payload.kind === "account" && drag.active.payload.accountId === entry.accountId}
      class:drop-before={dropTarget?.kind === "account" &&
        dropTarget.accountId === entry.accountId &&
        dropTarget.position === "before"}
      class:drop-after={dropTarget?.kind === "account" &&
        dropTarget.accountId === entry.accountId &&
        dropTarget.position === "after"}
      data-group-account-id={entry.accountId}
      aria-label="{personDisplayName(entry.account)} on {entry.account.serverName}"
    >
      <div class="group-head">
        <div
          class="who"
          class:draggable={ordered.length >= 2}
          role="group"
          onpointerdown={(event) => beginAccountDrag(event, entry)}
          oncontextmenu={(event) => {
            if (ordered.length >= 2) event.preventDefault();
          }}
        >
          <span class="who-name">
            {#if entry.connection === "connected"}
              <span class="dot {status.tone}" role="img" aria-label={status.statusLabel} title={status.statusLabel}
              ></span>
            {:else}
              <span class="dot {status.tone}" aria-hidden="true"></span>
            {/if}
            <span class="who-label">{personDisplayName(entry.account)}</span>
          </span>
          <span class="who-server">{entry.account.serverName}</span>
          {#if entry.connection !== "connected"}
            <span class="who-status {status.tone}">{status.statusLabel}</span>
          {/if}
        </div>
        <button type="button" class="new-space" onclick={() => oncreatespace(entry)}>
          <Icon name="plus" />
          <span>New space</span>
        </button>
      </div>

      {#if entry.spaces.length === 0}
        <p class="quiet-note">No spaces on {entry.account.serverName} yet.</p>
      {:else}
        <ul class="list">
          {#each entry.spaces as space (space.id)}
            {@const badge = spaceBadgeFor(space)}
            <li
              class="row"
              class:dragging={drag.active?.payload.kind === "space" && drag.active.payload.space.id === space.id}
              class:drop-before={dropTarget?.kind === "space" &&
                dropTarget.spaceId === space.id &&
                dropTarget.position === "before"}
              class:drop-after={dropTarget?.kind === "space" &&
                dropTarget.spaceId === space.id &&
                dropTarget.position === "after"}
              data-account-id={entry.accountId}
              data-space-id={space.id}
            >
              <button
                type="button"
                class="open"
                class:draggable={entry.spaces.length >= 2}
                onpointerdown={(event) => beginSpaceDrag(event, entry, space)}
                oncontextmenu={(event) => {
                  if (entry.spaces.length >= 2) event.preventDefault();
                }}
                onclick={() => onenter(entry.accountId, space.id)}
              >
                <SpaceTile name={space.name} color={space.color} icon={space.icon} size={40} />
                <span class="text">
                  <span class="name">{space.name}</span>
                  <span class="meta">{contentsSummary(space.noteCount, space.folderCount)}</span>
                </span>
                {#if badge !== undefined}
                  <span class="state-chip" class:attention={badge.kind === "unsaved"}>
                    {#if badge.kind !== "read-only"}<Icon name={badge.kind === "locked" ? "lock" : "warning"} />{/if}
                    {badge.label}
                  </span>
                {/if}
                <span class="chevron"><Icon name="chevron" /></span>
              </button>
              {#if hasSpaceActions(space)}
                <button
                  type="button"
                  class="options"
                  aria-label="Options for {space.name}"
                  onclick={() => onspaceoptions(entry.accountId, space)}
                >
                  <Icon name="more" />
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/each}

  {#if ordered.length > 0}
    <RecentPagesSection
      {catalog}
      {openNotes}
      {bridge}
      {refreshVersion}
      layout="mobile"
      onopenpage={onopenrecent}
      {onerror}
    />
  {/if}
</div>

{#if drag.active !== undefined}
  <div
    class="drag-ghost"
    aria-hidden="true"
    style:width="{drag.active.width}px"
    style:transform="translate3d({drag.active.x - drag.active.offsetX}px, {drag.active.y - drag.active.offsetY}px, 0)"
  >
    {#if drag.active.payload.kind === "space"}
      <SpaceTile
        name={drag.active.payload.space.name}
        color={drag.active.payload.space.color}
        icon={drag.active.payload.space.icon}
        size={36}
      />
      <span class="name">{drag.active.payload.space.name}</span>
    {:else}
      <div class="who">
        <span class="who-name">{drag.active.payload.displayName}</span>
        <span class="who-server">{drag.active.payload.serverName}</span>
      </div>
    {/if}
  </div>
{/if}

<style>
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
  }

  h1 {
    margin: 0 0 18px;
    padding: 0 4px;
    font-size: 3rem;
  }

  .group + .group {
    margin-top: 24px;
  }

  .group-head {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 8px;
    padding: 0 4px;
  }

  .who {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: center;
    min-width: 0;
    min-height: 44px;
    line-height: 1.3;
  }

  .who-name,
  .who-server {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .who-name {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 1.3rem;
    font-weight: 600;
    color: var(--tx-2);
  }

  .who-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--moss-text);
  }

  .dot.pending {
    background: var(--accent);
  }

  .dot.error {
    background: var(--ember-text);
  }

  .who-server {
    font-size: 1.2rem;
    color: var(--tx-4);
  }

  .who-status {
    overflow: hidden;
    font-size: 1.15rem;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .who-status.error {
    color: var(--ember-text);
  }

  .new-space {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 12px;
    font-size: 1.4rem;
    font-weight: 600;
    color: var(--accent-text);
    background: transparent;
  }

  .new-space:active {
    background: var(--bg-2);
  }

  .list {
    margin: 0;
    padding: 0;
    overflow: hidden;
    list-style: none;
    background: var(--bg-2);
    border-radius: 12px;
  }

  .row {
    display: flex;
    align-items: center;
  }

  .row + .row {
    border-top: 1px solid var(--bg-3);
  }

  .open {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 12px;
    min-width: 0;
    min-height: 64px;
    padding: 10px 8px 10px 12px;
    text-align: left;
    background: transparent;
    border-radius: 0;
  }

  .open:active,
  .options:active {
    background: var(--bg-3);
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    line-height: 1.3;
  }

  .name,
  .meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    font-size: 1.6rem;
    font-weight: 600;
    color: var(--tx);
  }

  .meta {
    font-size: 1.3rem;
    color: var(--tx-3);
  }

  .chevron {
    color: var(--tx-4);
  }

  .state-chip {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 6px;
  }

  .state-chip :global(svg) {
    width: 13px;
    height: 13px;
  }

  .state-chip.attention {
    color: var(--clay-text);
    background: var(--clay-tint);
  }

  .options {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    margin-right: 6px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
  }

  .quiet-note {
    margin: 0;
    padding: 8px 4px;
    font-size: 1.4rem;
    color: var(--tx-3);
  }

  .scroll.drag-active {
    touch-action: none;
  }

  .draggable {
    -webkit-touch-callout: none;
    user-select: none;
  }

  .group,
  .row {
    position: relative;
    transition: opacity 120ms ease;
  }

  .group.dragging,
  .row.dragging {
    opacity: 0.35;
  }

  .row.drop-before {
    box-shadow: inset 0 2.5px 0 0 var(--accent);
  }

  .row.drop-after {
    box-shadow: inset 0 -2.5px 0 0 var(--accent);
  }

  .group.drop-before::before,
  .group.drop-after::after {
    content: "";
    position: absolute;
    right: 4px;
    left: 4px;
    height: 2.5px;
    background: var(--accent);
    border-radius: 2px;
  }

  .group.drop-before::before {
    top: -12px;
  }

  .group.drop-after::after {
    bottom: -12px;
  }

  .drag-ghost {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    pointer-events: none;
    background: var(--bg-2);
    border: 1.5px solid var(--accent);
    border-radius: 14px;
    box-shadow: var(--shadow);
    opacity: 0.96;
  }
</style>
