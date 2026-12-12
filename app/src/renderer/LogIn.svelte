<script lang="ts">
  import { untrack } from "svelte";
  import type { Account, Bridge } from "../bridge";
  import { normalizeUsernameInput, waitWords } from "./credentials";
  import Field from "./Field.svelte";
  import Mark from "./Mark.svelte";

  let {
    bridge,
    origin,
    serverName,
    initialUsername = "",
    onback,
    onforgot,
    ondone,
  }: {
    bridge: Bridge;
    origin: string;
    serverName: string;
    initialUsername?: string;
    onback: () => void;
    onforgot: (username: string) => void;
    ondone: (account: Account) => Promise<void>;
  } = $props();

  let username = $state(untrack(() => initialUsername));
  let password = $state("");
  let usernameProblem = $state<string | undefined>(undefined);
  let passwordProblem = $state<string | undefined>(undefined);
  let busy = $state(false);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    usernameProblem = undefined;
    passwordProblem = undefined;

    const normalized = normalizeUsernameInput(username);
    if (normalized === "") usernameProblem = "Enter your username.";
    if (password === "") passwordProblem = "Enter your password.";
    if (usernameProblem !== undefined || passwordProblem !== undefined) return;

    busy = true;
    try {
      const result = await bridge.servers.logIn(origin, normalized, password);
      if (result.kind === "ok") {
        await ondone(result.account);
        return;
      }
      if (result.kind === "unknown-user") {
        usernameProblem = `There's no @${normalized} on ${serverName}. Check the spelling, or ask for an invite.`;
      } else if (result.kind === "disabled") {
        usernameProblem = `@${normalized} is disabled on ${serverName}. Ask an admin.`;
      } else if (result.kind === "wrong-password") {
        passwordProblem = "That password isn't right.";
      } else if (result.kind === "too-many-tries") {
        passwordProblem = waitWords(result.seconds);
      }
    } catch (error: unknown) {
      passwordProblem = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }
</script>

<section class="card">
  <header class="brand-lockup">
    <div class="brand-tile">
      <Mark />
    </div>
    <div class="brand-text">
      <span class="brand-name">JUKPO</span>
      <span class="brand-sub">{serverName}</span>
    </div>
  </header>

  <h1>Log in to {serverName}</h1>
  <p class="lead">Enter your username and password.</p>

  <form onsubmit={submit} novalidate>
    <Field name="login-username" label="Username" problem={usernameProblem}>
      {#snippet children(attrs)}
        <input
          {...attrs}
          type="text"
          autocomplete="username"
          autocapitalize="off"
          spellcheck="false"
          placeholder="alex"
          disabled={busy}
          bind:value={username}
          oninput={() => (usernameProblem = undefined)}
        />
      {/snippet}
    </Field>

    <Field name="login-password" label="Password" problem={passwordProblem}>
      {#snippet children(attrs)}
        <input
          {...attrs}
          type="password"
          autocomplete="current-password"
          disabled={busy}
          bind:value={password}
          oninput={() => (passwordProblem = undefined)}
        />
      {/snippet}
    </Field>

    <button
      type="button"
      class="quiet forgot"
      disabled={busy}
      onclick={() => onforgot(normalizeUsernameInput(username))}
    >
      Forgot password?
    </button>

    <div class="actions">
      <button type="button" class="quiet" disabled={busy} onclick={onback}>Back</button>
      <button type="submit" class="primary" disabled={busy}>
        {busy ? "Logging in…" : "Log in"}
      </button>
    </div>
  </form>
</section>

<style>
  .forgot {
    padding-left: 0;
    color: var(--accent-text);
  }
</style>
