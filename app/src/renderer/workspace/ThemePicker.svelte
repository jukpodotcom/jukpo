<!--
  Device-local appearance and reading controls: Appearance (Mode, Theme grid, custom Accent color pill, Interface text
  size) and Reading & Editor (Desktop Page width, editor-scoped text size, Desktop Editor bar, and Desktop startup tab
  restoration). Shared by Desktop and Mobile App Settings.
-->
<script lang="ts">
  import {
    normalizeAccent,
    PAGE_WIDTHS,
    TEXT_SIZES,
    THEMES,
    themeChoice,
    type ThemeScheme,
  } from "../theme-choice.svelte";
  import { modKeyLabel } from "../tooltip.svelte";
  import Icon from "./Icon.svelte";

  let { layout = "desktop" }: { layout?: "desktop" | "mobile" } = $props();

  const schemes: readonly { id: ThemeScheme; name: string }[] = [
    { id: "system", name: "System" },
    { id: "light", name: "Light" },
    { id: "dark", name: "Dark" },
  ];

  const current = $derived(themeChoice.current);
  const panes = $derived<readonly ("light" | "dark")[]>(
    current.scheme === "system" ? ["light", "dark"] : [current.scheme],
  );
  const activeTheme = $derived(THEMES.find((theme) => theme.id === current.theme) ?? THEMES[0]);
  const activeWidth = $derived(PAGE_WIDTHS.find((width) => width.id === current.pageWidth) ?? PAGE_WIDTHS[0]);
  const activeInterfaceSize = $derived(TEXT_SIZES.find((size) => size.id === current.interfaceSize) ?? TEXT_SIZES[1]);
  const activeEditorSize = $derived(TEXT_SIZES.find((size) => size.id === current.editorSize) ?? TEXT_SIZES[1]);
  const editorBarShortcut = modKeyLabel() === "⌘" ? "⌘⇧T" : "Ctrl+Shift+T";

  let accentOpen = $state(false);
  let hexDraft = $state("");
  let accentControlEl = $state<HTMLDivElement>();
  let dotEl = $state<HTMLSpanElement>();

  function computedDotHex(): string {
    if (dotEl === undefined) return "#d59c3a";
    const bg = getComputedStyle(dotEl).backgroundColor;
    const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(bg);
    if (match === null) return "#d59c3a";
    const hex = [match[1], match[2], match[3]]
      .map((n) => Number(n).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
    return `#${hex}`;
  }

  const pickerHex = $derived(
    current.accent === "default" ? computedDotHex().toLowerCase() : current.accent.toLowerCase(),
  );

  function toggleAccentPopover(): void {
    accentOpen = !accentOpen;
    if (accentOpen) {
      hexDraft = current.accent === "default" ? computedDotHex() : current.accent;
    }
  }

  function applyColor(raw: string): void {
    const normalized = normalizeAccent(raw);
    if (normalized !== "default") {
      hexDraft = normalized;
      themeChoice.choose({ accent: normalized });
    }
  }

  function onHexInput(event: Event): void {
    if (!(event.currentTarget instanceof HTMLInputElement)) return;
    const next = event.currentTarget.value.trim();
    hexDraft = next;
    const prefixed = next.startsWith("#") ? next : `#${next}`;
    const normalized = normalizeAccent(prefixed);
    if (normalized !== "default" && prefixed.length === 7) {
      themeChoice.choose({ accent: normalized });
    }
  }

  function onHexKeydown(event: KeyboardEvent): void {
    if (event.key === "Enter") {
      event.preventDefault();
      const prefixed = hexDraft.startsWith("#") ? hexDraft : `#${hexDraft}`;
      applyColor(prefixed);
      accentOpen = false;
    }
  }

  function resetAccent(): void {
    themeChoice.choose({ accent: "default" });
    hexDraft = "";
    accentOpen = false;
  }

  $effect(() => {
    if (!accentOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && accentControlEl?.contains(event.target)) return;
      accentOpen = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      accentOpen = false;
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  });

  function versionsOf(theme: (typeof THEMES)[number]): string {
    if (current.scheme === "light") return theme.light;
    if (current.scheme === "dark") return theme.dark;
    return `${theme.light} · ${theme.dark}`;
  }
</script>

<div class="picker" class:mobile={layout === "mobile"}>
  <section class="section" aria-label="Appearance">
    <div class="section-label">Appearance</div>

    <div class="row">
      <div class="row-copy">
        <div class="row-title">Mode</div>
        <div class="row-hint">Choose your interface brightness</div>
      </div>
      <fieldset class="track" aria-label="Mode">
        {#each schemes as scheme (scheme.id)}
          <label class="pill" class:active={current.scheme === scheme.id}>
            <input
              class="sr-only"
              type="radio"
              name="theme-scheme"
              value={scheme.id}
              checked={current.scheme === scheme.id}
              onchange={() => themeChoice.choose({ scheme: scheme.id })}
            />
            {#if scheme.id === "system"}
              <svg class="pill-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <rect x="2" y="3" width="20" height="14" rx="2" />
                <path d="M8 21h8m-4-4v4" />
              </svg>
            {:else if scheme.id === "light"}
              <svg class="pill-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M2 12h2m16 0h2" />
                <path d="M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41" />
              </svg>
            {:else}
              <svg class="pill-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
              </svg>
            {/if}
            <span>{scheme.name}</span>
          </label>
        {/each}
      </fieldset>
    </div>

    <div class="block">
      <div class="block-head">
        <span class="row-title">Theme</span>
        <span class="active-label">{activeTheme.name} · {versionsOf(activeTheme)}</span>
      </div>
      <fieldset class="themes" aria-label="Theme">
        {#each THEMES as theme (theme.id)}
          {@const chosen = current.theme === theme.id}
          <label class="theme" class:chosen>
            <input
              class="sr-only"
              type="radio"
              name="theme"
              value={theme.id}
              checked={chosen}
              onchange={() => themeChoice.choose({ theme: theme.id })}
            />
            <span class="preview" aria-hidden="true">
              {#each panes as pane (pane)}
                <span class="pane" data-theme={theme.id} data-scheme={pane}>
                  <span class="rail"></span>
                  <span class="page">
                    <span class="line strong"></span>
                    <span class="line"></span>
                    <span class="line code"><span class="keyword"></span><span class="string"></span></span>
                    <span class="dot"></span>
                  </span>
                </span>
              {/each}
              <span class="check-badge"><Icon name="check" /></span>
            </span>
            <span class="name">{theme.name}</span>
            <span class="versions">{versionsOf(theme)}</span>
          </label>
        {/each}
      </fieldset>
    </div>

    <div class="row">
      <div class="row-copy">
        <div class="row-title">Accent color</div>
        <div class="row-hint">
          {current.accent === "default" ? "Following theme default" : "Custom accent color"}
        </div>
      </div>
      <div class="accent-control" bind:this={accentControlEl}>
        {#if current.accent !== "default"}
          <button type="button" class="accent-reset" onclick={resetAccent}>Reset</button>
        {/if}
        <button
          type="button"
          class="accent-trigger"
          aria-label="Accent color"
          aria-haspopup="dialog"
          aria-expanded={accentOpen}
          onclick={toggleAccentPopover}
        >
          <span class="accent-dot" bind:this={dotEl} aria-hidden="true"></span>
          <span class="accent-value" class:mono={current.accent !== "default"}>
            {current.accent === "default" ? "Theme default" : current.accent}
          </span>
        </button>

        {#if accentOpen}
          <div class="accent-popover" role="dialog" aria-label="Choose accent color">
            <div class="accent-popover-row">
              <label class="color-well-wrap" title="Open color picker">
                <input
                  class="color-well"
                  type="color"
                  aria-label="Pick accent color"
                  value={pickerHex}
                  oninput={(event) => applyColor(event.currentTarget.value)}
                />
              </label>
              <input
                class="hex-input"
                type="text"
                aria-label="Hex color"
                placeholder="#7AA2F7"
                maxlength="7"
                spellcheck="false"
                value={hexDraft}
                oninput={onHexInput}
                onkeydown={onHexKeydown}
              />
            </div>
            <div class="accent-popover-foot">
              <button
                type="button"
                class="accent-popover-reset"
                disabled={current.accent === "default"}
                onclick={resetAccent}
              >
                Reset to default
              </button>
              <button type="button" class="accent-popover-done" onclick={() => (accentOpen = false)}>Done</button>
            </div>
          </div>
        {/if}
      </div>
    </div>

    <div class="row">
      <div class="row-copy">
        <div class="row-title">Interface text size</div>
        <div class="row-hint">{activeInterfaceSize.hint}</div>
      </div>
      <fieldset class="track" aria-label="Interface text size">
        {#each TEXT_SIZES as size (size.id)}
          <label class="pill" class:active={current.interfaceSize === size.id}>
            <input
              class="sr-only"
              type="radio"
              name="interface-size"
              value={size.id}
              checked={current.interfaceSize === size.id}
              onchange={() => themeChoice.choose({ interfaceSize: size.id })}
            />
            <span class="aa {size.id}" aria-hidden="true">Aa</span>
            <span>{size.name}</span>
          </label>
        {/each}
      </fieldset>
    </div>
  </section>

  <hr class="divider" />

  <section class="section" aria-label="Reading & Editor">
    <div class="section-label">Reading &amp; Editor</div>

    {#if layout === "desktop"}
      <div class="row">
        <div class="row-copy">
          <div class="row-title">Page width</div>
          <div class="row-hint">{activeWidth.hint}</div>
        </div>
        <fieldset class="track" aria-label="Page width">
          {#each PAGE_WIDTHS as width (width.id)}
            <label class="pill" class:active={current.pageWidth === width.id}>
              <input
                class="sr-only"
                type="radio"
                name="page-width"
                value={width.id}
                checked={current.pageWidth === width.id}
                onchange={() => themeChoice.choose({ pageWidth: width.id })}
              />
              {#if width.id === "normal"}
                <svg class="pill-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path stroke-linecap="round" d="M7 6h10M7 12h10M7 18h10" />
                </svg>
              {:else if width.id === "wide"}
                <svg class="pill-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path stroke-linecap="round" d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              {:else}
                <svg class="pill-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path stroke-linecap="round" d="M2 6h20M2 12h20M2 18h20" />
                </svg>
              {/if}
              <span>{width.name}</span>
            </label>
          {/each}
        </fieldset>
      </div>
    {/if}

    <div class="row">
      <div class="row-copy">
        <div class="row-title">Editor text size</div>
        <div class="row-hint">{activeEditorSize.hint}</div>
      </div>
      <fieldset class="track" aria-label="Editor text size">
        {#each TEXT_SIZES as size (size.id)}
          <label class="pill" class:active={current.editorSize === size.id}>
            <input
              class="sr-only"
              type="radio"
              name="editor-size"
              value={size.id}
              checked={current.editorSize === size.id}
              onchange={() => themeChoice.choose({ editorSize: size.id })}
            />
            <span class="aa {size.id}" aria-hidden="true">Aa</span>
            <span>{size.name}</span>
          </label>
        {/each}
      </fieldset>
    </div>

    {#if layout === "desktop"}
      <div class="row">
        <div class="row-copy">
          <div class="row-title">Editor bar</div>
          <div class="row-hint">Formatting toolbar · {editorBarShortcut}</div>
        </div>
        <button
          type="button"
          class="switch"
          class:on={current.showEditorBar}
          role="switch"
          aria-checked={current.showEditorBar}
          aria-label="Editor bar"
          onclick={() => themeChoice.choose({ showEditorBar: !current.showEditorBar })}
        >
          <span class="switch-thumb" aria-hidden="true"></span>
        </button>
      </div>

      <div class="row">
        <div class="row-copy">
          <div class="row-title">Restore tabs on startup</div>
          <div class="row-hint">Reopen open tabs and split view</div>
        </div>
        <button
          type="button"
          class="switch"
          class:on={current.restoreLayoutOnStartup}
          role="switch"
          aria-checked={current.restoreLayoutOnStartup}
          aria-label="Restore tabs on startup"
          onclick={() => themeChoice.choose({ restoreLayoutOnStartup: !current.restoreLayoutOnStartup })}
        >
          <span class="switch-thumb" aria-hidden="true"></span>
        </button>
      </div>
    {/if}
  </section>
</div>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: 24px;
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .section-label {
    font-size: 1.1rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--tx-4);
  }

  .divider {
    margin: 0;
    border: 0;
    height: 1px;
    background: var(--bg-3);
  }

  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .picker.mobile .row {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .row-copy {
    min-width: 0;
  }

  .row-title {
    font-size: 1.35rem;
    font-weight: 500;
    color: var(--tx);
  }

  .row-hint {
    margin-top: 2px;
    font-size: 1.2rem;
    color: var(--tx-3);
  }

  .track {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    border-radius: 10px;
  }

  .picker.mobile .track {
    display: flex;
    background: var(--bg-2);
  }

  .pill {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 30px;
    padding: 0 11px;
    border-radius: 7px;
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    cursor: pointer;
    white-space: nowrap;
    user-select: none;
    transition:
      color 160ms ease,
      background-color 160ms ease,
      box-shadow 160ms ease;
  }

  .picker.mobile .pill {
    flex: 1;
    height: 40px;
    font-size: 1.35rem;
  }

  .pill:hover:not(.active) {
    color: var(--tx);
    background: color-mix(in srgb, var(--tx) 6%, transparent);
  }

  .pill.active {
    color: var(--tx);
    background: var(--bg-3);
    box-shadow:
      0 1px 3px color-mix(in srgb, #000 18%, transparent),
      0 0 0 1px var(--bg-4);
  }

  .pill-ico {
    width: 14px;
    height: 14px;
    opacity: 0.8;
    flex: none;
  }

  .aa {
    font-weight: 600;
    line-height: 1;
  }

  .aa.small {
    font-size: 10px;
    opacity: 0.72;
  }

  .aa.default {
    font-size: 13px;
    opacity: 0.88;
  }

  .aa.large {
    font-size: 16.5px;
  }

  .pill:has(:focus-visible),
  .theme:has(:focus-visible),
  .switch:focus-visible,
  .accent-trigger:focus-visible,
  .accent-reset:focus-visible,
  .color-well-wrap:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .switch {
    display: inline-flex;
    align-items: center;
    width: 38px;
    height: 22px;
    padding: 2px;
    border-radius: 999px;
    border: 1px solid var(--bg-4);
    background: var(--bg-3);
    cursor: pointer;
    flex: none;
    transition:
      background-color 140ms ease,
      border-color 140ms ease;
  }

  .switch:hover {
    border-color: var(--bg-5);
  }

  .switch.on {
    background: var(--accent);
    border-color: var(--accent);
  }

  .switch.on:hover {
    background: var(--accent-hover);
    border-color: var(--accent-hover);
  }

  .switch-thumb {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--tx-3);
    transition:
      transform 140ms ease,
      background-color 140ms ease;
  }

  .switch.on .switch-thumb {
    background: var(--on-accent);
    transform: translateX(16px);
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .block-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .active-label {
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--tx-3);
  }

  .accent-control {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex: none;
  }

  .picker.mobile .accent-control {
    width: 100%;
    justify-content: flex-end;
  }

  .accent-reset {
    padding: 5px 8px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--tx-3);
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
    transition:
      color 140ms ease,
      background-color 140ms ease;
  }

  .accent-reset:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .accent-trigger {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 5px 11px 5px 8px;
    border: 1px solid var(--bg-4);
    border-radius: 10px;
    background: var(--bg);
    color: var(--tx);
    font: inherit;
    font-size: 1.25rem;
    font-weight: 500;
    cursor: pointer;
    transition:
      border-color 140ms ease,
      background-color 140ms ease;
  }

  .picker.mobile .accent-trigger {
    min-height: 44px;
    padding: 6px 14px 6px 10px;
    background: var(--bg-2);
  }

  .accent-trigger:hover {
    border-color: var(--bg-5);
  }

  .accent-dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 16%, transparent);
    flex: none;
  }

  .accent-value.mono {
    font-family: var(--mono);
    font-size: 1.2rem;
  }

  .accent-popover {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 20;
    width: 224px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 12px;
    box-shadow: var(--dialog-shadow);
  }

  .accent-popover-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .color-well-wrap {
    position: relative;
    width: 34px;
    height: 34px;
    border-radius: 8px;
    background: var(--accent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 16%, transparent);
    flex: none;
    cursor: pointer;
  }

  .color-well {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    padding: 0;
    margin: 0;
    border: 0;
    opacity: 0;
    cursor: pointer;
  }

  .hex-input {
    flex: 1;
    min-width: 0;
    height: 34px;
    padding: 0 10px;
    border: 1px solid var(--bg-4);
    border-radius: 8px;
    background: var(--bg);
    color: var(--tx);
    font-family: var(--mono);
    font-size: 1.25rem;
  }

  .hex-input:focus {
    outline: none;
    border-color: var(--accent);
  }

  .accent-popover-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--bg-3);
  }

  .accent-popover-reset,
  .accent-popover-done {
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
  }

  .accent-popover-reset {
    background: transparent;
    color: var(--tx-3);
  }

  .accent-popover-reset:hover:not(:disabled) {
    color: var(--tx);
    background: var(--bg-3);
  }

  .accent-popover-reset:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .accent-popover-done {
    background: var(--bg-3);
    color: var(--tx);
  }

  .accent-popover-done:hover {
    background: var(--bg-4);
  }

  .themes {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
  }

  .picker.mobile .themes {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .theme {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px;
    background: var(--bg);
    border: 1.5px solid var(--bg-4);
    border-radius: 12px;
    cursor: pointer;
    transition:
      border-color 180ms ease,
      box-shadow 180ms ease,
      transform 160ms ease;
  }

  .picker.mobile .theme {
    background: var(--bg-2);
  }

  .theme:hover {
    border-color: var(--bg-5);
    transform: translateY(-1px);
  }

  .picker.mobile .theme:hover {
    transform: none;
  }

  .theme.chosen {
    border-color: var(--accent);
    box-shadow:
      0 0 0 1px var(--accent),
      0 6px 16px -6px color-mix(in srgb, var(--accent) 35%, transparent);
  }

  .preview {
    position: relative;
    display: flex;
    height: 54px;
    margin-bottom: 6px;
    overflow: hidden;
    border-radius: 8px;
    border: 1px solid var(--bg-4);
  }

  .pane {
    display: flex;
    flex: 1;
    background: var(--bg);
  }

  .rail {
    width: 26%;
    background: var(--bg-2);
    border-right: 1px solid var(--bg-3);
  }

  .page {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 4px;
    padding: 8px 7px;
  }

  .line {
    height: 3.5px;
    width: 80%;
    border-radius: 999px;
    background: var(--tx-4);
  }

  .line.strong {
    height: 4.5px;
    width: 58%;
    background: var(--tx);
  }

  .line.code {
    display: flex;
    gap: 3px;
    background: none;
  }

  .keyword,
  .string {
    border-radius: 999px;
  }

  .keyword {
    width: 32%;
    background: var(--code-keyword);
  }

  .string {
    width: 44%;
    background: var(--code-string);
  }

  .dot {
    position: absolute;
    right: 6px;
    bottom: 6px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
  }

  .check-badge {
    position: absolute;
    top: 5px;
    right: 5px;
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--on-accent);
    opacity: 0;
    transform: scale(0.75);
    transition:
      opacity 160ms ease,
      transform 160ms ease;
  }

  .check-badge :global(svg) {
    width: 10px;
    height: 10px;
  }

  .theme.chosen .check-badge {
    opacity: 1;
    transform: scale(1);
  }

  .name,
  .versions {
    padding: 0 2px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    font-size: 1.25rem;
    font-weight: 500;
    line-height: 1.25;
    color: var(--tx);
  }

  .versions {
    font-size: 1.1rem;
    line-height: 1.25;
    color: var(--tx-4);
  }
</style>
