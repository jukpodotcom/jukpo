<!--
  Writes a new comment or an edit, taking focus when it opens; Cmd/Ctrl+Enter or the named button sends, and Cancel (or
  Escape, unless `guardEscape` protects a non-empty draft) gives up. The words stay until sending succeeds, so a failed
  send keeps them to try again.
-->
<script lang="ts">
  import { maxCommentBodyLength } from "@jukpo/core/comments";
  import { growWithText } from "../grow-with-text";
  import { modKeyLabel, tooltip } from "../tooltip.svelte";

  let {
    label,
    action,
    placeholder,
    value,
    sending = false,
    mobile = false,
    guardEscape = false,
    onchange,
    onsend,
    oncancel,
  }: {
    /** The field's accessible name. */
    label: string;
    /** The send button's name. */
    action: string;
    placeholder: string;
    /** Controlled text owned by the caller, so remounts keep it. */
    value: string;
    /** Whether a send is in flight, which fixes the text. */
    sending?: boolean;
    /** Uses 16px text (no iOS zoom) and touch-sized controls. */
    mobile?: boolean;
    /** Keeps a non-empty draft open when Escape is pressed, matching Mobile's unsent-draft guard. */
    guardEscape?: boolean;
    onchange: (body: string) => void;
    /** Sends the trimmed words; the caller clears or keeps them by what it does with `value`. */
    onsend: (body: string) => void;
    oncancel: () => void;
  } = $props();

  const ready = $derived(value.trim().length > 0 && !sending);
  const sendKeys = `${modKeyLabel()}Enter`;

  function send(): void {
    if (ready) onsend(value.trim());
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      send();
    } else if (event.key === "Escape" && !sending) {
      event.preventDefault();
      event.stopPropagation();
      if (!guardEscape || value.trim().length === 0) oncancel();
    }
  }
</script>

<form
  class="composer"
  class:mobile
  onsubmit={(event) => {
    event.preventDefault();
    send();
  }}
>
  <textarea
    {@attach (field) => field.focus({ preventScroll: true })}
    {@attach growWithText(value)}
    {value}
    disabled={sending}
    aria-label={label}
    {placeholder}
    rows="2"
    maxlength={maxCommentBodyLength}
    oninput={(event) => onchange(event.currentTarget.value)}
    onkeydown={keydown}></textarea>
  <div class="buttons">
    <button type="button" class="quiet" disabled={sending} onclick={oncancel}>Cancel</button>
    <button type="submit" class="primary" disabled={!ready} {@attach tooltip({ label: action, keys: sendKeys })}>
      {action}
    </button>
  </div>
</form>

<style>
  .composer {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  textarea {
    display: block;
    max-height: 160px;
    padding: 7px 10px;
    font-size: 1.3rem;
    line-height: 1.5;
    resize: none;
    border: none;
    border-radius: 8px;
  }

  textarea:focus {
    box-shadow: 0 0 0 1.5px var(--accent);
  }

  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  .mobile textarea {
    padding: 10px 12px;
    font-size: 1.6rem;
  }

  .mobile .buttons button {
    min-height: 40px;
    padding: 0 14px;
    font-size: 1.45rem;
    border-radius: 10px;
  }
</style>
