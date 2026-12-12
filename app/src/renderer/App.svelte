<script lang="ts">
  import { onMount } from "svelte";
  import { getBridge } from "#platform-bridge";

  let accountCount = $state<number | undefined>(undefined);
  let loadError = $state<string | undefined>(undefined);

  onMount(async () => {
    try {
      const bridge = await getBridge();
      const accounts = await bridge.accounts.list();
      accountCount = accounts.length;
    } catch (error: unknown) {
      loadError = error instanceof Error ? error.message : String(error);
    }
  });
</script>

<main>
  <h1>jukpo</h1>
  {#if loadError !== undefined}
    <p role="alert">{loadError}</p>
  {:else if accountCount !== undefined}
    <p>{accountCount} signed-in account{accountCount === 1 ? "" : "s"}</p>
  {/if}
</main>
