<!-- Unified modal dialog for editing a Space's name, color, and badge (Icon, Emoji, or Letter). -->
<script lang="ts">
  import {
    formatLetterIcon,
    initialOf,
    isEmojiIcon,
    parseLetterIcon,
    type SpaceLookChange,
    type SpaceSummary,
  } from "../../bridge";
  import Icon from "./Icon.svelte";
  import IconGrid from "./IconGrid.svelte";
  import SpaceTile from "./SpaceTile.svelte";
  import Swatches from "./Swatches.svelte";

  type BadgeMode = "icon" | "emoji" | "letter";

  let {
    space,
    layout = "desktop",
    onsave,
    onclose,
  }: {
    space: SpaceSummary;
    layout?: "desktop" | "mobile";
    onsave: (change: SpaceLookChange) => void;
    onclose: () => void;
  } = $props();

  const initialMode = (value: string | null): BadgeMode =>
    value === null || parseLetterIcon(value) !== null ? "letter" : isEmojiIcon(value) ? "emoji" : "icon";

  // svelte-ignore state_referenced_locally
  let name = $state(space.name);
  // svelte-ignore state_referenced_locally
  let color = $state(space.color ?? "amber");
  // svelte-ignore state_referenced_locally
  let icon = $state<string | null>(space.icon);
  // svelte-ignore state_referenced_locally
  let mode = $state<BadgeMode>(initialMode(space.icon));
  // svelte-ignore state_referenced_locally
  let customMonogram = $state(space.icon !== null ? (parseLetterIcon(space.icon) ?? "") : "");
  const trimmedName = $derived(name.trim());
  const canSave = $derived(trimmedName.length > 0);
  const previewName = $derived(trimmedName.length > 0 ? trimmedName : space.name);
  const autoLetter = $derived(initialOf(previewName, "S"));
  const colorLabel = $derived(`${color[0]?.toUpperCase() ?? ""}${color.slice(1)}`);
  const isDefaultLook = $derived(color === "amber" && icon === null);

  function switchMode(next: BadgeMode): void {
    mode = next;
    if (next === "letter") {
      icon = formatLetterIcon(customMonogram);
    }
  }

  function updateMonogram(input: HTMLInputElement): void {
    const formatted = formatLetterIcon(input.value);
    icon = formatted;
    customMonogram = formatted !== null ? (parseLetterIcon(formatted) ?? "") : "";
    input.value = customMonogram;
  }

  function useAutoMonogram(): void {
    customMonogram = "";
    icon = null;
  }

  function resetLook(): void {
    color = "amber";
    customMonogram = "";
    icon = null;
    mode = "letter";
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (!canSave) return;
    const change: SpaceLookChange = {};
    if (trimmedName !== space.name) change.name = trimmedName;
    if (color !== (space.color ?? "amber")) change.color = color;
    if (icon !== space.icon) change.icon = icon;
    if (Object.keys(change).length > 0) {
      onsave(change);
    }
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
<div class="backdrop" class:mobile={layout === "mobile"} onclick={onclose}>
  <div
    class="dialog"
    class:mobile={layout === "mobile"}
    role="dialog"
    aria-modal="true"
    aria-label="Edit {space.name}"
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
  >
    <header class="head">
      <h2>Edit space</h2>
      <button type="button" class="close-btn" aria-label="Close" onclick={onclose}>
        <Icon name="close" />
      </button>
    </header>

    <form class="form" onsubmit={submit}>
      <div class="body">
        <div class="section">
          <label class="section-label" for="edit-space-name">Space name</label>
          <div class="identity">
            <SpaceTile name={previewName} {color} {icon} size={32} />
            <!-- svelte-ignore a11y_autofocus -->
            <input
              id="edit-space-name"
              class="name-input"
              type="text"
              autofocus
              autocomplete="off"
              placeholder="Space name"
              bind:value={name}
            />
          </div>
        </div>

        <div class="section">
          <div class="section-row">
            <span class="section-label">Color</span>
            <span class="color-name">{colorLabel}</span>
          </div>
          <Swatches chosen={color} label="Space color" onchoose={(next) => (color = next)} />
        </div>

        <div class="section badge-section">
          <div class="section-row">
            <span class="section-label">Badge</span>
            <div class="segmented" role="tablist" aria-label="Badge type">
              <button
                type="button"
                role="tab"
                class="seg-btn"
                class:active={mode === "icon"}
                aria-selected={mode === "icon"}
                onclick={() => switchMode("icon")}
              >
                Icon
              </button>
              <button
                type="button"
                role="tab"
                class="seg-btn"
                class:active={mode === "emoji"}
                aria-selected={mode === "emoji"}
                onclick={() => switchMode("emoji")}
              >
                Emoji
              </button>
              <button
                type="button"
                role="tab"
                class="seg-btn"
                class:active={mode === "letter"}
                aria-selected={mode === "letter"}
                onclick={() => switchMode("letter")}
              >
                Letter
              </button>
            </div>
          </div>

          <div class="badge-panel">
            {#if mode === "letter"}
              <div class="monogram-panel">
                <div class="monogram-head">
                  <span class="monogram-glyph" aria-hidden="true">T</span>
                  <div class="monogram-copy">
                    <strong>Automatic monogram</strong>
                    <p>
                      Uses the first letter of your space name automatically. You can also set a custom 1–2 character
                      override below.
                    </p>
                  </div>
                </div>
                <div class="monogram-row">
                  <input
                    type="text"
                    class="monogram-input"
                    aria-label="Custom monogram"
                    maxlength="2"
                    placeholder={autoLetter}
                    value={customMonogram}
                    oninput={(event) => updateMonogram(event.currentTarget)}
                  />
                  <button
                    type="button"
                    class="secondary auto-btn"
                    disabled={customMonogram.length === 0}
                    onclick={useAutoMonogram}
                  >
                    Use auto
                  </button>
                </div>
              </div>
            {:else}
              <IconGrid
                current={icon}
                controlledTab={mode === "emoji" ? "emoji" : "lucide"}
                autofocus={false}
                {layout}
                onchoose={(picked) => (icon = picked)}
              />
            {/if}
          </div>
        </div>
      </div>

      <footer class="foot">
        <button type="button" class="quiet reset-btn" disabled={isDefaultLook} onclick={resetLook}>Reset</button>
        <div class="foot-right">
          <button type="button" class="quiet" onclick={onclose}>Cancel</button>
          <button type="submit" class="primary" disabled={!canSave}>Save</button>
        </div>
      </footer>
    </form>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding-bottom: var(--keyboard-inset, 0px);
    background: var(--modal-backdrop);
    backdrop-filter: blur(6px);
  }

  .dialog {
    display: flex;
    flex-direction: column;
    width: min(344px, 100% - 32px);
    max-height: calc(100dvh - 32px - var(--keyboard-inset, 0px));
    background: var(--bg-2);
    border-radius: 10px;
    overflow: hidden;
  }

  .form {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 14px 2px;
    flex: none;
  }

  .head h2 {
    font-size: 1.4rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .close-btn {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    margin-right: -4px;
    padding: 0;
    color: var(--tx-3);
    background: none;
    border-radius: 6px;
  }

  .close-btn:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 10px 14px 12px;
    overflow-y: auto;
    min-height: 0;
  }

  .identity {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .section-label {
    font-size: 1.15rem;
    font-weight: 500;
    color: var(--tx-3);
  }

  .name-input {
    flex: 1;
    min-width: 0;
    height: 32px;
    padding: 0 10px;
    font-size: 1.3rem;
    font-weight: 500;
    border-radius: 6px;
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .section-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .color-name {
    font-size: 1.15rem;
    color: var(--tx-4);
  }

  .segmented {
    display: inline-flex;
    padding: 2px;
    background: var(--bg-3);
    border-radius: 6px;
    gap: 2px;
  }

  .seg-btn {
    padding: 2px 8px;
    font-size: 1.15rem;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 5px;
  }

  .seg-btn:hover:not(.active) {
    color: var(--tx-2);
  }

  .seg-btn.active {
    color: var(--tx);
    background: var(--bg-4);
  }

  .badge-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    background: var(--bg-3);
    border-radius: 8px;
  }

  .monogram-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 2px;
  }

  .monogram-head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }

  .monogram-glyph {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    flex: none;
    font-family: Georgia, "Times New Roman", serif;
    font-size: 1.25rem;
    color: var(--tx-3);
    background: var(--bg-2);
    border-radius: 6px;
  }

  .monogram-copy {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .monogram-copy strong {
    font-size: 1.25rem;
    font-weight: 600;
    color: var(--tx);
  }

  .monogram-copy p {
    margin: 0;
    font-size: 1.15rem;
    line-height: 1.4;
    color: var(--tx-3);
  }

  .monogram-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .monogram-input {
    flex: 1;
    padding: 5px 8px;
    font-size: 1.25rem;
    font-weight: 500;
    background: var(--bg-2);
    border-radius: 6px;
  }

  .auto-btn {
    padding: 5px 9px;
    font-size: 1.2rem;
    background: var(--bg-2);
    border-radius: 6px;
    flex: none;
  }

  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 14px 12px;
    flex: none;
  }

  .foot :global(button) {
    padding: 5px 11px;
    font-size: 1.2rem;
    border-radius: 6px;
  }

  .foot-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .reset-btn {
    margin-left: -10px;
  }

  .reset-btn:disabled {
    color: var(--tx-5);
  }

  @media (pointer: coarse), (max-width: 520px) {
    .close-btn {
      width: 44px;
      height: 44px;
      margin: -10px;
    }

    .seg-btn {
      min-width: 44px;
      min-height: 44px;
      padding: 0 12px;
    }

    .auto-btn {
      min-width: 44px;
      min-height: 44px;
      padding: 0 12px;
    }

    .foot :global(button) {
      min-width: 44px;
      min-height: 44px;
      padding: 8px 14px;
    }
  }

  .backdrop.mobile {
    place-items: stretch;
    padding-bottom: 0;
    background: var(--bg);
    backdrop-filter: none;
  }

  .dialog.mobile {
    width: 100%;
    height: calc(100dvh - var(--keyboard-inset, 0px));
    max-height: none;
    background: var(--bg);
    border-radius: 0;
  }

  .dialog.mobile .form {
    flex: 1;
  }

  .dialog.mobile .head {
    min-height: calc(52px + env(safe-area-inset-top));
    padding: calc(env(safe-area-inset-top) + 4px) max(16px, env(safe-area-inset-right)) 8px
      max(16px, env(safe-area-inset-left));
    border-bottom: 1px solid var(--bg-3);
  }

  .dialog.mobile .head h2 {
    font-size: 1.7rem;
  }

  .dialog.mobile .body {
    flex: 1;
    gap: 16px;
    padding: 16px max(16px, env(safe-area-inset-right)) 16px max(16px, env(safe-area-inset-left));
  }

  .dialog.mobile .badge-section {
    flex: 1;
    min-height: 0;
  }

  .dialog.mobile .badge-panel {
    flex: 1;
    min-height: 0;
  }

  .dialog.mobile .name-input,
  .dialog.mobile .monogram-input {
    height: 44px;
    font-size: 1.6rem;
  }

  .dialog.mobile .foot {
    padding: 10px max(16px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom))
      max(16px, env(safe-area-inset-left));
    border-top: 1px solid var(--bg-3);
  }
</style>
