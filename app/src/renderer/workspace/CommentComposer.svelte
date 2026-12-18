<!--
  Writes one comment or reply: Cmd/Ctrl+Enter or the button sends it, and Escape or Cancel gives up. The words stay
  until sending succeeds, so a failed send keeps them to try again.
-->
<script lang="ts">
  import { maxCommentBodyLength } from "@jukpo/core/comments";
  import { modKeyLabel } from "../tooltip.svelte";

  let {
    label,
    action,
    placeholder,
    initialValue = "",
    autofocus = false,
    onchange,
    onsend,
    oncancel,
  }: {
    /** The field's accessible name. */
    label: string;
    /** The send button's text. */
    action: string;
    placeholder: string;
    /** Starting text, for restoring an unsent draft across layout switches. */
    initialValue?: string;
    autofocus?: boolean;
    /** Called whenever the user edits or clears the text. */
    onchange?: (body: string) => void;
    /** Sends the trimmed words; resolves true once they are saved. */
    onsend: (body: string) => Promise<boolean>;
    /** Shows a Cancel button, also run by Escape. */
    oncancel?: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let body = $state(initialValue);
  let sending = $state(false);
  let field = $state<HTMLTextAreaElement>();
  const ready = $derived(body.trim().length > 0 && !sending);
  const sendKeys = `${modKeyLabel()}Enter`;

  $effect(() => {
    if (autofocus) field?.focus({ preventScroll: true });
  });

  /** Puts the cursor in the field. */
  export function focus(): void {
    field?.focus({ preventScroll: true });
  }

  /** Whether the field holds words that would be lost by closing it. */
  export function hasDraft(): boolean {
    return body.trim().length > 0;
  }

  async function send(): Promise<void> {
    if (!ready) return;
    sending = true;
    const sent = await onsend(body.trim());
    sending = false;
    if (sent) {
      body = "";
      onchange?.("");
    }
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void send();
    } else if (event.key === "Escape" && oncancel !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      oncancel();
    }
  }
</script>

<form
  class="composer"
  onsubmit={(event) => {
    event.preventDefault();
    void send();
  }}
>
  <textarea
    bind:this={field}
    bind:value={body}
    aria-label={label}
    {placeholder}
    rows="2"
    maxlength={maxCommentBodyLength}
    oninput={() => onchange?.(body)}
    onkeydown={keydown}></textarea>
  <div class="row">
    <span class="hint">{sendKeys} to send</span>
    {#if oncancel !== undefined}
      <button type="button" class="quiet" onclick={oncancel}>Cancel</button>
    {/if}
    <button type="submit" class="primary" disabled={!ready}>{action}</button>
  </div>
</form>

<style>
  .composer {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  textarea {
    min-height: 52px;
    max-height: 180px;
    resize: vertical;
    line-height: 1.45;
    background: var(--bg-3);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .hint {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
