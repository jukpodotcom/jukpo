<script lang="ts">
  import { untrack } from "svelte";
  import type { Account, Bridge } from "../bridge";
  import { newPasswordProblems, normalizeUsernameInput, PASSWORD_HINT, waitWords } from "./credentials";
  import Field from "./Field.svelte";
  import Mark from "./Mark.svelte";

  let {
    bridge,
    origin,
    serverName,
    initialUsername = "",
    onback,
    ondone,
  }: {
    bridge: Bridge;
    origin: string;
    serverName: string;
    initialUsername?: string;
    onback: (username: string) => void;
    ondone: (account: Account) => Promise<void>;
  } = $props();

  let username = $state(untrack(() => initialUsername));
  let recoveryKey = $state("");
  let password = $state("");
  let confirmation = $state("");
  let usernameProblem = $state<string | undefined>(undefined);
  let keyProblem = $state<string | undefined>(undefined);
  let passwordProblem = $state<string | undefined>(undefined);
  let confirmationProblem = $state<string | undefined>(undefined);
  let busy = $state(false);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    usernameProblem = undefined;
    keyProblem = undefined;
    passwordProblem = undefined;
    confirmationProblem = undefined;

    const normalized = normalizeUsernameInput(username);
    if (normalized === "") usernameProblem = "Enter your username.";
    if (recoveryKey.trim() === "") keyProblem = "Enter your recovery key.";
    const pw = newPasswordProblems(password, confirmation);
    passwordProblem = pw.password;
    confirmationProblem = pw.confirmation;

    if (
      usernameProblem !== undefined ||
      keyProblem !== undefined ||
      passwordProblem !== undefined ||
      confirmationProblem !== undefined
    ) {
      return;
    }

    busy = true;
    try {
      const result = await bridge.servers.reset(origin, normalized, recoveryKey, password);
      if (result.kind === "ok") {
        await ondone(result.account);
        return;
      }
      if (result.kind === "unknown-user") {
        usernameProblem = `There's no @${normalized} on ${serverName}. Check the spelling, or ask for an invite.`;
      } else if (result.kind === "disabled") {
        usernameProblem = `@${normalized} is disabled on ${serverName}. Ask an admin.`;
      } else if (result.kind === "wrong-key") {
        keyProblem = "That recovery key isn't right. Check each word.";
      } else if (result.kind === "too-many-tries") {
        keyProblem = waitWords(result.seconds);
      }
    } catch (error: unknown) {
      keyProblem = error instanceof Error ? error.message : String(error);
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
      <span class="brand-sub">Recovery</span>
    </div>
  </header>

  <h1>Reset your password on {serverName}</h1>
  <p class="lead">Enter your 12-word recovery key and choose a new password.</p>

  <form onsubmit={submit} novalidate>
    <Field name="recover-username" label="Username" problem={usernameProblem}>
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

    <Field name="recover-key" label="Recovery key" hint="The 12 words, in order." problem={keyProblem}>
      {#snippet children(attrs)}
        <textarea
          {...attrs}
          class="mono key-input"
          rows={3}
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          disabled={busy}
          bind:value={recoveryKey}
          oninput={() => (keyProblem = undefined)}></textarea>
      {/snippet}
    </Field>

    <Field name="recover-password" label="New password" hint={PASSWORD_HINT} problem={passwordProblem}>
      {#snippet children(attrs)}
        <input
          {...attrs}
          type="password"
          autocomplete="new-password"
          disabled={busy}
          bind:value={password}
          oninput={() => (passwordProblem = undefined)}
        />
      {/snippet}
    </Field>

    <Field name="recover-confirm" label="Confirm new password" problem={confirmationProblem}>
      {#snippet children(attrs)}
        <input
          {...attrs}
          type="password"
          autocomplete="new-password"
          disabled={busy}
          bind:value={confirmation}
          oninput={() => (confirmationProblem = undefined)}
        />
      {/snippet}
    </Field>

    <div class="actions">
      <button type="button" class="quiet" disabled={busy} onclick={() => onback(normalizeUsernameInput(username))}>
        Back
      </button>
      <button type="submit" class="primary" disabled={busy}>
        {busy ? "Resetting…" : "Reset password"}
      </button>
    </div>
  </form>
</section>

<style>
  .key-input {
    resize: none;
  }
</style>
