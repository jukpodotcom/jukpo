<!--
  Lets the person pick this device's theme family and whether it is light, dark, or follows the system, from small
  previews drawn in each theme's own colours, so a card shows what the app will look like. Shared by Desktop and
  Mobile Settings.
-->
<script lang="ts">
  import { THEMES, themeChoice, type ThemeScheme } from "../theme-choice.svelte";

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

<div class="picker">
  <fieldset class="schemes">
    <legend class="label">Mode</legend>
    {#each schemes as scheme (scheme.id)}
      <label class="scheme" class:chosen={current.scheme === scheme.id}>
        <input
          class="sr-only"
          type="radio"
          name="theme-scheme"
          value={scheme.id}
          checked={current.scheme === scheme.id}
          onchange={() => themeChoice.choose({ theme: current.theme, scheme: scheme.id })}
        />
        {scheme.name}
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
          onchange={() => themeChoice.choose({ theme: theme.id, scheme: current.scheme })}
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

  .schemes {
    display: flex;
  }

  .schemes .label {
    float: left;
    width: 100%;
  }

  .scheme {
    flex: 1;
    padding: 7px 12px;
    text-align: center;
    font-size: 13px;
    color: var(--tx-2);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    cursor: pointer;
  }

  .scheme + .scheme {
    border-left: 0;
  }

  .scheme:first-of-type {
    border-radius: 8px 0 0 8px;
  }

  .scheme:last-of-type {
    border-radius: 0 8px 8px 0;
  }

  .scheme.chosen {
    font-weight: 600;
    color: var(--tx);
    background: var(--bg-4);
  }

  .scheme:has(:focus-visible),
  .theme:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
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
