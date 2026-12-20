<!--
  Device-local appearance and reading controls: Mode, Theme, Accent color, Desktop Page width, and editor-scoped text
  size. Shared by Desktop and Mobile App Settings.
-->
<script lang="ts">
  import { ACCENTS, EDITOR_SIZES, PAGE_WIDTHS, THEMES, themeChoice, type ThemeScheme } from "../theme-choice.svelte";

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

  function versionsOf(theme: (typeof THEMES)[number]): string {
    if (current.scheme === "light") return theme.light;
    if (current.scheme === "dark") return theme.dark;
    return `${theme.light} · ${theme.dark}`;
  }
</script>

<div class="picker" class:mobile={layout === "mobile"}>
  <fieldset class="segmented">
    <legend class="label">Mode</legend>
    {#each schemes as scheme (scheme.id)}
      <label class="segment" class:chosen={current.scheme === scheme.id}>
        <input
          class="sr-only"
          type="radio"
          name="theme-scheme"
          value={scheme.id}
          checked={current.scheme === scheme.id}
          onchange={() => themeChoice.choose({ scheme: scheme.id })}
        />
        {scheme.name}
      </label>
    {/each}
  </fieldset>

  <fieldset class="accents">
    <legend class="label">Accent</legend>
    <div class="swatch-row">
      {#each ACCENTS as accent (accent.id)}
        <label class="accent-opt" class:chosen={current.accent === accent.id} title={accent.name}>
          <input
            class="sr-only"
            type="radio"
            name="theme-accent"
            value={accent.id}
            checked={current.accent === accent.id}
            onchange={() => themeChoice.choose({ accent: accent.id })}
          />
          {#if accent.swatch === undefined}
            <span class="swatch auto" aria-hidden="true"></span>
            <span class="sr-only">{accent.name}</span>
          {:else}
            <span class="swatch" style:background={accent.swatch} aria-hidden="true"></span>
            <span class="sr-only">{accent.name}</span>
          {/if}
        </label>
      {/each}
    </div>
  </fieldset>

  {#if layout === "desktop"}
    <fieldset class="segmented">
      <legend class="label">Page width</legend>
      {#each PAGE_WIDTHS as width (width.id)}
        <label class="segment" class:chosen={current.pageWidth === width.id}>
          <input
            class="sr-only"
            type="radio"
            name="page-width"
            value={width.id}
            checked={current.pageWidth === width.id}
            onchange={() => themeChoice.choose({ pageWidth: width.id })}
          />
          {width.name}
        </label>
      {/each}
    </fieldset>
  {/if}

  <fieldset class="segmented">
    <legend class="label">Editor text size</legend>
    {#each EDITOR_SIZES as size (size.id)}
      <label class="segment" class:chosen={current.editorSize === size.id}>
        <input
          class="sr-only"
          type="radio"
          name="editor-size"
          value={size.id}
          checked={current.editorSize === size.id}
          onchange={() => themeChoice.choose({ editorSize: size.id })}
        />
        {size.name}
      </label>
    {/each}
  </fieldset>

  <fieldset class="themes">
    <legend class="label">Theme</legend>
    {#each THEMES as theme (theme.id)}
      <label class="theme" class:chosen={current.theme === theme.id}>
        <input
          class="sr-only"
          type="radio"
          name="theme"
          value={theme.id}
          checked={current.theme === theme.id}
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
        </span>
        <span class="name">{theme.name}</span>
        <span class="versions">{versionsOf(theme)}</span>
      </label>
    {/each}
  </fieldset>
</div>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .label {
    margin-bottom: 8px;
    padding: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--tx-3);
  }

  .segmented {
    display: flex;
  }

  .segmented .label {
    float: left;
    width: 100%;
  }

  .segment {
    flex: 1;
    padding: 7px 12px;
    text-align: center;
    font-size: 13px;
    color: var(--tx-2);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    cursor: pointer;
  }

  .picker.mobile .segment {
    display: grid;
    place-items: center;
    min-height: 44px;
    font-size: 14px;
  }

  .segment + .segment {
    border-left: 0;
  }

  .segment:first-of-type {
    border-radius: 8px 0 0 8px;
  }

  .segment:last-of-type {
    border-radius: 0 8px 8px 0;
  }

  .segment.chosen {
    font-weight: 600;
    color: var(--tx);
    background: var(--bg-4);
  }

  .segment:has(:focus-visible),
  .accent-opt:has(:focus-visible),
  .theme:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .swatch-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .accent-opt {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 1.5px solid transparent;
    border-radius: 50%;
    cursor: pointer;
  }

  .picker.mobile .accent-opt {
    width: 44px;
    height: 44px;
  }

  .accent-opt.chosen {
    border-color: var(--tx);
  }

  .swatch {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 1px solid color-mix(in srgb, var(--tx) 15%, transparent);
  }

  .swatch.auto {
    background: conic-gradient(from 45deg, var(--tx-3) 0 180deg, var(--bg-4) 180deg 360deg);
  }

  .themes {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
    gap: 12px;
  }

  .themes .label {
    grid-column: 1 / -1;
    margin-bottom: 0;
  }

  .theme {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px;
    border: 1px solid var(--bg-4);
    border-radius: 10px;
    cursor: pointer;
  }

  .theme:hover {
    border-color: var(--bg-5);
  }

  .theme.chosen {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }

  .preview {
    display: flex;
    height: 64px;
    margin-bottom: 4px;
    overflow: hidden;
    border-radius: 6px;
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
    gap: 5px;
    padding: 10px 8px;
  }

  .line {
    height: 4px;
    width: 80%;
    border-radius: 2px;
    background: var(--tx-4);
  }

  .line.strong {
    width: 55%;
    background: var(--tx);
  }

  .line.code {
    display: flex;
    gap: 3px;
    background: none;
  }

  .keyword,
  .string {
    border-radius: 2px;
  }

  .keyword {
    width: 30%;
    background: var(--code-keyword);
  }

  .string {
    width: 45%;
    background: var(--code-string);
  }

  .dot {
    position: absolute;
    right: 8px;
    bottom: 8px;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--accent);
  }

  .name,
  .versions {
    padding: 0 2px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    font-size: 12px;
    color: var(--tx-2);
  }

  .theme.chosen .name {
    font-weight: 600;
    color: var(--tx);
  }

  .versions {
    font-size: 11px;
    color: var(--tx-4);
  }
</style>
