<!--
  A thread's reply field: one line that grows with its words, sent by its arrow or Cmd/Ctrl+Enter. The words stay
  until sending succeeds, so a failed send keeps them to try again.
-->
<script lang="ts">
  import { maxCommentBodyLength } from "@jukpo/core/comments";
  import { growWithText } from "../grow-with-text";
  import { modKeyLabel, tooltip } from "../tooltip.svelte";
  import Icon from "./Icon.svelte";

  let {
    value,
    sending = false,
    mobile = false,
    onchange,
    onsend,
  }: {
    /** Controlled draft owned by the caller, so remounts and concurrent sends stay in sync. */
    value: string;
    /** Whether a reply is in flight, which fixes the text. */
    sending?: boolean;
    /** Uses 16px text (no iOS zoom) and a larger touch send target. */
    mobile?: boolean;
    onchange: (body: string) => void;
    /** Sends the trimmed words; the caller clears or keeps them by what it does with `value`. */
    onsend: (body: string) => void;
  } = $props();

  const ready = $derived(value.trim().length > 0 && !sending);

  function send(): void {
    if (ready) onsend(value.trim());
  }
</script>

<form
  class="reply"
  class:mobile
  onsubmit={(event) => {
    event.preventDefault();
    send();
  }}
>
  <textarea
    {@attach growWithText(value)}
    {value}
    disabled={sending}
    aria-label="Reply"
    placeholder="Reply…"
    rows="1"
    maxlength={maxCommentBodyLength}
    oninput={(event) => onchange(event.currentTarget.value)}
    onkeydown={(event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        send();
      }
    }}></textarea>
  <button
    type="submit"
    class="send"
    aria-label="Reply"
    disabled={!ready}
    {@attach tooltip({ label: "Reply", keys: `${modKeyLabel()}Enter`, side: "bottom" })}
  >
    <Icon name="send" />
  </button>
</form>

<style>
  .reply {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    padding: 4px 4px 4px 12px;
    background: var(--bg-3);
    border-radius: 10px;
  }

  .reply:focus-within {
    box-shadow: 0 0 0 1.5px var(--accent);
  }

  textarea {
    display: block;
    max-height: 96px;
    padding: 3px 0;
    font-size: 1.3rem;
    line-height: 1.5;
    resize: none;
    background: none;
    border: none;
    border-radius: 0;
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

  .mobile {
    padding: 6px 6px 6px 12px;
    border-radius: 12px;
  }

  .mobile textarea {
    min-height: 0;
    padding: 6px 0;
    font-size: 1.6rem;
  }

  .mobile .send {
    width: 36px;
    height: 36px;
    border-radius: 9px;
  }

  .mobile .send :global(svg) {
    width: 16px;
    height: 16px;
  }
</style>
