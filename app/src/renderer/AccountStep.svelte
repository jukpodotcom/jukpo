<script lang="ts">
  import { isUsername } from "@jukpo/core";
  import type { Availability } from "../bridge";
  import { newPasswordProblems, PASSWORD_HINT, waitWords } from "./credentials";
  import Field from "./Field.svelte";

  export type AccountDraft = {
    username: string;
    displayName: string;
    password: string;
    confirmation: string;
  };

  let {
    title,
    lead,
    draft = $bindable(),
    availability,
    onback,
    oncontinue,
  }: {
    title: string;
    lead: string;
    draft: AccountDraft;
    availability?: (username: string) => Promise<Availability>;
    onback: () => void;
    oncontinue: () => void;
  } = $props();

  let status = $state<Availability | "checking" | undefined>(undefined);
  let statusProblem = $state<string | undefined>(undefined);
  let usernameProblem = $state<string | undefined>(undefined);
  let passwordProblem = $state<string | undefined>(undefined);
  let confirmationProblem = $state<string | undefined>(undefined);
  let checkSeq = 0;

  $effect(() => {
    const candidate = draft.username;
    const seq = ++checkSeq;
    statusProblem = undefined;
    if (!isUsername(candidate)) {
      status = undefined;
      return;
    }
    if (availability === undefined) {
      status = { kind: "free" };
      return;
    }
    status = "checking";
    const check = availability;
    const timer = setTimeout(() => {
      void check(candidate)
        .then((result) => {
          if (seq !== checkSeq) return;
          status = result;
        })
        .catch((error: unknown) => {
          if (seq !== checkSeq) return;
          status = undefined;
          statusProblem = error instanceof Error ? error.message : String(error);
        });
    }, 250);
    return () => {
      checkSeq += 1;
      clearTimeout(timer);
    };
  });

  function formatHeldDate(epochMs: number): string {
    return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" }).format(new Date(epochMs));
  }

  const liveUsernameProblem = $derived.by(() => {
    if (usernameProblem !== undefined) return usernameProblem;
    if (statusProblem !== undefined) return statusProblem;
    if (status === undefined || status === "checking") return undefined;
    if (status.kind === "taken") return `@${draft.username} is taken. Try another.`;
    if (status.kind === "held") {
      return (
        `@${draft.username} belonged to someone removed from this server. ` +
        `It's held for them until ${formatHeldDate(status.until)}, so try another.`
      );
    }
    if (status.kind === "too-many-tries") return waitWords(status.seconds);
    if (status.kind === "unknown-invite" || status.kind === "closed-invite") {
      return "This invite no longer works. Go back and paste a new one.";
    }
    return undefined;
  });

  const usernameHint = $derived.by(() => {
    if (status === "checking") return "Checking availability…";
    if (isUsername(draft.username) && status !== undefined && status.kind === "free") {
      return `@${draft.username} is available. It can't be changed later.`;
    }
    return "It can't be changed later.";
  });

  function onUsernameInput(event: Event): void {
    if (!(event.currentTarget instanceof HTMLInputElement)) return;
    draft.username = event.currentTarget.value.toLowerCase();
    usernameProblem = undefined;
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    usernameProblem = undefined;
    passwordProblem = undefined;
    confirmationProblem = undefined;

    if (!isUsername(draft.username)) {
      usernameProblem = "Use 2 to 32 lowercase letters, numbers, - or _, starting with a letter.";
    }
    const pw = newPasswordProblems(draft.password, draft.confirmation);
    passwordProblem = pw.password;
    confirmationProblem = pw.confirmation;

    if (
      usernameProblem !== undefined ||
      liveUsernameProblem !== undefined ||
      passwordProblem !== undefined ||
      confirmationProblem !== undefined ||
      status === "checking"
    ) {
      return;
    }
    oncontinue();
  }
</script>

<h1>{title}</h1>
<p class="lead">{lead}</p>

<form onsubmit={submit} novalidate>
  <Field name="account-username" label="Username" hint={usernameHint} problem={liveUsernameProblem}>
    {#snippet children(attrs)}
      <input
        {...attrs}
        type="text"
        autocomplete="username"
        autocapitalize="off"
        spellcheck="false"
        placeholder="alex"
        value={draft.username}
        oninput={onUsernameInput}
      />
    {/snippet}
  </Field>

  <Field
    name="account-display-name"
    label="Display name (optional)"
    hint="The name people on this server see when they share a space with you or mention you."
  >
    {#snippet children(attrs)}
      <input {...attrs} type="text" autocomplete="name" placeholder="Your name" bind:value={draft.displayName} />
    {/snippet}
  </Field>

  <Field name="account-password" label="Password" hint={PASSWORD_HINT} problem={passwordProblem}>
    {#snippet children(attrs)}
      <input
        {...attrs}
        type="password"
        autocomplete="new-password"
        bind:value={draft.password}
        oninput={() => (passwordProblem = undefined)}
      />
    {/snippet}
  </Field>

  <Field name="account-confirm" label="Confirm password" problem={confirmationProblem}>
    {#snippet children(attrs)}
      <input
        {...attrs}
        type="password"
        autocomplete="new-password"
        bind:value={draft.confirmation}
        oninput={() => (confirmationProblem = undefined)}
      />
    {/snippet}
  </Field>

  <div class="actions">
    <button type="button" class="quiet" onclick={onback}>Back</button>
    <button type="submit" class="primary" disabled={status === "checking"}>
      {status === "checking" ? "Checking…" : "Continue"}
    </button>
  </div>
</form>
