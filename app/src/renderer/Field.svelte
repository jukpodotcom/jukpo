<script lang="ts">
  import type { Snippet } from "svelte";

  type FieldInputAttrs = {
    id: string;
    "aria-describedby": string | undefined;
    "aria-invalid": boolean | undefined;
  };

  let {
    name,
    label,
    hint,
    problem,
    action,
    children,
  }: {
    name: string;
    label: string;
    hint?: string;
    problem?: string;
    action?: Snippet;
    children: Snippet<[FieldInputAttrs]>;
  } = $props();

  const noteId = $derived(`${name}-note`);
  const hasNote = $derived(problem !== undefined || hint !== undefined);
  const attrs = $derived<FieldInputAttrs>({
    id: name,
    "aria-describedby": hasNote ? noteId : undefined,
    "aria-invalid": problem !== undefined ? true : undefined,
  });
</script>

<div class="field">
  <div class="field-head">
    <label for={name}>{label}</label>
    {#if action !== undefined}
      {@render action()}
    {/if}
  </div>
  {@render children(attrs)}
  {#if problem !== undefined}
    <span id={noteId} class="problem" role="alert">{problem}</span>
  {:else if hint !== undefined}
    <span id={noteId} class="hint">{hint}</span>
  {/if}
</div>
