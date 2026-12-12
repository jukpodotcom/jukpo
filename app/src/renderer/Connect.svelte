<script lang="ts">
  import type { Bridge } from "../bridge";
  import { parseInviteLink, parseServerAddress } from "../client/server-address";
  import Field from "./Field.svelte";
  import Mark from "./Mark.svelte";

  let {
    bridge,
    canCancel = false,
    oncancel,
    onsetup,
    onjoin,
    onlogin,
  }: {
    bridge: Bridge;
    canCancel?: boolean;
    oncancel?: () => void;
    onsetup: (origin: string) => void;
    onjoin: (origin: string, serverName: string, token: string) => void;
    onlogin: (origin: string, serverName: string) => void;
  } = $props();

  let address = $state("");
  let addressProblem = $state<string | undefined>(undefined);
  let busy = $state(false);
  let readyServer = $state<{ origin: string; name: string } | undefined>(undefined);
  let inviteInput = $state("");
  let inviteProblem = $state<string | undefined>(undefined);

  async function submitAddress(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    addressProblem = undefined;

    const invite = parseInviteLink(address);
    const parsed = invite.ok ? { ok: true as const, origin: invite.origin } : parseServerAddress(address);
    if (!parsed.ok) {
      addressProblem = parsed.problem;
      return;
    }

    busy = true;
    try {
      const found = await bridge.servers.lookUp(parsed.origin);
      if (found.kind === "new") {
        if (invite.ok) {
          addressProblem = "That server isn't set up yet, so its invite links don't work.";
          return;
        }
        onsetup(parsed.origin);
        return;
      }
      if (invite.ok) {
        onjoin(parsed.origin, found.name, invite.token);
        return;
      }
      readyServer = { origin: parsed.origin, name: found.name };
      inviteInput = "";
      inviteProblem = undefined;
    } catch (error: unknown) {
      addressProblem = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }

  function submitInvite(event: SubmitEvent): void {
    event.preventDefault();
    if (readyServer === undefined) return;
    inviteProblem = undefined;
    const invite = parseInviteLink(inviteInput);
    if (!invite.ok) {
      inviteProblem = invite.problem;
      return;
    }
    if (invite.origin !== readyServer.origin) {
      inviteProblem = `That invite is for ${invite.origin}, not ${readyServer.name}.`;
      return;
    }
    onjoin(readyServer.origin, readyServer.name, invite.token);
  }
</script>

<section class="card">
  <header>
    <Mark />
  </header>

  {#if readyServer === undefined}
    <h2>Welcome to jukpo</h2>
    <p class="lead">Connect to your jukpo server to start writing.</p>

    <form onsubmit={submitAddress} novalidate>
      <Field
        name="server-address"
        label="Your server"
        hint="Its address, or the invite link you were sent."
        problem={addressProblem}
      >
        {#snippet children(attrs)}
          <input
            {...attrs}
            type="text"
            autocomplete="url"
            autocapitalize="off"
            spellcheck="false"
            placeholder="https://notes.example.com"
            disabled={busy}
            bind:value={address}
            oninput={() => (addressProblem = undefined)}
          />
        {/snippet}
      </Field>

      <div class="actions">
        {#if canCancel && oncancel !== undefined}
          <button type="button" class="quiet" disabled={busy} onclick={oncancel}>Back to your accounts</button>
        {:else}
          <span></span>
        {/if}
        <button type="submit" class="primary" disabled={busy || address.trim() === ""}>
          {busy ? "Checking…" : "Continue"}
        </button>
      </div>
    </form>
  {:else}
    <h2>{readyServer.name}</h2>
    <p class="lead">
      This server is already set up. Paste the invite link you were sent, or log in if you have an account.
    </p>

    <form onsubmit={submitInvite} novalidate>
      <Field name="invite-link" label="Invite link" problem={inviteProblem}>
        {#snippet children(attrs)}
          <input
            {...attrs}
            type="text"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder={`${readyServer?.origin ?? ""}/invite/…`}
            bind:value={inviteInput}
            oninput={() => (inviteProblem = undefined)}
          />
        {/snippet}
      </Field>

      <button type="submit" class="primary full" disabled={inviteInput.trim() === ""}>Join with invite</button>
    </form>

    <div class="divider">or</div>

    <button
      type="button"
      class="secondary full"
      onclick={() => readyServer && onlogin(readyServer.origin, readyServer.name)}
    >
      Log in to {readyServer.name}
    </button>

    <div class="actions">
      <button type="button" class="quiet" onclick={() => (readyServer = undefined)}>Back</button>
      <span></span>
    </div>
  {/if}
</section>
