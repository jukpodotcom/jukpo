<!--
  LeaveSpace: a Member confirms leaving (M15); the Owner of a shared Space instead picks the Member who takes it over,
  since an Owner leaves only by handing the Space on (M16).
-->
<script lang="ts">
  import { untrack } from "svelte";
  import type { Bridge, SpaceMember, SpaceSummary } from "../../bridge";
  import { roleLabels } from "../format";
  import SpaceDialog from "./SpaceDialog.svelte";

  let {
    bridge,
    space,
    onleave,
    onhandover,
    onclose,
  }: {
    bridge: Pick<Bridge, "spaces">;
    space: SpaceSummary;
    onleave: () => Promise<void>;
    onhandover: (toUsername: string) => Promise<void>;
    onclose: () => void;
  } = $props();

  const owner = $derived(space.role === "owner");
  let heirs = $state.raw<SpaceMember[]>([]);
  let heir = $state("");
  let busy = $state(false);
  let errorMessage = $state<string>();
  let loadVersion = 0;

  async function loadHeirs({ clearError = false } = {}): Promise<void> {
    const version = ++loadVersion;
    if (!owner) {
      heirs = [];
      heir = "";
      if (clearError) errorMessage = undefined;
      return;
    }
    try {
      const members = await bridge.spaces.members(space.id);
      if (version !== loadVersion) return;
      const next = members.filter((member) => member.role !== "owner");
      heirs = next;
      if (clearError) errorMessage = undefined;
      if (heir !== "" && !next.some((member) => member.username === heir)) heir = "";
    } catch (error: unknown) {
      if (version !== loadVersion) return;
      errorMessage = error instanceof Error ? error.message : String(error);
    }
  }

  $effect(() => {
    void space;
    void owner;
    untrack(() => void loadHeirs({ clearError: true }));
  });

  async function confirm(): Promise<void> {
    if (busy || (owner && heir === "")) return;
    busy = true;
    errorMessage = undefined;
    try {
      if (owner) await onhandover(heir);
      else await onleave();
      onclose();
    } catch (error: unknown) {
      errorMessage = error instanceof Error ? error.message : String(error);
      if (owner) await loadHeirs();
    } finally {
      busy = false;
    }
  }
</script>

<SpaceDialog title={owner ? "Hand over space" : "Leave space"} subtitle={space.name} width={420} {onclose}>
  {#if owner}
    <p>
      You own <strong>{space.name}</strong>. To leave it, choose a member to become its new owner. You'll lose access as
      soon as you hand it over.
    </p>
    <label class="field-label" for="heir">New owner</label>
    <select id="heir" bind:value={heir} disabled={busy} data-autofocus>
      <option value="">Choose a member…</option>
      {#each heirs as member (member.userId)}
        <option value={member.username}>
          {member.displayName} (@{member.username}) · {roleLabels[member.role]}
        </option>
      {/each}
    </select>
  {:else}
    <p>
      Leave <strong>{space.name}</strong>? Its pages are removed from this device, and only its owner can add you back.
    </p>
  {/if}
  {#if errorMessage !== undefined}
    <p class="alert" role="alert">{errorMessage}</p>
  {/if}

  {#snippet footer()}
    <button type="button" class="quiet" onclick={onclose} data-autofocus={owner ? undefined : true}>Cancel</button>
    <button type="button" class="danger" disabled={busy || (owner && heir === "")} onclick={() => void confirm()}>
      {owner ? "Hand over and leave" : "Leave space"}
    </button>
  {/snippet}
</SpaceDialog>

<style>
  p {
    margin: 0;
  }

  strong {
    font-weight: 600;
    color: var(--tx);
  }

  .field-label {
    margin-bottom: -6px;
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--tx-2);
  }

  select {
    height: 32px;
    padding: 0 8px;
    font: inherit;
    font-size: 1.3rem;
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid transparent;
    border-radius: 6px;
  }

  select:focus {
    outline: none;
    border-color: var(--accent);
  }

  /* Touch sizes match the theme's inputs; 16px text keeps iOS from zooming in on focus. */
  @media (max-width: 520px), (pointer: coarse) {
    select {
      height: 44px;
      font-size: 1.6rem;
    }
  }
</style>
