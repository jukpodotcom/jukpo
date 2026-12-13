<script lang="ts">
  import { MARK_POSE } from "../brand-mark";
  import Nib from "./Nib.svelte";

  let { size = 24 }: { size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 128 128" fill="none" aria-hidden="true">
  <g transform="translate({MARK_POSE.x}, {MARK_POSE.y}) rotate({MARK_POSE.rotate}) scale({MARK_POSE.scale})">
    <Nib />
  </g>
</svg>
