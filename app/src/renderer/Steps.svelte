<script lang="ts">
  import Mark from "./Mark.svelte";

  let { step, count }: { step: number; count: number } = $props();
</script>

<div class="steps-header">
  <div class="brand-lockup">
    <div class="brand-tile">
      <Mark />
    </div>
    <div class="brand-text">
      <span class="brand-name">JUKPO</span>
      <span class="brand-sub">Step {step} of {count}</span>
    </div>
  </div>
</div>
<div class="progress" aria-hidden="true">
  {#each Array.from({ length: count }, (_, i) => i) as index (index)}
    <span class="segment" class:done={index < step}></span>
  {/each}
</div>

<style>
  .steps-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .progress {
    display: flex;
    gap: 4px;
    margin: 10px 0 14px;
  }

  .segment {
    flex: 1;
    height: 2px;
    border-radius: 1px;
    background: var(--bg-4);
  }

  .segment.done {
    background: var(--accent);
  }
</style>
