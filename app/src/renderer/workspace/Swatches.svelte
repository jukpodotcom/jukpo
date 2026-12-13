<!-- Flynt 9-hue radio swatch row for Space Look customization. -->
<script lang="ts">
  import { spaceColors, type SpaceColor } from "../../bridge";
  import Icon from "./Icon.svelte";

  let {
    chosen,
    label = "Color",
    onchoose,
  }: {
    chosen: SpaceColor;
    label?: string;
    onchoose: (color: SpaceColor) => void;
  } = $props();

  const labelOf = (color: SpaceColor): string => `${color[0]?.toUpperCase() ?? ""}${color.slice(1)}`;
</script>

<div class="swatches" role="radiogroup" aria-label={label}>
  {#each spaceColors as color (color)}
    <button
      type="button"
      class="swatch"
      role="radio"
      aria-checked={chosen === color}
      aria-label={labelOf(color)}
      title={labelOf(color)}
      data-accent={color}
      onclick={() => onchoose(color)}
    >
      {#if chosen === color}
        <Icon name="check" />
      {/if}
    </button>
  {/each}
</div>

<style>
  .swatches {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
  }

  .swatch {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    padding: 0;
    color: var(--on-accent);
    background: var(--accent);
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 12%, transparent);
    transition: transform 100ms ease;
  }

  .swatch:hover {
    background: var(--accent-hover);
    transform: scale(1.08);
  }

  .swatch[aria-checked="true"] {
    box-shadow:
      0 0 0 1.5px var(--bg-2),
      0 0 0 3px var(--accent);
  }

  .swatch :global(svg) {
    width: 12px;
    height: 12px;
  }

  @media (pointer: coarse), (max-width: 520px) {
    .swatches {
      flex-wrap: wrap;
      justify-content: flex-start;
      gap: 4px;
    }

    .swatch {
      position: relative;
      width: 44px;
      height: 44px;
      background: transparent;
      box-shadow: none;
    }

    .swatch::before {
      content: "";
      position: absolute;
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background: var(--accent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 12%, transparent);
    }

    .swatch:hover {
      background: transparent;
      transform: none;
    }

    .swatch[aria-checked="true"] {
      box-shadow: none;
    }

    .swatch[aria-checked="true"]::before {
      box-shadow:
        0 0 0 2px var(--bg-2),
        0 0 0 4px var(--accent);
    }

    .swatch :global(svg) {
      position: relative;
      z-index: 1;
      width: 14px;
      height: 14px;
    }
  }
</style>
