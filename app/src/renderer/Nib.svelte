<svelte:options namespace="svg" />

<!-- Single source of truth for the official Jukpo fountain-pen nib geometry (jukpodotcom/jukpo-brand). -->
<script lang="ts">
  let {
    strokeWidth = 5.2,
    holeRadius = 7,
    slitWidth = 5.2,
  }: { strokeWidth?: number; holeRadius?: number; slitWidth?: number } = $props();
</script>

<path
  d="M-18 -34H18L31 -8C32.5 -5 32.2 -1.2 30 1.4L0 42L-30 1.4C-32.2 -1.2 -32.5 -5 -31 -8L-18 -34Z"
  fill="var(--nib-fill)"
  stroke="var(--nib-gold)"
  stroke-width={strokeWidth}
  stroke-linejoin="round"
/>
<circle cx="0" cy="-2" r={holeRadius} fill="var(--nib-gold)" />
<rect x={-slitWidth / 2} y="3" width={slitWidth} height="39" fill="var(--nib-gold)" />
