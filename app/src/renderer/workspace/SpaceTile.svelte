<!-- Space tile rendering its chosen Look color and Icon, custom 1-2 char monogram, or automatic initial letter. -->
<script lang="ts">
  import { initialOf, isEmojiIcon, parseLetterIcon, type SpaceColor } from "../../bridge";
  import { lucideIconOf } from "../icon-catalog";
  import Icon from "./Icon.svelte";

  let {
    name,
    color,
    icon,
    size = 24,
  }: {
    name: string;
    color: SpaceColor | null;
    icon: string | null;
    size?: number;
  } = $props();

  const customMonogram = $derived(icon !== null ? parseLetterIcon(icon) : null);
  const drawnIcon = $derived(
    customMonogram === null && icon !== null && (isEmojiIcon(icon) || lucideIconOf(icon) !== undefined) ? icon : null,
  );
  const monogram = $derived(customMonogram ?? initialOf(name, "S"));
  const isTwoChar = $derived(customMonogram !== null && [...new Intl.Segmenter().segment(customMonogram)].length > 1);
</script>

<span
  class="tile"
  class:two-char={isTwoChar}
  aria-hidden="true"
  data-accent={color ?? "amber"}
  style:--tile-size="{size}px"
>
  {#if drawnIcon !== null}
    <Icon name="shapes" icon={drawnIcon} />
  {:else}
    <span class="letter">{monogram}</span>
  {/if}
</span>

<style>
  .tile {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--tile-size);
    height: var(--tile-size);
    font-size: calc(var(--tile-size) * 0.5);
    font-weight: 700;
    line-height: 1;
    color: var(--on-accent);
    background: var(--accent);
    border-radius: calc(var(--tile-size) * 0.27);
  }

  .tile.two-char {
    font-size: calc(var(--tile-size) * 0.38);
    letter-spacing: -0.03em;
  }

  .letter {
    text-box: trim-both cap alphabetic;
  }

  .tile :global(svg) {
    display: block;
    width: calc(var(--tile-size) * 0.62);
    height: calc(var(--tile-size) * 0.62);
  }
</style>
