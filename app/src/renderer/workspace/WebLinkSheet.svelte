<!--
  Mobile sheet for the web link at the cursor: add one to the selected text, change or open the one there, or remove
  it. With nothing selected and no link at the cursor, the address goes in as linked text. Only https:// links apply.
-->
<script lang="ts">
  import type { Editor } from "@tiptap/core";
  import { untrack } from "svelte";
  import { isWebAddress } from "../../bridge";
  import BottomSheet from "./BottomSheet.svelte";

  let {
    editor,
    onopenlink,
    onclose,
  }: {
    editor: Editor;
    onopenlink: (url: string) => void;
    /** Closes the sheet and focuses `editor` again, within the tap, so the soft keyboard stays up. */
    onclose: () => void;
  } = $props();

  // The cursor stays put while the sheet is open, so the link there is read once.
  const linked = untrack(() => editor.isActive("link"));
  const current = untrack((): unknown => editor.getAttributes("link").href);
  let address = $state(typeof current === "string" ? current : "https://");
  const href = $derived(address.trim());
  const valid = $derived(isWebAddress(href));

  function focus(node: HTMLInputElement): void {
    node.focus();
    node.select();
  }

  function apply(event: SubmitEvent): void {
    event.preventDefault();
    if (!valid) return;
    onclose();
    const chain = editor.chain().focus();
    if (editor.state.selection.empty && !linked) {
      chain.insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
    } else {
      chain.extendMarkRange("link").setLink({ href }).run();
    }
  }

  function remove(): void {
    onclose();
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
  }
</script>

<BottomSheet label="Web link" {onclose}>
  <form onsubmit={apply} novalidate>
    <input
      type="url"
      aria-label="Link address"
      placeholder="https://"
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      enterkeyhint="done"
      aria-invalid={href !== "" && !valid}
      bind:value={address}
      use:focus
    />
    <div class="buttons">
      <button type="button" class="secondary" disabled={!linked} onclick={remove}>Remove</button>
      <button type="button" class="secondary" disabled={!valid} onclick={() => onopenlink(href)}>Open</button>
      <button type="submit" class="primary" disabled={!valid}>Apply</button>
    </div>
  </form>
</BottomSheet>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  input {
    min-height: 48px;
    padding: 0 14px;
    font-size: 1.6rem;
    border-radius: 12px;
  }

  .buttons {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }

  .buttons button {
    min-height: 48px;
    border-radius: 12px;
  }
</style>
