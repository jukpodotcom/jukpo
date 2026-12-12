<script lang="ts">
  import type { Account, Bridge } from "../bridge";
  import { newRecoveryWords } from "../client/recovery-words";
  import AccountStep, { type AccountDraft } from "./AccountStep.svelte";
  import { waitWords } from "./credentials";
  import Field from "./Field.svelte";
  import RecoveryKey from "./RecoveryKey.svelte";
  import Steps from "./Steps.svelte";

  let {
    bridge,
    origin,
    onback,
    ondone,
  }: {
    bridge: Bridge;
    origin: string;
    onback: () => void;
    ondone: (account: Account) => Promise<void>;
  } = $props();

  const host = $derived(new URL(origin).host);

  let step = $state<1 | 2 | 3 | 4>(1);
  let setupCode = $state("");
  let setupCodeProblem = $state<string | undefined>(undefined);
  let checkingCode = $state(false);
  let serverName = $state("");
  let serverNameProblem = $state<string | undefined>(undefined);
  let draft = $state<AccountDraft>({ username: "", displayName: "", password: "", confirmation: "" });
  const recoveryWords = newRecoveryWords();

  const normalizeSetupCode = (text: string) => text.replace(/[\s-]+/g, "").toUpperCase();

  async function submitSetupCode(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (checkingCode) return;
    setupCodeProblem = undefined;
    const normalized = normalizeSetupCode(setupCode);
    if (!/^[A-Z0-9]{8}$/.test(normalized)) {
      setupCodeProblem = "The code is 8 letters and numbers, like 7Q4K-M2XD.";
      return;
    }
    checkingCode = true;
    try {
      const check = await bridge.servers.checkSetupCode(origin, normalized);
      if (check.kind === "ok") {
        step = 2;
        return;
      }
      if (check.kind === "wrong-setup-code") {
        setupCodeProblem = "That setup code isn't right.";
        return;
      }
      setupCodeProblem = waitWords(check.seconds);
    } catch (error: unknown) {
      setupCodeProblem = error instanceof Error ? error.message : String(error);
    } finally {
      checkingCode = false;
    }
  }

  function submitServerName(event: SubmitEvent): void {
    event.preventDefault();
    serverNameProblem = undefined;
    if (serverName.trim() === "") {
      serverNameProblem = "Give your server a name.";
      return;
    }
    step = 3;
  }

  async function finishSetup(): Promise<void> {
    const result = await bridge.servers.setUp(origin, {
      setupCode: normalizeSetupCode(setupCode),
      serverName: serverName.trim(),
      admin: {
        username: draft.username,
        displayName: draft.displayName.trim() || draft.username,
        password: draft.password,
        recoveryKey: recoveryWords,
      },
    });
    if (result.kind === "ok") {
      await ondone(result.account);
      return;
    }
    if (result.kind === "wrong-setup-code") {
      setupCodeProblem = "That setup code isn't right.";
      step = 1;
      return;
    }
    throw new Error(waitWords(result.seconds));
  }
</script>

<section class="card">
  <Steps {step} count={4} />

  {#if step === 1}
    <h1>Set up your server</h1>
    <p class="lead">
      {host} isn't set up yet. Enter the one-time setup code printed by your server when it started.
    </p>

    <form onsubmit={submitSetupCode} novalidate>
      <Field
        name="setup-code"
        label="Setup code"
        hint="8 letters and numbers. Dashes and spaces are fine."
        problem={setupCodeProblem}
      >
        {#snippet children(attrs)}
          <input
            {...attrs}
            class="mono"
            type="text"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            placeholder="7Q4K-M2XD"
            disabled={checkingCode}
            bind:value={setupCode}
            oninput={() => (setupCodeProblem = undefined)}
          />
        {/snippet}
      </Field>

      <div class="actions">
        <button type="button" class="quiet" disabled={checkingCode} onclick={onback}>Back</button>
        <button type="submit" class="primary" disabled={checkingCode || setupCode.trim() === ""}>
          {checkingCode ? "Checking…" : "Continue"}
        </button>
      </div>
    </form>
  {:else if step === 2}
    <h1>Name your server</h1>
    <p class="lead">Pick a name for {host}.</p>

    <form onsubmit={submitServerName} novalidate>
      <Field
        name="server-name"
        label="Server name"
        hint="Shown in invites and in the app. You can change it later."
        problem={serverNameProblem}
      >
        {#snippet children(attrs)}
          <input
            {...attrs}
            type="text"
            placeholder="Home"
            bind:value={serverName}
            oninput={() => (serverNameProblem = undefined)}
          />
        {/snippet}
      </Field>

      <div class="actions">
        <button type="button" class="quiet" onclick={() => (step = 1)}>Back</button>
        <button type="submit" class="primary">Continue</button>
      </div>
    </form>
  {:else if step === 3}
    <AccountStep
      title="Create your admin account"
      lead={`You'll be the first admin on ${serverName.trim()}.`}
      bind:draft
      onback={() => (step = 2)}
      oncontinue={() => (step = 4)}
    />
  {:else}
    <RecoveryKey words={recoveryWords} onback={() => (step = 3)} onfinish={finishSetup} />
  {/if}
</section>
