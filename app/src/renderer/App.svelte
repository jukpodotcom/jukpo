<script lang="ts">
  import { onMount } from "svelte";
  import { getBridge, platform } from "#platform-bridge";
  import type { Account, Bridge } from "../bridge";
  import Connect from "./Connect.svelte";
  import JoinServer from "./JoinServer.svelte";
  import LogIn from "./LogIn.svelte";
  import Mark from "./Mark.svelte";
  import RecoverPassword from "./RecoverPassword.svelte";
  import SetUpServer from "./SetUpServer.svelte";
  import DesktopWorkspace from "./workspace/DesktopWorkspace.svelte";
  import MobileWorkspace from "./workspace/MobileWorkspace.svelte";

  type Screen =
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "signed-in" }
    | { kind: "connect" }
    | { kind: "setup"; origin: string }
    | { kind: "join"; origin: string; serverName: string; token: string }
    | { kind: "login"; origin: string; serverName: string; username: string }
    | { kind: "recover"; origin: string; serverName: string; username: string };

  let bridge = $state<Bridge | undefined>(undefined);
  let accounts = $state<Account[]>([]);
  let screen = $state<Screen>({ kind: "loading" });

  onMount(async () => {
    try {
      const resolved = await getBridge();
      bridge = resolved;
      accounts = await resolved.accounts.list();
      screen = accounts.length > 0 ? { kind: "signed-in" } : { kind: "connect" };
    } catch (error: unknown) {
      screen = { kind: "error", message: error instanceof Error ? error.message : String(error) };
    }
  });

  let accountsRequest = 0;

  async function refreshAccounts(): Promise<void> {
    if (bridge === undefined) return;
    const request = ++accountsRequest;
    try {
      const next = await bridge.accounts.list();
      if (request !== accountsRequest) return;
      accounts = next;
      screen = accounts.length > 0 ? { kind: "signed-in" } : { kind: "connect" };
    } catch (error: unknown) {
      if (request !== accountsRequest) return;
      screen = { kind: "error", message: error instanceof Error ? error.message : String(error) };
    }
  }

  $effect(() => {
    if (bridge === undefined) return;
    const listing = bridge.accounts;
    return bridge.onWorkspaceEvent((event) => {
      if (event.kind !== "catalog-changed" || screen.kind !== "signed-in") return;
      const request = ++accountsRequest;
      void listing.list().then(
        (next) => {
          if (request === accountsRequest && screen.kind === "signed-in" && next.length > 0) accounts = next;
        },
        () => undefined,
      );
    });
  });

  function handleAccountsChange(next: Account[]): void {
    accountsRequest++;
    accounts = next;
    screen = next.length > 0 ? { kind: "signed-in" } : { kind: "connect" };
  }
</script>

{#if accounts.length > 0 && bridge !== undefined}
  <div class="workspace-host" class:hidden={screen.kind !== "signed-in"}>
    {#if platform === "desktop"}
      <DesktopWorkspace {bridge} onadd={() => (screen = { kind: "connect" })} onaccountschange={handleAccountsChange} />
    {:else}
      <MobileWorkspace
        {bridge}
        {accounts}
        onadd={() => (screen = { kind: "connect" })}
        onaccountschange={handleAccountsChange}
      />
    {/if}
  </div>
{/if}

{#if screen.kind !== "signed-in"}
  <main class="stage">
    {#if screen.kind === "loading"}
      <section class="loading-splash" aria-busy="true">
        <div class="loading-mark" aria-hidden="true">
          <Mark size={64} />
        </div>
        <p class="loading-label" role="status" aria-live="polite">Loading…</p>
      </section>
    {:else if screen.kind === "error"}
      <section class="card">
        <h1>Couldn't start Jukpo</h1>
        <div class="alert" role="alert">{screen.message}</div>
      </section>
    {:else if bridge !== undefined}
      {#if screen.kind === "connect"}
        <Connect
          {bridge}
          oncancel={accounts.length > 0 ? () => (screen = { kind: "signed-in" }) : undefined}
          onsetup={(origin) => (screen = { kind: "setup", origin })}
          onjoin={(origin, serverName, token) => (screen = { kind: "join", origin, serverName, token })}
          onlogin={(origin, serverName) => (screen = { kind: "login", origin, serverName, username: "" })}
        />
      {:else if screen.kind === "setup"}
        <SetUpServer
          {bridge}
          origin={screen.origin}
          onback={() => (screen = { kind: "connect" })}
          ondone={refreshAccounts}
        />
      {:else if screen.kind === "join"}
        <JoinServer
          {bridge}
          origin={screen.origin}
          serverName={screen.serverName}
          token={screen.token}
          onback={() => (screen = { kind: "connect" })}
          ondone={refreshAccounts}
        />
      {:else if screen.kind === "login"}
        <LogIn
          {bridge}
          origin={screen.origin}
          serverName={screen.serverName}
          initialUsername={screen.username}
          onback={() => (screen = { kind: "connect" })}
          onforgot={(username) =>
            screen.kind === "login" &&
            (screen = { kind: "recover", origin: screen.origin, serverName: screen.serverName, username })}
          ondone={refreshAccounts}
        />
      {:else if screen.kind === "recover"}
        <RecoverPassword
          {bridge}
          origin={screen.origin}
          serverName={screen.serverName}
          initialUsername={screen.username}
          onback={(username) =>
            screen.kind === "recover" &&
            (screen = { kind: "login", origin: screen.origin, serverName: screen.serverName, username })}
          ondone={refreshAccounts}
        />
      {/if}
    {/if}
  </main>
{/if}

<style>
  .workspace-host.hidden {
    display: none;
  }

  .loading-splash {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    margin: auto 0;
  }

  .loading-mark {
    display: grid;
    place-items: center;
    width: 84px;
    height: 84px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 22px;
  }

  .loading-label {
    margin: 0;
    font-size: 14px;
    color: var(--tx-4);
  }
</style>
