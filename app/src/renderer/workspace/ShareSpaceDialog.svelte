<!--
  ShareSpace and SpaceMembers: every Member sees who belongs to the Space and in what role (M11); its Owner also grants
  people, changes roles, and removes Members, told which grants named Users the Server no longer has (M22).
-->
<script lang="ts">
  import { tick, untrack } from "svelte";
  import type {
    Account,
    Bridge,
    MemberChange,
    MemberUpdateResult,
    ShareablePerson,
    SpaceMember,
    SpaceSummary,
  } from "../../bridge";
  import { roleLabels } from "../format";
  import { spaceCapabilities } from "../space-access";
  import SpaceDialog from "./SpaceDialog.svelte";

  type GrantRole = "editor" | "reader";

  let {
    bridge,
    account,
    space,
    onupdate,
    onleave,
    onclose,
  }: {
    bridge: Pick<Bridge, "spaces">;
    account: Account;
    space: SpaceSummary;
    onupdate: (changes: readonly MemberChange[]) => Promise<MemberUpdateResult>;
    onleave: () => void;
    onclose: () => void;
  } = $props();

  const can = $derived(spaceCapabilities(space));
  let members = $state.raw<SpaceMember[]>([]);
  let people = $state.raw<ShareablePerson[]>([]);
  let loaded = $state(false);
  let busy = $state(false);
  let errorMessage = $state<string>();
  let missing = $state.raw<string[]>([]);
  let chosen = $state("");
  let grantRole = $state<GrantRole>("editor");
  let confirmRemove = $state<string>();
  let rosterEl = $state<HTMLUListElement>();
  let loadVersion = 0;

  const roster = $derived([...members].sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner")));
  const candidates = $derived(
    people.filter((person) => !members.some((member) => member.username === person.username)),
  );

  // A sync that changes the Space's summary may have changed its Members too, so the roster is read again.
  $effect(() => {
    void space;
    untrack(() => void load({ clearError: true }));
  });

  async function load({ clearError = false } = {}): Promise<void> {
    const version = ++loadVersion;
    try {
      const [nextMembers, nextPeople] = await Promise.all([
        bridge.spaces.members(space.id),
        can.canManageSpace ? bridge.spaces.people(space.accountId) : Promise.resolve([]),
      ]);
      if (version !== loadVersion) return;
      members = nextMembers;
      people = nextPeople;
      if (clearError) errorMessage = undefined;
      if (chosen !== "" && !nextPeople.some((person) => person.username === chosen)) chosen = "";
      if (confirmRemove !== undefined && !nextMembers.some((member) => member.username === confirmRemove)) {
        confirmRemove = undefined;
      }
    } catch (error: unknown) {
      if (version !== loadVersion) return;
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      if (version === loadVersion) loaded = true;
    }
  }

  async function apply(changes: readonly MemberChange[]): Promise<boolean> {
    if (busy) return false;
    busy = true;
    errorMessage = undefined;
    missing = [];
    try {
      const result = await onupdate(changes);
      missing = result.missing;
      return true;
    } catch (error: unknown) {
      errorMessage = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      busy = false;
      await load();
    }
  }

  async function grant(): Promise<void> {
    if (chosen === "") return;
    if (await apply([{ kind: "grant", username: chosen, role: grantRole }])) chosen = "";
  }

  async function recast(member: SpaceMember, role: string, select: HTMLSelectElement): Promise<void> {
    if (role !== "editor" && role !== "reader") return;
    if (!(await apply([{ kind: "role", username: member.username, role }]))) {
      select.value = member.role;
    }
  }

  async function remove(member: SpaceMember): Promise<void> {
    if (await apply([{ kind: "remove", username: member.username }])) confirmRemove = undefined;
  }

  function startRemove(username: string): void {
    confirmRemove = username;
    void tick().then(() => {
      rosterEl?.querySelector<HTMLButtonElement>(".member.confirming button.quiet")?.focus();
    });
  }

  function stopRemove(restoreFocus: boolean): void {
    const target = confirmRemove;
    confirmRemove = undefined;
    if (!restoreFocus || target === undefined) return;
    void tick().then(() => {
      rosterEl?.querySelector<HTMLButtonElement>(`button[data-remove-user="${CSS.escape(target)}"]`)?.focus();
    });
  }

  function cancelConfirm(): boolean {
    if (confirmRemove === undefined) return false;
    stopRemove(true);
    return true;
  }
</script>

<SpaceDialog
  title={can.canManageSpace ? "Share space" : "Members"}
  subtitle={space.name}
  {onclose}
  onescape={cancelConfirm}
>
  {#if can.canManageSpace}
    <form
      class="add-row"
      aria-label="Add a member"
      onsubmit={(event) => {
        event.preventDefault();
        void grant();
      }}
    >
      <select class="person" aria-label="Person to add" bind:value={chosen} disabled={busy} data-autofocus>
        <option value="">{candidates.length === 0 && loaded ? "Everyone here is a member" : "Choose a person…"}</option>
        {#each candidates as person (person.id)}
          <option value={person.username}>{person.displayName} (@{person.username})</option>
        {/each}
      </select>
      <select class="role" aria-label="Role for new member" bind:value={grantRole} disabled={busy}>
        <option value="editor">Editor</option>
        <option value="reader">Reader</option>
      </select>
      <button type="submit" class="primary" disabled={busy || chosen === ""}>Add</button>
    </form>
    <p class="hint">Editors can change pages and folders. Readers can only read them.</p>
  {/if}

  {#if errorMessage !== undefined}
    <p class="alert" role="alert">{errorMessage}</p>
  {/if}
  {#if missing.length > 0}
    <p class="warning notice" role="status">
      {missing.map((username) => `@${username}`).join(", ")}
      {missing.length === 1 ? "is" : "are"} no longer on this server, so they weren't added. Everything else was saved.
    </p>
  {/if}

  <ul class="roster" aria-label="Members" bind:this={rosterEl}>
    {#each roster as member (member.userId)}
      {@const isOwner = member.role === "owner"}
      {@const isYou = member.username === account.username}
      <li class="member" class:confirming={confirmRemove === member.username}>
        <span class="avatar" aria-hidden="true">{member.displayName.slice(0, 1).toUpperCase()}</span>
        <span class="who">
          <span class="name">
            {member.displayName}
            {#if isYou}<span class="pill">You</span>{/if}
          </span>
          <span class="username">@{member.username}</span>
        </span>
        {#if isOwner}
          <span class="role-badge owner">Owner</span>
        {:else if can.canManageSpace && confirmRemove === member.username}
          <span class="member-actions">
            <button type="button" class="danger" disabled={busy} onclick={() => void remove(member)}>
              Confirm remove
            </button>
            <button type="button" class="quiet" disabled={busy} onclick={() => stopRemove(true)}> Cancel </button>
          </span>
        {:else if can.canManageSpace}
          <span class="member-actions">
            <select
              class="member-role"
              aria-label="Role for {member.displayName}"
              value={member.role}
              disabled={busy}
              onchange={(event) => void recast(member, event.currentTarget.value, event.currentTarget)}
            >
              <option value="editor">Editor</option>
              <option value="reader">Reader</option>
            </select>
            <button
              type="button"
              class="inline-action remove"
              aria-label="Remove {member.displayName}"
              data-remove-user={member.username}
              disabled={busy}
              onclick={() => startRemove(member.username)}
            >
              Remove
            </button>
          </span>
        {:else}
          <span class="role-badge">{roleLabels[member.role]}</span>
        {/if}
      </li>
    {/each}
  </ul>
  {#if loaded && can.canManageSpace && members.length <= 1}
    <p class="hint">Only you can open this space so far.</p>
  {/if}

  {#snippet footer()}
    {#if can.canLeave}
      <button type="button" class="quiet leave" onclick={onleave}>
        {space.role === "owner" ? "Hand over…" : "Leave space"}
      </button>
    {/if}
    <button type="button" class="secondary" onclick={onclose}>Done</button>
  {/snippet}
</SpaceDialog>

<style>
  .add-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  select {
    height: 30px;
    padding: 0 8px;
    font: inherit;
    font-size: 1.25rem;
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid transparent;
    border-radius: 6px;
  }

  select:focus {
    outline: none;
    border-color: var(--accent);
  }

  /* The person picker takes a row of its own once the dialog is too narrow to fit the role and Add beside it. */
  .person {
    flex: 1 1 220px;
    min-width: 0;
  }

  .hint,
  .alert,
  .notice {
    margin: 0;
  }

  .roster {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .member {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 6px 8px 6px 10px;
    background: var(--bg-3);
    border-radius: 8px;
  }

  .avatar {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    flex: none;
    font-size: 1.2rem;
    font-weight: 600;
    color: var(--tx-2);
    background: var(--bg-4);
    border-radius: 50%;
  }

  .who {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    font-weight: 500;
    color: var(--tx);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .username {
    font-size: 1.15rem;
    color: var(--tx-3);
  }

  .pill {
    padding: 0 6px;
    font-size: 1.05rem;
    font-weight: 600;
    color: var(--delft-on-tint);
    background: var(--delft-tint);
    border-radius: 999px;
  }

  .role-badge {
    flex: none;
    padding: 2px 8px;
    font-size: 1.15rem;
    font-weight: 500;
    color: var(--tx-3);
    background: var(--bg-4);
    border-radius: 5px;
  }

  .role-badge.owner {
    color: var(--accent-text);
    background: var(--accent-tint);
  }

  .member-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
  }

  .member-role {
    height: 26px;
    background: var(--bg-4);
  }

  .remove {
    color: var(--ember-text);
  }

  .remove:hover:not(:disabled) {
    color: var(--ember-on-tint);
    background: var(--ember-tint);
  }

  .leave {
    margin-right: auto;
    margin-left: -9px;
  }

  /* Touch sizes match the theme's inputs; 16px text keeps iOS from zooming in on focus. */
  @media (max-width: 520px), (pointer: coarse) {
    select,
    .member-role {
      height: 44px;
      font-size: 1.6rem;
    }

    .person {
      flex: 1 0 100%;
    }

    .role {
      flex: 1;
    }
  }
</style>
