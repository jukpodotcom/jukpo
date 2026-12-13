<svelte:options namespace="svg" />

<!-- The official Jukpo fountain-pen nib (jukpodotcom/jukpo-brand); geometry lives in brand-mark.ts. -->
<script lang="ts">
  import { NIB_GEOMETRY } from "../brand-mark";

  let {
    strokeWidth = NIB_GEOMETRY.strokeWidth,
    holeRadius = NIB_GEOMETRY.hole.r,
    slitWidth = NIB_GEOMETRY.slitWidth,
  }: { strokeWidth?: number; holeRadius?: number; slitWidth?: number } = $props();
</script>

<path
  d={NIB_GEOMETRY.path}
  fill="var(--nib-fill)"
  stroke="var(--nib-gold)"
  stroke-width={strokeWidth}
  stroke-linejoin="round"
/>
<circle cx={NIB_GEOMETRY.hole.cx} cy={NIB_GEOMETRY.hole.cy} r={holeRadius} fill="var(--nib-gold)" />
<rect
  x={-slitWidth / 2}
  y={NIB_GEOMETRY.slit.y}
  width={slitWidth}
  height={NIB_GEOMETRY.slit.height}
  fill="var(--nib-gold)"
/>
