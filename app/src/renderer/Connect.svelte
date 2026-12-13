<script lang="ts">
  import { initialOf, type Bridge } from "../bridge";
  import { parseInviteLink, parseServerOrInvite } from "../server-address";
  import BrandHeader from "./BrandHeader.svelte";
  import Field from "./Field.svelte";

  let {
    bridge,
    oncancel,
    onsetup,
    onjoin,
    onlogin,
  }: {
    bridge: Bridge;
    oncancel?: () => void;
    onsetup: (origin: string) => void;
    onjoin: (origin: string, serverName: string, token: string) => void;
    onlogin: (origin: string, serverName: string) => void;
  } = $props();

  let address = $state("");
  let addressProblem = $state<string | undefined>(undefined);
  let connectionError = $state<string | undefined>(undefined);
  let busy = $state(false);
  let pasted = $state(false);
  let pasteTimer: number | undefined;
  let readyServer = $state<{ origin: string; name: string } | undefined>(undefined);
  let inviteInput = $state("");
  let inviteProblem = $state<string | undefined>(undefined);
  let addressInput = $state<HTMLInputElement | undefined>(undefined);

  $effect(() => () => {
    if (pasteTimer !== undefined) window.clearTimeout(pasteTimer);
  });

  const parsedPreview = $derived.by(() => {
    const trimmed = address.trim();
    if (trimmed === "") return undefined;
    const parsed = parseServerOrInvite(trimmed);
    if (parsed.kind === "invalid") return undefined;
    try {
      const url = new URL(parsed.origin);
      const hostname = url.hostname;
      if (hostname !== "localhost" && !hostname.includes(".") && !hostname.includes(":")) {
        return undefined;
      }
      const protocol = url.protocol === "https:" ? "HTTPS" : "HTTP";
      const kindLabel =
        parsed.kind === "invite" ? "Invite link" : url.protocol === "https:" ? "Direct server" : "Local server";
      return {
        kind: parsed.kind,
        host: url.host,
        protocol,
        badge: `${kindLabel} · ${protocol}`,
      };
    } catch {
      return undefined;
    }
  });

  const hasError = $derived(addressProblem !== undefined || connectionError !== undefined);
  const isUnreachableError = $derived(connectionError !== undefined && connectionError.startsWith("Couldn't reach "));
  const showParsedRow = $derived(parsedPreview !== undefined && !hasError);

  const ctaLabel = $derived.by(() => {
    if (busy) return parsedPreview?.kind === "invite" ? "Verifying invite…" : "Connecting…";
    if (isUnreachableError) return "Retry Connection";
    if (parsedPreview?.kind === "invite") return "Join via Invite";
    return "Connect to Server";
  });

  const hostOf = (origin: string): string => {
    try {
      return new URL(origin).host;
    } catch {
      return origin;
    }
  };

  function clearPasteState(): void {
    pasted = false;
    if (pasteTimer !== undefined) {
      window.clearTimeout(pasteTimer);
      pasteTimer = undefined;
    }
  }

  async function pasteAddress(): Promise<void> {
    if (busy) return;
    try {
      const text = (await bridge.clipboard.readText()).trim();
      if (busy || text === "") return;
      address = text;
      addressProblem = undefined;
      connectionError = undefined;
      pasted = true;
      if (pasteTimer !== undefined) window.clearTimeout(pasteTimer);
      pasteTimer = window.setTimeout(() => {
        pasted = false;
        pasteTimer = undefined;
      }, 1400);
    } catch {
      if (!busy) addressInput?.focus();
    }
  }

  function clearAddress(): void {
    address = "";
    addressProblem = undefined;
    connectionError = undefined;
    clearPasteState();
    addressInput?.focus();
  }

  async function submitAddress(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    addressProblem = undefined;
    connectionError = undefined;

    const parsed = parseServerOrInvite(address);
    if (parsed.kind === "invalid") {
      addressProblem = parsed.problem;
      return;
    }

    busy = true;
    try {
      const found = await bridge.servers.lookUp(parsed.origin);
      if (found.kind === "new") {
        if (parsed.kind === "invite") {
          addressProblem = "That server isn't set up yet, so its invite links don't work.";
          return;
        }
        onsetup(parsed.origin);
        return;
      }
      if (parsed.kind === "invite") {
        onjoin(parsed.origin, found.name, parsed.token);
        return;
      }
      readyServer = { origin: parsed.origin, name: found.name };
      inviteInput = "";
      inviteProblem = undefined;
    } catch (error: unknown) {
      connectionError = error instanceof Error ? error.message : String(error);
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
  <BrandHeader>
    {#snippet action()}
      {#if oncancel !== undefined}
        <button type="button" class="header-back" aria-label="Back to your accounts" disabled={busy} onclick={oncancel}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M13 8H3M7 4L3 8l4 4"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span>Accounts</span>
        </button>
      {/if}
    {/snippet}
  </BrandHeader>

  {#if readyServer === undefined}
    {#if oncancel !== undefined}
      <h1>Add a server</h1>
      <p class="lead">Connect another Jukpo server or paste an invite link.</p>
    {:else}
      <h1>Connect your server</h1>
      <p class="lead">Enter your self-hosted Jukpo address or paste an invite link.</p>
    {/if}

    <form onsubmit={submitAddress} novalidate>
      <Field
        name="server-address"
        label="Server address or invite link"
        hint={!showParsedRow && connectionError === undefined
          ? "Enter a domain, IP address, or invite link."
          : undefined}
        problem={addressProblem}
      >
        {#snippet action()}
          <button type="button" class="paste-pill" class:pasted disabled={busy} onclick={pasteAddress}>
            {#if pasted}
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M3.5 8.5l3 3 6-7"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span>Pasted</span>
            {:else}
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="5" y="4.5" width="7.5" height="9" rx="1.5" stroke="currentColor" stroke-width="1.35" />
                <path
                  d="M3.5 11V3.5A1.5 1.5 0 0 1 5 2h5.5"
                  stroke="currentColor"
                  stroke-width="1.35"
                  stroke-linecap="round"
                />
              </svg>
              <span>Paste</span>
            {/if}
          </button>
          <span class="sr-only" role="status" aria-live="polite">
            {pasted ? "Pasted server address from clipboard." : ""}
          </span>
        {/snippet}
        {#snippet children(attrs)}
          {@const describedBy =
            connectionError !== undefined
              ? "server-address-connection-error"
              : showParsedRow
                ? "server-address-parsed"
                : attrs["aria-describedby"]}
          <div class="server-input-wrap">
            <span class="server-icon" class:ready={showParsedRow} class:error={hasError} aria-hidden="true">
              {#if !hasError && parsedPreview?.kind === "invite"}
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M2.25 6a1.75 1.75 0 0 1 0 3.5V11a1.25 1.25 0 0 0 1.25 1.25h9A1.25 1.25 0 0 0 13.75 11V9.5a1.75 1.75 0 0 1 0-3.5V4.5a1.25 1.25 0 0 0-1.25-1.25h-9A1.25 1.25 0 0 0 2.25 4.5V6Z"
                    stroke="currentColor"
                    stroke-width="1.35"
                    stroke-linejoin="round"
                  />
                  <path d="M9 3.5v2M9 7v2M9 10.5v2" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
                </svg>
              {:else if !hasError && parsedPreview?.kind === "server"}
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <rect
                    x="2.25"
                    y="2.75"
                    width="11.5"
                    height="4.25"
                    rx="1.1"
                    stroke="currentColor"
                    stroke-width="1.35"
                  />
                  <rect x="2.25" y="9" width="11.5" height="4.25" rx="1.1" stroke="currentColor" stroke-width="1.35" />
                  <circle cx="4.75" cy="4.9" r="0.7" fill="currentColor" />
                  <circle cx="4.75" cy="11.1" r="0.7" fill="currentColor" />
                </svg>
              {:else}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6" />
                  <path d="M3.6 9h16.8M3.6 15h16.8" stroke="currentColor" stroke-width="1.6" />
                  <path d="M12 3a13 13 0 0 0 0 18M12 3a13 13 0 0 1 0 18" stroke="currentColor" stroke-width="1.6" />
                </svg>
              {/if}
            </span>
            <input
              {...attrs}
              aria-describedby={describedBy}
              aria-invalid={hasError ? true : undefined}
              bind:this={addressInput}
              class="address-input"
              type="text"
              autocomplete="url"
              autocapitalize="off"
              spellcheck="false"
              placeholder="https://notes.example.com"
              disabled={busy}
              bind:value={address}
              oninput={() => {
                addressProblem = undefined;
                connectionError = undefined;
              }}
            />
            {#if address.length > 0 && !busy}
              <button type="button" class="clear-btn" aria-label="Clear address" onclick={clearAddress}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M4.5 4.5l7 7M11.5 4.5l-7 7"
                    stroke="currentColor"
                    stroke-width="1.4"
                    stroke-linecap="round"
                  />
                </svg>
              </button>
            {/if}
          </div>

          {#if showParsedRow && parsedPreview !== undefined}
            <div id="server-address-parsed" class="parsed-row" aria-live="polite">
              <span class="parsed-host">{parsedPreview.host}</span>
              <span class="status-pill">
                <span class="status-dot" class:invite={parsedPreview.kind === "invite"} aria-hidden="true"></span>
                <span>{parsedPreview.badge}</span>
              </span>
            </div>
          {/if}
        {/snippet}
      </Field>

      {#if connectionError !== undefined}
        <div id="server-address-connection-error" class="alert error-card" role="alert">
          <svg class="error-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.35" />
            <path d="M8 5v3.5M8 10.75h.01" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
          </svg>
          <div class="error-copy">
            <strong>{isUnreachableError ? "Couldn't reach this server" : "Couldn't connect"}</strong>
            <span>{connectionError}</span>
          </div>
        </div>
      {/if}

      <button type="submit" class="primary full connect-cta" disabled={busy || address.trim() === ""}>
        {#if busy}
          <svg class="spinner" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-6.219-8.56" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
          </svg>
        {/if}
        <span>{ctaLabel}</span>
        {#if !busy}
          <span aria-hidden="true">→</span>
        {/if}
      </button>
    </form>

    <footer class="card-footer">
      <span>{oncancel !== undefined ? "Setting up your own?" : "New to Jukpo?"}</span>
      <button type="button" class="footer-link" onclick={openGuide}>Self-hosting guide ↗</button>
    </footer>
  {:else}
    <div class="verified-pill">
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M3.5 8.5l3 3 6-7"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span>Server verified</span>
    </div>

    <h1>{readyServer.name}</h1>
    <p class="lead">Log in to an existing account on this server, or paste an invite link to join.</p>

    <div class="server-card">
      <span class="server-avatar" aria-hidden="true">{initialOf(readyServer.name, "J")}</span>
      <div class="server-meta">
        <strong>{readyServer.name}</strong>
        <span class="mono">{hostOf(readyServer.origin)}</span>
      </div>
    </div>

    <button
      type="button"
      class="primary full connect-cta"
      onclick={() => readyServer && onlogin(readyServer.origin, readyServer.name)}
    >
      <span>Log in to {readyServer.name}</span>
      <span aria-hidden="true">→</span>
    </button>

    <div class="divider">or join with an invite</div>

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

      <button type="submit" class="secondary full" disabled={inviteInput.trim() === ""}>Join with invite</button>
    </form>

    <div class="actions">
      <button type="button" class="quiet" onclick={() => (readyServer = undefined)}>Change server</button>
      <span></span>
    </div>
  {/if}
</section>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  .header-back {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px;
    margin-right: -6px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 8px;
  }

  .header-back:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-3);
  }

  .paste-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 10px;
    font-size: 12px;
    font-weight: 500;
    color: var(--tx-2);
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 999px;
  }

  .paste-pill:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-3);
    border-color: var(--bg-5);
  }

  .paste-pill.pasted {
    color: var(--tx);
    background: var(--bg-3);
    border-color: var(--bg-5);
  }

  .server-input-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .server-icon {
    position: absolute;
    left: 12px;
    display: grid;
    place-items: center;
    color: var(--tx-3);
    pointer-events: none;
    transition: color 140ms ease;
  }

  .server-icon.ready {
    color: var(--accent);
  }

  .server-icon.error {
    color: var(--ember-text);
  }

  .address-input {
    padding-left: 38px;
    padding-right: 36px;
  }

  .clear-btn {
    position: absolute;
    right: 8px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--tx-3);
    background: transparent;
    border-radius: 6px;
  }

  .clear-btn:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .parsed-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 4px;
    min-width: 0;
  }

  .parsed-host {
    font-size: 12.5px;
    color: var(--tx-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 10px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx-2);
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 999px;
    white-space: nowrap;
    flex: none;
  }

  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--moss-text);
  }

  .status-dot.invite {
    background: var(--accent);
  }

  .error-card {
    margin: 0 0 16px;
    padding: 12px 14px;
    gap: 10px;
  }

  .error-icon {
    flex: none;
    margin-top: 2px;
  }

  .error-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .error-copy strong {
    font-size: 13px;
    font-weight: 600;
  }

  .error-copy span {
    font-size: 12px;
    opacity: 0.9;
  }

  .connect-cta {
    padding: 12px 18px;
    font-size: 14.5px;
  }

  .spinner {
    animation: spin 750ms linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation: none;
    }
  }

  @media (max-width: 520px), (pointer: coarse) {
    .header-back,
    .paste-pill {
      min-height: 44px;
      padding: 8px 12px;
    }

    .clear-btn {
      right: 2px;
      width: 44px;
      height: 44px;
    }

    .address-input {
      padding-right: 46px;
    }
  }

  .verified-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 10px;
    margin-bottom: 10px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx-2);
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 999px;
  }

  .verified-pill svg {
    color: var(--moss-text);
  }

  .server-card {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
    margin-bottom: 16px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
  }

  .server-avatar {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 9px;
    font-size: 14px;
    font-weight: 600;
    color: var(--tx);
    background: var(--bg-3);
    border: 1px solid var(--bg-4);
    flex: none;
  }

  .server-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .server-meta strong {
    font-size: 14px;
    font-weight: 600;
    color: var(--tx);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .server-meta .mono {
    font-size: 12px;
    color: var(--tx-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
