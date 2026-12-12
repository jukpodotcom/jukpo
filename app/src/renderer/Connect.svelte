<script lang="ts">
  import type { Bridge } from "../bridge";
  import { parseInviteLink, parseServerAddress } from "../client/server-address";
  import BrandHeader from "./BrandHeader.svelte";
  import Field from "./Field.svelte";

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
  let addressInput = $state<HTMLInputElement | undefined>(undefined);

  function looksLikeInviteUrl(raw: string): boolean {
    const trimmed = raw.trim();
    try {
      const url = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
      return url.pathname === "/invite" || url.pathname.startsWith("/invite/");
    } catch {
      return false;
    }
  }

  async function pasteAddress(): Promise<void> {
    addressProblem = undefined;
    try {
      const text = await bridge.clipboard.readText();
      if (text.trim() !== "") address = text.trim();
    } catch {
      addressInput?.focus();
    }
  }

  async function submitAddress(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    addressProblem = undefined;

    const invite = parseInviteLink(address);
    if (!invite.ok && looksLikeInviteUrl(address)) {
      addressProblem = invite.problem;
      return;
    }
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

  function openGuide(): void {
    void bridge.web.open("https://github.com/jukpodotcom/jukpo").catch(() => undefined);
  }
</script>

<section class="card">
  <BrandHeader />

  {#if readyServer === undefined}
    <h1>Welcome to Jukpo</h1>
    <p class="lead">Connect to your Jukpo server to start writing.</p>

    <form onsubmit={submitAddress} novalidate>
      <Field
        name="server-address"
        label="Server address or invite link"
        hint="Enter a domain, IP address, or workspace invite URL."
        problem={addressProblem}
      >
        {#snippet action()}
          <button type="button" class="inline-action" disabled={busy} onclick={pasteAddress}>Paste</button>
        {/snippet}
        {#snippet children(attrs)}
          <div class="input-icon-wrap">
            <span class="input-icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6" />
                <path d="M3.6 9h16.8M3.6 15h16.8" stroke="currentColor" stroke-width="1.6" />
                <path d="M12 3a13 13 0 0 0 0 18M12 3a13 13 0 0 1 0 18" stroke="currentColor" stroke-width="1.6" />
              </svg>
            </span>
            <input
              {...attrs}
              bind:this={addressInput}
              class="mono"
              type="text"
              autocomplete="url"
              autocapitalize="off"
              spellcheck="false"
              placeholder="https://notes.example.com"
              disabled={busy}
              bind:value={address}
              oninput={() => (addressProblem = undefined)}
            />
          </div>
        {/snippet}
      </Field>

      <button type="submit" class="primary full" disabled={busy || address.trim() === ""}>
        <span>{busy ? "Connecting…" : "Connect to Server"}</span>
        {#if !busy}
          <span aria-hidden="true">→</span>
        {/if}
      </button>

      {#if canCancel && oncancel !== undefined}
        <div class="actions">
          <button type="button" class="quiet" disabled={busy} onclick={oncancel}>Back to your accounts</button>
          <span></span>
        </div>
      {/if}
    </form>

    <footer class="card-footer">
      <span>New to Jukpo?</span>
      <button type="button" class="footer-link" onclick={openGuide}>Self-hosting guide ↗</button>
    </footer>
  {:else}
    <h1>{readyServer.name}</h1>
    <p class="lead">
      This server is already set up. Paste the invite link you were sent, or log in if you have an account.
    </p>

    <form onsubmit={submitInvite} novalidate>
      <Field name="invite-link" label="Invite link" problem={inviteProblem}>
        {#snippet children(attrs)}
          <input
            {...attrs}
            class="mono"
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
