<script lang="ts">
  import { onMount } from "svelte";
  import { getBridge, platform } from "#platform-bridge";
  import type { Account, Bridge } from "../bridge";
  import Connect from "./Connect.svelte";
  import JoinServer from "./JoinServer.svelte";
  import LogIn from "./LogIn.svelte";
  import RecoverPassword from "./RecoverPassword.svelte";
  import SetUpServer from "./SetUpServer.svelte";
  import SignedInShell from "./SignedInShell.svelte";
  import DesktopWorkspace from "./workspace/DesktopWorkspace.svelte";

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

  async function refreshAccounts(): Promise<void> {
    if (bridge === undefined) return;
    try {
      accounts = await bridge.accounts.list();
      screen = accounts.length > 0 ? { kind: "signed-in" } : { kind: "connect" };
    } catch (error: unknown) {
      screen = { kind: "error", message: error instanceof Error ? error.message : String(error) };
    }
  }

  function handleAccountsChange(next: Account[]): void {
    accounts = next;
    screen = next.length > 0 ? { kind: "signed-in" } : { kind: "connect" };
  }
</script>

{#if accounts.length > 0 && bridge !== undefined && platform === "desktop"}
  <div class="workspace-host" class:hidden={screen.kind !== "signed-in"}>
    <DesktopWorkspace
      {bridge}
      {accounts}
      onadd={() => (screen = { kind: "connect" })}
      onaccountschange={handleAccountsChange}
    />
  </div>
{/if}

{#if !(screen.kind === "signed-in" && bridge !== undefined && platform === "desktop")}
  <main class="stage">
    {#if screen.kind === "loading"}
      <p class="lead" role="status" aria-live="polite">Loading…</p>
    {:else if screen.kind === "error"}
      <section class="card">
        <h1>Couldn't start Jukpo</h1>
        <div class="alert" role="alert">{screen.message}</div>
      </section>
    {:else if bridge !== undefined}
      {#if screen.kind === "signed-in"}
        <SignedInShell
          {bridge}
          {accounts}
          onadd={() => (screen = { kind: "connect" })}
          onaccountschange={handleAccountsChange}
        />
      {:else if screen.kind === "connect"}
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
</style>
