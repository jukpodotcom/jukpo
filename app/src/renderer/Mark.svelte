<script lang="ts">
  import Nib from "./Nib.svelte";

  let { size = 24 }: { size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 128 128" fill="none" aria-hidden="true">
  <g transform="translate(65, 64) rotate(32) scale(1.18)">
    <Nib />
  </g>
</svg>
