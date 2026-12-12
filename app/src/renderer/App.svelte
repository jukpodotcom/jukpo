<script lang="ts">
  import { onMount } from "svelte";
  import { getBridge } from "./bridge";

  let accountCount = $state<number | undefined>(undefined);

  onMount(async () => {
    const bridge = await getBridge();
    const accounts = await bridge.accounts.list();
    accountCount = accounts.length;
  });
</script>

<main>
  <h1>jukpo</h1>
  {#if accountCount !== undefined}
    <p>{accountCount} signed-in account{accountCount === 1 ? "" : "s"}</p>
  {/if}
</main>
