<!-- Touch bottom sheet asking for one name (new Space, new Folder, or Folder rename); submits the trimmed value. -->
<script lang="ts">
  let {
    title,
    label,
    confirm,
    initial = "",
    onsubmit,
    onclose,
  }: {
    title: string;
    label: string;
    confirm: string;
    initial?: string;
    onsubmit: (name: string) => void;
    onclose: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let value = $state(initial);
  const trimmed = $derived(value.trim());
  const canSubmit = $derived(trimmed.length > 0 && trimmed !== initial.trim());

  function focusInput(node: HTMLInputElement): void {
    node.focus();
    node.select();
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (!canSubmit) return;
    onsubmit(trimmed);
    onclose();
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
    }
  }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onclose}>
  <div
    class="sheet"
    role="dialog"
    aria-modal="true"
    aria-label={title}
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
  >
    <h2>{title}</h2>
    <form onsubmit={submit}>
      <div class="field">
        <label for="name-sheet-input">{label}</label>
        <input id="name-sheet-input" type="text" autocomplete="off" use:focusInput bind:value />
      </div>
      <div class="buttons">
        <button type="button" class="secondary" onclick={onclose}>Cancel</button>
        <button type="submit" class="primary" disabled={!canSubmit}>{confirm}</button>
      </div>
    </form>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: flex-end;
    padding-bottom: var(--keyboard-inset, 0px);
    background: rgb(16 14 12 / 0.45);
  }

  .sheet {
    width: 100%;
    padding: 20px max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
    background: var(--bg-2);
    border-top: 1px solid var(--bg-4);
    border-radius: 18px 18px 0 0;
    box-shadow: var(--dialog-shadow);
  }

  h2 {
    margin-bottom: 16px;
    font-size: 18px;
  }

  .field {
    margin-bottom: 16px;
  }

  input {
    background: var(--bg);
  }

  .buttons {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
</style>
