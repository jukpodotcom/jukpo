<script lang="ts">
  import Mark from "./Mark.svelte";

  let { step, count }: { step: number; count: number } = $props();
</script>

<div class="steps-header">
  <Mark />
  <span class="step-label">Step {step} of {count}</span>
</div>
<div class="progress" style={`grid-template-columns: repeat(${count}, 1fr)`} aria-hidden="true">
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

  .step-label {
    font-size: 12px;
    color: var(--tx-3);
  }

  .progress {
    display: grid;
    gap: 6px;
    margin: 10px 0 20px;
  }

  .segment {
    height: 4px;
    border-radius: 2px;
    background: var(--bg-4);
  }

  .segment.done {
    background: var(--accent);
  }
</style>
