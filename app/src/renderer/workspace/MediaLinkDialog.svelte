<!--
  Compact dialog asking for the link an image or video Block shows. It accepts only a link embeds.ts can show, saying
  why while the link is not one; `onanswer` hears the link, or undefined however the dialog closes.
-->
<script lang="ts">
  import { parseImageLink, parseVideoLink } from "../editor/embeds";
  import type { LinkKind } from "../editor/media";

  let { kind, onanswer }: { kind: LinkKind; onanswer: (link: string | undefined) => void } = $props();

  const asks = {
    image: {
      title: "Image link",
      label: "Image address",
      hint: "A link to a picture on the web.",
      problem: "That isn't a web address jukpo can show.",
      accepts: (link: string) => parseImageLink(link) !== undefined,
    },
    video: {
      title: "Video",
      label: "Video address",
      hint: "A YouTube or Vimeo link, or a link to an .mp4, .webm, or .ogg file.",
      problem: "jukpo can't play that link.",
      accepts: (link: string) => parseVideoLink(link) !== undefined,
    },
  };

  const ask = $derived(asks[kind]);
  let link = $state("");
  const valid = $derived(ask.accepts(link));
  const showProblem = $derived(link.trim() !== "" && !valid);

  function openModal(node: HTMLDialogElement): void {
    node.showModal();
  }

  function focus(node: HTMLInputElement): void {
    node.focus();
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (valid) onanswer(link.trim());
  }

  function handleDialogCancel(event: Event): void {
    event.preventDefault();
    onanswer(undefined);
  }

  function handleDialogClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) onanswer(undefined);
  }
</script>

<dialog class="dialog" aria-label={ask.title} use:openModal oncancel={handleDialogCancel} onclick={handleDialogClick}>
  <div class="dialog-body">
    <h2>{ask.title}</h2>
    <form onsubmit={submit} novalidate>
      <div class="field">
        <label for="media-link-input">{ask.label}</label>
        <input
          id="media-link-input"
          type="url"
          placeholder="https://"
          autocomplete="off"
          spellcheck="false"
          aria-invalid={showProblem}
          aria-describedby="media-link-hint"
          use:focus
          bind:value={link}
        />
        <span id="media-link-hint" class={showProblem ? "problem" : "hint"}>
          {showProblem ? ask.problem : ask.hint}
        </span>
      </div>
      <div class="buttons">
        <button type="button" class="secondary" onclick={() => onanswer(undefined)}>Cancel</button>
        <button type="submit" class="primary" disabled={!valid}>Add</button>
      </div>
    </form>
  </div>
</dialog>

<style>
  .dialog {
    width: min(420px, calc(100vw - 32px));
    margin: 18vh auto auto;
    padding: 0;
    color: var(--tx);
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 14px;
    box-shadow: var(--dialog-shadow);
  }

  .dialog::backdrop {
    background: rgb(16 14 12 / 0.35);
  }

  .dialog-body {
    padding: 20px;
  }

  h2 {
    margin-bottom: 14px;
    font-size: 17px;
  }

  .field {
    margin-bottom: 16px;
  }

  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
