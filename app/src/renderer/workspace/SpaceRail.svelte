<!-- Left rail of Space tiles grouped by Account, with hover tooltips, drag-to-reorder, New space, and Accounts. -->
<script lang="ts">
  import type { AccountCatalog, SpaceSummary } from "../../bridge";
  import { catalogOrder } from "../catalog-order.svelte";
  import { personDisplayName } from "../server-admin";
  import { TOOLTIP_SHOW_DELAY_MS } from "../tooltip.svelte";
  import { spaceBadgeFor } from "../space-access";
  import ContextMenu from "./ContextMenu.svelte";
  import Icon from "./Icon.svelte";
  import { spaceMenuActions, type SpaceAction } from "./space-actions";
  import SpaceTile from "./SpaceTile.svelte";

  let {
    catalog,
    activeAccountId,
    activeSpaceId,
    homeActive = false,
    onhome,
    onenter,
    oncreatespace,
    onspaceaction,
    onaccounts,
    onsettings,
  }: {
    catalog: readonly AccountCatalog[];
    activeAccountId: string | undefined;
    activeSpaceId: string | undefined;
    homeActive?: boolean;
    onhome: () => void;
    onenter: (accountId: string, spaceId: string) => void;
    oncreatespace: (accountId: string, name: string) => void;
    onspaceaction: (accountId: string, space: SpaceSummary, action: SpaceAction) => void;
    onaccounts: () => void;
    onsettings: () => void;
  } = $props();

  type Tip = { name: string; detail?: string; keys?: string; y: number; owner: HTMLElement };

  const mac = document.documentElement.dataset.platform === "mac";
  const command = mac ? "⌘" : "Ctrl+";
  const tileKey = (accountId: string, spaceId: string) => `${accountId}:${spaceId}`;
  const order = $derived(catalog.flatMap((entry) => entry.spaces.map((space) => tileKey(entry.accountId, space.id))));

  let menu = $state<{ accountId: string; spaceId: string; at: { x: number; y: number } } | undefined>(undefined);
  const menuView = $derived.by(() => {
    if (menu === undefined) return undefined;
    const entry = catalog.find((each) => each.accountId === menu?.accountId);
    const space = entry?.spaces.find((each) => each.id === menu?.spaceId);
    if (entry === undefined || space === undefined) return undefined;
    const actions = spaceMenuActions(space, (action) => onspaceaction(entry.accountId, space, action));
    return actions.length === 0 ? undefined : { label: space.name, at: menu.at, actions };
  });
  $effect(() => {
    if (menuView === undefined) menu = undefined;
  });
  let namingAccountId = $state<string | undefined>(undefined);
  let draft = $state("");

  let dragged = $state<{ accountId: string; spaceId: string } | undefined>(undefined);
  let dropAt = $state<{ accountId: string; spaceId: string; pos: "before" | "after" } | undefined>(undefined);
  let draggedAccount = $state<string | undefined>(undefined);
  let dropAccountAt = $state<{ accountId: string; pos: "before" | "after" } | undefined>(undefined);

  let tip = $state.raw<Tip | undefined>(undefined);
  let tipOwner: HTMLElement | undefined;
  let tipTimer: number | undefined;
  let warmUntil = 0;

  $effect(() => () => {
    if (tipTimer !== undefined) window.clearTimeout(tipTimer);
  });

  // Clear any pending or visible tooltip if its Space tile unmounted (e.g. account sign-out or Space removal).
  $effect(() => {
    void catalog;
    if (tipOwner !== undefined && !tipOwner.isConnected) clearTip();
  });

  function showTip(next: Tip): void {
    if (dragged !== undefined || draggedAccount !== undefined) return;
    if (tipTimer !== undefined) {
      window.clearTimeout(tipTimer);
      tipTimer = undefined;
    }
    tipOwner = next.owner;
    if (tip !== undefined || Date.now() < warmUntil) {
      tip = next;
      return;
    }
    tipTimer = window.setTimeout(() => {
      tipTimer = undefined;
      if (!next.owner.isConnected) {
        tipOwner = undefined;
        return;
      }
      tip = next;
    }, TOOLTIP_SHOW_DELAY_MS);
  }

  function hideTip(): void {
    if (tipTimer !== undefined) {
      window.clearTimeout(tipTimer);
      tipTimer = undefined;
    }
    if (tip !== undefined) warmUntil = Date.now() + 80;
    tipOwner = undefined;
    tip = undefined;
  }

  function clearTip(): void {
    if (tipTimer !== undefined) {
      window.clearTimeout(tipTimer);
      tipTimer = undefined;
    }
    warmUntil = 0;
    tipOwner = undefined;
    tip = undefined;
  }

  function tipForSpace(entry: AccountCatalog, space: SpaceSummary, target: HTMLElement): Tip {
    const place = order.indexOf(tileKey(entry.accountId, space.id));
    const rect = target.getBoundingClientRect();
    const badge = spaceBadgeFor(space);
    return {
      name: space.name,
      detail: [
        catalog.length > 1
          ? `${personDisplayName(entry.account)} · ${entry.account.serverName}`
          : `${space.noteCount} ${space.noteCount === 1 ? "page" : "pages"}`,
        ...(badge === undefined ? [] : [badge.label]),
      ].join(" · "),
      keys: place >= 0 && place < 9 ? `${command}${place + 1}` : undefined,
      y: rect.top + rect.height / 2,
      owner: target,
    };
  }

  function tipForAction(name: string, target: HTMLElement, keys?: string): Tip {
    const rect = target.getBoundingClientRect();
    return { name, keys, y: rect.top + rect.height / 2, owner: target };
  }

  function openSpaceMenu(entry: AccountCatalog, space: SpaceSummary, event: MouseEvent): void {
    const actions = spaceMenuActions(space, (action) => onspaceaction(entry.accountId, space, action));
    if (actions.length === 0) return;
    event.preventDefault();
    clearTip();
    menu = { accountId: entry.accountId, spaceId: space.id, at: { x: event.clientX, y: event.clientY } };
  }

  function focusInput(node: HTMLInputElement): void {
    node.focus();
    node.select();
  }

  function startCreateSpace(): void {
    clearTip();
    const preferred = catalog.find((entry) => entry.accountId === activeAccountId)?.accountId ?? catalog[0]?.accountId;
    if (preferred === undefined) return;
    draft = "";
    namingAccountId = preferred;
  }

  function submitCreateSpace(event: SubmitEvent): void {
    event.preventDefault();
    const accountId = namingAccountId;
    const trimmed = draft.trim();
    namingAccountId = undefined;
    if (accountId !== undefined && trimmed.length > 0) {
      oncreatespace(accountId, trimmed);
    }
  }

  function startDrag(event: DragEvent, accountId: string, spaceId: string): void {
    event.stopPropagation();
    clearTip();
    dragged = { accountId, spaceId };
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", spaceId);
    }
  }

  function startGroupDrag(event: DragEvent, accountId: string): void {
    if (catalog.length < 2) return;
    event.stopPropagation();
    clearTip();
    draggedAccount = accountId;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", accountId);
    }
  }

  function dragOverGroup(event: DragEvent, accountId: string): void {
    if (draggedAccount === undefined || draggedAccount === accountId) return;
    event.preventDefault();
    if (event.currentTarget instanceof HTMLElement) {
      const rect = event.currentTarget.getBoundingClientRect();
      dropAccountAt = { accountId, pos: event.clientY > rect.top + rect.height / 2 ? "after" : "before" };
    }
  }

  function dropGroup(event: DragEvent, accountId: string): void {
    if (draggedAccount === undefined || draggedAccount === accountId) return;
    event.preventDefault();
    const pos = dropAccountAt?.accountId === accountId ? dropAccountAt.pos : "before";
    catalogOrder.moveAccount(
      catalog.map((entry) => entry.accountId),
      draggedAccount,
      accountId,
      pos,
    );
    draggedAccount = undefined;
    dropAccountAt = undefined;
  }

  function reorderGroupByKey(event: KeyboardEvent, index: number): void {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    const targetIndex = event.key === "ArrowUp" ? index - 1 : index + 1;
    const from = catalog[index]?.accountId;
    const to = catalog[targetIndex]?.accountId;
    if (from === undefined || to === undefined) return;
    event.preventDefault();
    catalogOrder.moveAccount(
      catalog.map((entry) => entry.accountId),
      from,
      to,
      event.key === "ArrowDown" ? "after" : "before",
    );
  }

  function dragOverTile(event: DragEvent, accountId: string, spaceId: string): void {
    if (dragged === undefined || dragged.accountId !== accountId || dragged.spaceId === spaceId) return;
    event.preventDefault();
    if (event.currentTarget instanceof HTMLElement) {
      const rect = event.currentTarget.getBoundingClientRect();
      dropAt = { accountId, spaceId, pos: event.clientY > rect.top + rect.height / 2 ? "after" : "before" };
    }
  }

  function dropTile(event: DragEvent, entry: AccountCatalog, spaceId: string): void {
    if (dragged === undefined || dragged.accountId !== entry.accountId || dragged.spaceId === spaceId) return;
    event.preventDefault();
    const pos = dropAt?.accountId === entry.accountId && dropAt.spaceId === spaceId ? dropAt.pos : "before";
    catalogOrder.moveSpace(
      entry.accountId,
      entry.spaces.map((s) => s.id),
      dragged.spaceId,
      spaceId,
      pos,
    );
    dragged = undefined;
    dropAt = undefined;
  }

  function reorderByKey(event: KeyboardEvent, entry: AccountCatalog, index: number): void {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    const targetIndex = event.key === "ArrowUp" ? index - 1 : index + 1;
    const from = entry.spaces[index]?.id;
    const to = entry.spaces[targetIndex]?.id;
    if (from === undefined || to === undefined) return;
    event.preventDefault();
    catalogOrder.moveSpace(
      entry.accountId,
      entry.spaces.map((s) => s.id),
      from,
      to,
      event.key === "ArrowDown" ? "after" : "before",
    );
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key !== "Escape") return;
    if (namingAccountId !== undefined) {
      event.preventDefault();
      namingAccountId = undefined;
    }
  }}
