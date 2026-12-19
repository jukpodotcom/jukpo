<!--
  Writes one comment, reply, or edit: Cmd/Ctrl+Enter or the send button sends it, and Escape or Cancel gives up when
  the caller allows. The words stay until sending succeeds, so a failed send keeps them to try again.
-->
<script lang="ts">
  import { maxCommentBodyLength } from "@jukpo/core/comments";
  import { modKeyLabel, tooltip } from "../tooltip.svelte";
  import Icon from "./Icon.svelte";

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
    /** The send button's name. */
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
    /** Shows Cancel beside a named send button, also run by Escape; without it, a reply sends from an icon. */
    oncancel?: () => void;
  } = $props();

  let field = $state<HTMLTextAreaElement>();
  const ready = $derived(value.trim().length > 0 && !sending);
  const sendKeys = `${modKeyLabel()}Enter`;

  $effect(() => {
    if (autofocus) field?.focus({ preventScroll: true });
  });

  // The field grows with its words, one line when empty, until its max-height scrolls it.
  $effect(() => {
    void value;
    if (field === undefined) return;
    field.style.height = "auto";
    // scrollHeight leaves out the border, which a border-box height must include.
    field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
  });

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
  class:inline={oncancel === undefined}
  onsubmit={(event) => {
    event.preventDefault();
    void send();
  }}
>
  <div class="box">
    <textarea
      bind:this={field}
      {value}
      disabled={sending}
      aria-label={label}
      {placeholder}
      rows={oncancel === undefined ? 1 : 2}
      maxlength={maxCommentBodyLength}
      oninput={(event) => onchange(event.currentTarget.value)}
      onkeydown={keydown}></textarea>
    {#if oncancel === undefined}
      <button
        type="submit"
        class="send"
        aria-label={action}
        disabled={!ready}
        {@attach tooltip({ label: action, keys: sendKeys, side: "bottom" })}
      >
        <Icon name="send" />
      </button>
    {/if}
  </div>
  {#if oncancel !== undefined}
    <div class="buttons">
      <button type="button" class="quiet" disabled={sending} onclick={oncancel}>Cancel</button>
      <button type="submit" class="primary" disabled={!ready} {@attach tooltip({ label: action, keys: sendKeys })}>
        {action}
      </button>
    </div>
  {/if}
</form>

<style>
  .composer {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .box {
    display: flex;
    align-items: flex-end;
    gap: 8px;
  }

  textarea {
    display: block;
    max-height: 160px;
    padding: 7px 10px;
    font-size: 13px;
    line-height: 1.5;
    resize: none;
    border: none;
    border-radius: 8px;
  }

  textarea:focus,
  .inline .box:focus-within {
    box-shadow: 0 0 0 1.5px var(--accent);
  }

  /* A reply is one recessed pill holding the words and the send button. */
  .inline .box {
    padding: 4px 4px 4px 12px;
    background: var(--bg-3);
    border-radius: 10px;
  }

  .inline textarea {
    max-height: 96px;
    padding: 3px 0;
    background: none;
    border-radius: 0;
  }

  .inline textarea:focus {
    box-shadow: none;
  }

  .send {
    display: grid;
    flex: none;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    color: var(--bg);
    background: var(--tx);
    border-radius: 7px;
  }

  .send:hover:not(:disabled) {
    opacity: 0.9;
  }

  .send:disabled {
    color: var(--tx-5);
    background: none;
  }

  .send :global(svg) {
    width: 14px;
    height: 14px;
  }

  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
</style>
