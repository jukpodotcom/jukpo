<script lang="ts">
  import type { Account, Bridge, InviteLookup } from "../bridge";
  import { newRecoveryWords } from "../recovery-words";
  import AccountStep, { type AccountDraft } from "./AccountStep.svelte";
  import { waitWords } from "./credentials";
  import Mark from "./Mark.svelte";
  import RecoveryKey from "./RecoveryKey.svelte";
  import { personDisplayName } from "./server-admin";
  import Steps from "./Steps.svelte";

  let {
    bridge,
    origin,
    serverName,
    token,
    onback,
    ondone,
  }: {
    bridge: Bridge;
    origin: string;
    serverName: string;
    token: string;
    onback: () => void;
    ondone: (account: Account) => Promise<void>;
  } = $props();

  let phase = $state<"invite" | "account" | "recovery">("invite");
  let lookup = $state<InviteLookup | { kind: "checking" } | { kind: "unreachable"; message: string }>({
    kind: "checking",
  });
  let resolvedServerName = $state("");
  const displayServerName = $derived(resolvedServerName || serverName);
  let draft = $state<AccountDraft>({ username: "", displayName: "", password: "", confirmation: "" });
  const recoveryWords = newRecoveryWords();
  let lookupSeq = 0;

  async function checkInvite(): Promise<void> {
    const seq = ++lookupSeq;
    lookup = { kind: "checking" };
    try {
      const result = await bridge.servers.lookUpInvite(origin, token);
      if (seq !== lookupSeq) return;
      if ("serverName" in result) resolvedServerName = result.serverName;
      lookup = result;
    } catch (error: unknown) {
      if (seq !== lookupSeq) return;
      lookup = { kind: "unreachable", message: error instanceof Error ? error.message : String(error) };
    }
  }

  $effect(() => {
    void origin;
    void token;
    void checkInvite();
  });

  function alertMessage(state: typeof lookup): string | undefined {
    if (state.kind === "checking" || state.kind === "open") return undefined;
    if (state.kind === "unknown-invite") {
      return "This invite link doesn't work. Check that you copied all of it.";
    }
    if (state.kind === "too-many-tries") return waitWords(state.seconds);
    if (state.kind === "unreachable") return state.message;
    const who = state.invitedBy === null ? " an admin" : ` ${personDisplayName(state.invitedBy)}`;
    if (state.kind === "expired") return `This invite expired. Ask${who} for a new one.`;
    if (state.kind === "used")
      return `This invite has already been used. Invites work once, so ask${who} for a new one.`;
    return `This invite no longer works. Ask${who} for a new one.`;
  }

  async function finishJoin(): Promise<void> {
    const result = await bridge.servers.join(origin, token, {
      username: draft.username,
      displayName: draft.displayName.trim() || draft.username,
      password: draft.password,
      recoveryKey: recoveryWords,
    });
    if (result.kind === "ok") {
      await ondone(result.account);
      return;
    }
    if (result.kind === "too-many-tries") {
      throw new Error(waitWords(result.seconds));
    }
    if (result.kind === "username-unavailable") {
      phase = "account";
      return;
    }
    phase = "invite";
    await checkInvite();
  }
</script>

<section class="card">
  {#if phase === "invite"}
    <header class="brand-lockup">
      <div class="brand-tile">
        <Mark />
      </div>
      <div class="brand-text">
        <span class="brand-name">JUKPO</span>
        <span class="brand-sub">Invitation</span>
      </div>
    </header>
    <h1>Join {displayServerName}</h1>

    {#if lookup.kind === "checking"}
      <p class="lead" role="status" aria-live="polite">Checking the invite…</p>
    {:else if lookup.kind === "open"}
      <span class="badge">
        {lookup.invitedBy === null ? "Invited as an admin" : `Invited by ${personDisplayName(lookup.invitedBy)}`}
      </span>
      <p class="lead">
        Your pages are end-to-end encrypted on this device before syncing with {displayServerName}.
      </p>
      <div class="actions">
        <button type="button" class="quiet" onclick={onback}>Back</button>
        <button type="button" class="primary" onclick={() => (phase = "account")}>Create account</button>
      </div>
    {:else}
      <div class="alert" role="alert">{alertMessage(lookup)}</div>
      <div class="actions">
        <button type="button" class="secondary" onclick={onback}>Paste another link</button>
        <span></span>
      </div>
    {/if}
  {:else if phase === "account"}
    <Steps step={1} count={2} />
    <AccountStep
      title={`Your account on ${displayServerName}`}
      lead="Pick a username and password for this server."
      bind:draft
      availability={(username) => bridge.servers.availability(origin, token, username)}
      onback={() => (phase = "invite")}
      oncontinue={() => (phase = "recovery")}
    />
  {:else}
    <Steps step={2} count={2} />
    <RecoveryKey words={recoveryWords} onback={() => (phase = "account")} onfinish={finishJoin} />
  {/if}
</section>