/>

<aside class="rail" aria-label="Spaces">
  <div class="top window-drag"></div>
  <div class="rail-body">
    <div class="spaces" onscroll={() => clearTip()}>
      <button
        type="button"
        class="space"
        class:current={homeActive}
        aria-label="Home"
        aria-current={homeActive ? "page" : undefined}
        onpointerenter={(event) => showTip(tipForAction("Home", event.currentTarget))}
        onpointerleave={() => hideTip()}
        onfocus={(event) => showTip(tipForAction("Home", event.currentTarget))}
        onblur={() => clearTip()}
        onmousedown={() => clearTip()}
        onclick={onhome}
      >
        <span class="home-tile" class:active={homeActive} aria-hidden="true">
          <Icon name="home" />
        </span>
      </button>
      <div class="rail-sep" aria-hidden="true"></div>
      {#each catalog as entry, groupIndex (entry.accountId)}
        {@const canDragGroup = catalog.length > 1}
        <div
          class="account-group"
          class:draggable-group={canDragGroup}
          class:dragging={draggedAccount === entry.accountId}
          class:drop-before={dropAccountAt?.accountId === entry.accountId && dropAccountAt.pos === "before"}
          class:drop-after={dropAccountAt?.accountId === entry.accountId && dropAccountAt.pos === "after"}
          role="group"
          aria-label="{personDisplayName(entry.account)} on {entry.account.serverName}"
          draggable={canDragGroup}
          ondragstart={(event) => startGroupDrag(event, entry.accountId)}
          ondragover={(event) => dragOverGroup(event, entry.accountId)}
          ondragleave={(event) => {
            const into = event.relatedTarget;
            if (
              !(into instanceof Node && event.currentTarget.contains(into)) &&
              dropAccountAt?.accountId === entry.accountId
            ) {
              dropAccountAt = undefined;
            }
          }}
          ondrop={(event) => dropGroup(event, entry.accountId)}
          ondragend={() => {
            draggedAccount = undefined;
            dropAccountAt = undefined;
          }}
        >
          {#if canDragGroup}
            <button
              type="button"
              class="group-handle"
              class:with-sep={groupIndex > 0}
              aria-label="Reorder {personDisplayName(entry.account)} on {entry.account.serverName}"
              draggable={canDragGroup}
              ondragstart={(event) => startGroupDrag(event, entry.accountId)}
              ondragend={() => {
                draggedAccount = undefined;
                dropAccountAt = undefined;
              }}
              onpointerenter={(event) =>
                showTip(
                  tipForAction(
                    `${personDisplayName(entry.account)} · ${entry.account.serverName} (drag to reorder)`,
                    event.currentTarget,
                  ),
                )}
              onpointerleave={() => hideTip()}
              onfocus={(event) =>
                showTip(
                  tipForAction(
                    `${personDisplayName(entry.account)} · ${entry.account.serverName} (Alt+↑/↓)`,
                    event.currentTarget,
                  ),
                )}
              onblur={() => clearTip()}
              onkeydown={(event) => reorderGroupByKey(event, groupIndex)}
            >
              <span class="grip-dots" aria-hidden="true"></span>
            </button>
          {/if}
          <ul>
            {#each entry.spaces as space, index (space.id)}
              {@const current = !homeActive && activeAccountId === entry.accountId && activeSpaceId === space.id}
              {@const canDrag = entry.spaces.length > 1}
              {@const badge = spaceBadgeFor(space)}
              <li>
                <button
                  type="button"
                  class="space"
                  class:current
                  class:dragging={dragged?.accountId === entry.accountId && dragged.spaceId === space.id}
                  class:drop-before={dropAt?.accountId === entry.accountId &&
                    dropAt.spaceId === space.id &&
                    dropAt.pos === "before"}
                  class:drop-after={dropAt?.accountId === entry.accountId &&
                    dropAt.spaceId === space.id &&
                    dropAt.pos === "after"}
                  aria-label={badge === undefined ? space.name : `${space.name}, ${badge.label}`}
                  aria-current={current ? "page" : undefined}
                  draggable={canDrag}
                  onpointerenter={(event) => showTip(tipForSpace(entry, space, event.currentTarget))}
                  onpointerleave={() => hideTip()}
                  onfocus={(event) => showTip(tipForSpace(entry, space, event.currentTarget))}
                  onblur={() => clearTip()}
                  onmousedown={() => clearTip()}
                  onclick={() => onenter(entry.accountId, space.id)}
                  oncontextmenu={(event) => openSpaceMenu(entry, space, event)}
                  ondragstart={(event) => canDrag && startDrag(event, entry.accountId, space.id)}
                  ondragover={(event) => canDrag && dragOverTile(event, entry.accountId, space.id)}
                  ondragleave={() => {
                    if (dropAt?.accountId === entry.accountId && dropAt.spaceId === space.id) dropAt = undefined;
                  }}
                  ondrop={(event) => canDrag && dropTile(event, entry, space.id)}
                  ondragend={() => {
                    dragged = undefined;
                    dropAt = undefined;
                  }}
                  onkeydown={(event) => reorderByKey(event, entry, index)}
                >
                  <SpaceTile name={space.name} color={space.color} icon={space.icon} size={28} />
                  {#if badge?.kind === "locked"}
                    <span class="status-badge" aria-hidden="true"><Icon name="lock" /></span>
                  {:else if badge?.kind === "unsaved"}
                    <span class="status-dot attention" aria-hidden="true"></span>
                  {:else if badge?.kind === "read-only"}
                    <span class="status-dot held" aria-hidden="true"></span>
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
        </div>
      {/each}

      {#if catalog.length > 0}
        <div class="add">
          <button
            type="button"
            class="icon"
            aria-label="New space"
            onpointerenter={(event) => showTip(tipForAction("New space", event.currentTarget))}
            onpointerleave={() => hideTip()}
            onfocus={(event) => showTip(tipForAction("New space", event.currentTarget))}
            onblur={() => clearTip()}
            onclick={startCreateSpace}
          >
            <Icon name="plus" />
          </button>
        </div>
      {/if}
    </div>

    <div class="rail-footer">
      <button
        type="button"
        class="icon"
        aria-label="Accounts"
        onpointerenter={(event) => showTip(tipForAction("Accounts", event.currentTarget))}
        onpointerleave={() => hideTip()}
        onfocus={(event) => showTip(tipForAction("Accounts", event.currentTarget))}
        onblur={() => clearTip()}
        onclick={() => {
          clearTip();
          onaccounts();
        }}
      >
        <Icon name="person" />
      </button>
      <button
        type="button"
        class="icon"
        aria-label="Settings"
        aria-keyshortcuts={mac ? "Meta+Comma" : "Control+Comma"}
        onpointerenter={(event) => showTip(tipForAction("Settings", event.currentTarget, `${command},`))}
        onpointerleave={() => hideTip()}
        onfocus={(event) => showTip(tipForAction("Settings", event.currentTarget, `${command},`))}
        onblur={() => clearTip()}
        onclick={() => {
          clearTip();
          onsettings();
        }}
      >
        <Icon name="settings" />
      </button>
    </div>
  </div>
</aside>

{#if tip !== undefined && menu === undefined}
  <div class="tooltip" role="tooltip" style:top="{tip.y}px">
    <span class="tip-row">
      <span class="tip-name">{tip.name}</span>
      {#if tip.keys !== undefined}
        <kbd>{tip.keys}</kbd>
      {/if}
    </span>
    {#if tip.detail !== undefined}
      <span class="tip-detail">{tip.detail}</span>
    {/if}
  </div>
{/if}

{#if menuView !== undefined}
  <ContextMenu label={menuView.label} at={menuView.at} actions={menuView.actions} onclose={() => (menu = undefined)} />
{/if}

{#if namingAccountId !== undefined}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="modal-backdrop" onclick={() => (namingAccountId = undefined)}>
    <div
      class="modal-card"
      role="dialog"
      aria-modal="true"
      aria-label="New space"
      tabindex="-1"
      onclick={(event) => event.stopPropagation()}
    >
      <form onsubmit={submitCreateSpace}>
        <h2>New space</h2>
        {#if catalog.length > 1}
          <div class="field">
            <label for="rail-new-space-account">Account</label>
            <select id="rail-new-space-account" class="account-select" bind:value={namingAccountId}>
              {#each catalog as entry (entry.accountId)}
                <option value={entry.accountId}>
                  {personDisplayName(entry.account)} (@{entry.account.username} · {entry.account.serverName})
                </option>
              {/each}
            </select>
          </div>
        {/if}
        <div class="field">
          <label for="rail-new-space">Space name</label>
          <input id="rail-new-space" use:focusInput type="text" placeholder="e.g. Work, Journal…" bind:value={draft} />
        </div>
        <div class="modal-actions">
          <button type="button" class="quiet" onclick={() => (namingAccountId = undefined)}>Cancel</button>
          <button type="submit" class="primary" disabled={draft.trim().length === 0}>Create space</button>
        </div>
      </form>
    </div>
  </div>
{/if}

<style>
  .rail {
    position: relative;
    grid-column: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    width: var(--space-rail);
    min-height: 0;
    background: var(--bg-3);
  }

  .rail-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    width: 100%;
    min-height: 0;
  }

  .top {
    flex: none;
    align-self: stretch;
    height: 4px;
  }

  :global(:root[data-platform="mac"]) .rail {
    background: var(--bg-2);
  }

  :global(:root[data-platform="mac"]) .top {
    height: var(--tab-row);
  }

  :global(:root[data-platform="mac"]) .rail-body {
    background: var(--bg-3);
    border-top-right-radius: 10px;
    overflow: hidden;
  }

  :global(:root[data-platform="mac"]) .spaces {
    padding-top: 6px;
  }

  .spaces {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 0;
    padding-top: 2px;
    overflow-y: auto;
    scrollbar-width: none;
  }

  .add {
    position: sticky;
    bottom: 0;
    display: grid;
    flex: none;
    place-items: center;
    width: 100%;
    padding: 2px 0 6px;
    background: var(--bg-3);
  }

  .account-group {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
  }

  .account-group.draggable-group {
    cursor: grab;
  }

  .account-group.draggable-group:active {
    cursor: grabbing;
  }

  .account-group.dragging {
    opacity: 0.4;
  }

  .account-group.drop-before::before,
  .account-group.drop-after::after {
    content: "";
    position: absolute;
    left: 6px;
    right: 6px;
    height: 2px;
    background: var(--accent);
    border-radius: 2px;
  }

  .account-group.drop-before::before {
    top: -3px;
  }

  .account-group.drop-after::after {
    bottom: -3px;
  }

  .group-handle {
    display: grid;
    place-items: center;
    width: 100%;
    height: 14px;
    padding: 0;
    background: none;
    border-radius: 0;
    cursor: grab;
  }

  .group-handle.with-sep {
    margin-top: 2px;
  }

  .grip-dots {
    width: 22px;
    height: 2px;
    border-radius: 2px;
    background: var(--bg-4);
    transition:
      background-color 120ms ease,
      height 120ms ease;
  }

  .group-handle:hover .grip-dots,
  .group-handle:focus-visible .grip-dots {
    height: 3px;
    background: var(--tx-4);
  }

  ul {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    width: 100%;
  }

  .space {
    position: relative;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 40px;
    padding: 0;
    background: none;
    border-radius: 0;
  }

  .space:hover {
    background: color-mix(in srgb, var(--tx) 6%, transparent);
  }

  .status-badge {
    position: absolute;
    right: 5px;
    bottom: 3px;
    display: grid;
    place-items: center;
    width: 15px;
    height: 15px;
    color: var(--tx-2);
    background: var(--bg-2);
    border-radius: 50%;
    box-shadow: 0 0 0 1.5px var(--bg-2);
  }

  .status-badge :global(svg) {
    width: 11px;
    height: 11px;
  }

  .status-dot {
    position: absolute;
    top: 4px;
    right: 7px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--bg-2);
  }

  .status-dot.attention {
    background: var(--ember-text);
  }

  .status-dot.held {
    background: var(--tx-4);
  }

  .home-tile {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 8px;
  }

  .space:hover .home-tile,
  .home-tile.active {
    color: var(--tx);
    background: var(--bg-4);
  }

  .rail-sep {
    flex: none;
    width: 20px;
    height: 1px;
    margin: 4px auto;
    background: var(--bg-4);
  }

  .space.current::before {
    content: "";
    position: absolute;
    top: 10px;
    left: 0;
    width: 3px;
    height: 20px;
    background: var(--accent);
    border-radius: 0 2px 2px 0;
  }

  .space.dragging {
    opacity: 0.4;
  }

  .space.drop-before::after,
  .space.drop-after::after {
    content: "";
    position: absolute;
    left: 6px;
    right: 6px;
    height: 2px;
    background: var(--accent);
    border-radius: 2px;
  }

  .space.drop-before::after {
    top: -2px;
  }

  .space.drop-after::after {
    bottom: -2px;
  }

  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border-radius: 10px;
  }

  .icon:hover {
    color: var(--tx);
    background: color-mix(in srgb, var(--tx) 6%, transparent);
  }

  .rail-footer {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    margin-top: auto;
    margin-bottom: 8px;
  }

  .tooltip {
    position: fixed;
    left: calc(var(--space-rail) + 6px);
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 5px 9px;
    font-size: 1.2rem;
    line-height: 1.3;
    color: var(--bg);
    white-space: nowrap;
    background: var(--tx);
    border-radius: 6px;
    transform: translateY(-50%);
    pointer-events: none;
  }

  .tip-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .tip-name {
    font-weight: 600;
  }

  .tooltip kbd {
    font-family: var(--mono);
    font-size: 1.1rem;
    color: color-mix(in srgb, var(--bg) 70%, transparent);
  }

  .tip-detail {
    font-size: 1.1rem;
    color: color-mix(in srgb, var(--bg) 75%, transparent);
  }

  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    background: var(--modal-backdrop);
    backdrop-filter: blur(6px);
  }

  .modal-card {
    width: min(344px, 100% - 32px);
    padding: 16px 18px;
    background: var(--bg-2);
    border-radius: 10px;
  }

  .modal-card h2 {
    font-size: 1.4rem;
    margin-bottom: 12px;
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 8px;
  }

  .account-select {
    width: 100%;
    padding: 6px 10px;
    font: inherit;
    font-size: 1.3rem;
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid transparent;
    border-radius: 6px;
  }
</style>
