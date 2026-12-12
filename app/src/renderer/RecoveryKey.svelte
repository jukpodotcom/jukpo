<script lang="ts">
  import { tick } from "svelte";

  let {
    words,
    onback,
    onfinish,
  }: {
    words: readonly string[];
    onback: () => void;
    onfinish: () => Promise<void>;
  } = $props();

  let confirming = $state(false);
  let copied = $state(false);
  let copyError = $state<string | undefined>(undefined);
  let positions = $state<number[]>([]);
  let answers = $state<string[]>(["", "", ""]);
  let busy = $state(false);
  let submitError = $state<string | undefined>(undefined);
  let firstInput = $state<HTMLInputElement | undefined>(undefined);

  const allMatched = $derived(
    positions.length === 3 &&
      positions.every((position, index) => {
        const expected = words[position - 1];
        const typed = answers[index]?.trim().toLowerCase();
        return expected !== undefined && typed === expected.toLowerCase();
      }),
  );

  const allFilled = $derived(answers.every((value) => value.trim() !== ""));

  function pickPositions(count: number, total: number): number[] {
    const pool = Array.from({ length: total }, (_, index) => index + 1);
    const picked: number[] = [];
    const random = new Uint32Array(count);
    crypto.getRandomValues(random);
    for (let i = 0; i < count && pool.length > 0; i++) {
      const pick = random[i] ?? 0;
      const [position] = pool.splice(pick % pool.length, 1);
      if (position !== undefined) picked.push(position);
    }
    return picked.sort((a, b) => a - b);
  }

  async function copyWords(): Promise<void> {
    copyError = undefined;
    try {
      await navigator.clipboard.writeText(words.join(" "));
      copied = true;
    } catch {
      copyError = "Couldn't copy. Write the words down instead.";
    }
  }

  async function startConfirm(): Promise<void> {
    positions = pickPositions(3, words.length);
    answers = ["", "", ""];
    submitError = undefined;
    confirming = true;
    await tick();
    firstInput?.focus();
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!allMatched || busy) return;
    busy = true;
    submitError = undefined;
    try {
      await onfinish();
    } catch (error: unknown) {
      submitError = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }
</script>

{#if !confirming}
  <h1>Save your recovery key</h1>
  <p class="lead">
    These 12 words are shown only once. Save them somewhere safe in case you ever forget your password.
  </p>

  <ol class="words mono" aria-label="Recovery key">
    {#each words as word, index (index)}
      <li><span class="num">{index + 1}.</span> {word}</li>
    {/each}
  </ol>

  <div class="copy-row">
    <button type="button" class="secondary" onclick={copyWords}>
      {copied ? "Copied" : "Copy"}
    </button>
    {#if copyError !== undefined}
      <span class="problem" role="alert">{copyError}</span>
    {/if}
  </div>

  <p class="warning">
    If you lose your password and this key, your notes are gone. Nobody can recover them, not even your server's admin.
  </p>

  <div class="actions">
    <button type="button" class="quiet" onclick={onback}>Back</button>
    <button type="button" class="primary" onclick={startConfirm}>I saved my recovery key</button>
  </div>
{:else}
  <h1>Confirm your recovery key</h1>
  <p class="lead">
    Type words {positions[0]}, {positions[1]} and {positions[2]} to make sure you saved them.
  </p>

  <form onsubmit={submit} novalidate>
    <div class="confirm-grid">
      {#each positions as position, index (position)}
        <div class="field">
          <label for={`word-${position}`}>Word {position}</label>
          {#if index === 0}
            <input
              id={`word-${position}`}
              bind:this={firstInput}
              class="mono"
              type="text"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              disabled={busy}
              bind:value={answers[index]}
            />
          {:else}
            <input
              id={`word-${position}`}
              class="mono"
              type="text"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              disabled={busy}
              bind:value={answers[index]}
            />
          {/if}
        </div>
      {/each}
    </div>

    {#if submitError !== undefined}
      <p class="problem" role="alert">{submitError}</p>
    {:else if allFilled && !allMatched}
      <p class="problem" role="alert">One or more words don't match your recovery key.</p>
    {/if}

    <div class="actions">
      <button type="button" class="quiet" disabled={busy} onclick={() => (confirming = false)}>
        Show words again
      </button>
      <button type="submit" class="primary" disabled={!allMatched || busy}>
        {busy ? "Finishing…" : "Finish"}
      </button>
    </div>
  </form>
{/if}

<style>
  .words {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px 12px;
    list-style: none;
    padding: 14px 16px;
    margin: 0 0 14px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 8px;
    color: var(--tx);
  }

  .num {
    color: var(--tx-4);
    user-select: none;
  }

  .copy-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .confirm-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }

  @media (max-width: 520px) {
    .words {
      background: var(--bg-2);
    }
  }

  @media (max-width: 440px) {
    .words {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .confirm-grid {
      grid-template-columns: 1fr;
      gap: 0;
    }
  }
</style>
