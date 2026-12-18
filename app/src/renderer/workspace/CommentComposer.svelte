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
    value,
    sending = false,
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
    /** Controlled draft text owned by the controller so remounts and concurrent sends stay in sync. */
    value: string;
    /** Whether a send is currently in flight for this composer's target. */
    sending?: boolean;
    autofocus?: boolean;
    /** Called whenever the user edits the text. */
    onchange: (body: string) => void;
    /** Sends the trimmed words; resolves true once they are saved. */
    onsend: (body: string) => Promise<boolean>;
    /** Shows a Cancel button, also run by Escape. */
    oncancel?: () => void;
  } = $props();

  let field = $state<HTMLTextAreaElement>();
  const ready = $derived(value.trim().length > 0 && !sending);
  const sendKeys = `${modKeyLabel()}Enter`;

  $effect(() => {
    if (autofocus) field?.focus({ preventScroll: true });
  });

  /** Puts the cursor in the field. */
  export function focus(): void {
    field?.focus({ preventScroll: true });
  }

  async function send(): Promise<void> {
    if (!ready) return;
    await onsend(value.trim());
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void send();
    } else if (event.key === "Escape" && oncancel !== undefined && !sending) {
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
    {value}
    disabled={sending}
    aria-label={label}
    {placeholder}
    rows="2"
    maxlength={maxCommentBodyLength}
    oninput={(event) => onchange(event.currentTarget.value)}
    onkeydown={keydown}></textarea>
  <div class="row">
    <span class="hint">{sendKeys} to send</span>
    {#if oncancel !== undefined}
      <button type="button" class="quiet" disabled={sending} onclick={oncancel}>Cancel</button>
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
