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

  function focus(node: HTMLInputElement): void {
    node.focus();
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (valid) onanswer(link.trim());
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onanswer(undefined);
    }
  }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={() => onanswer(undefined)}>
  <div
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-label={ask.title}
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
  >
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
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: start center;
    padding-top: 18vh;
    background: rgb(16 14 12 / 0.35);
  }

  .dialog {
    width: min(420px, calc(100vw - 32px));
    padding: 20px;
    background: var(--bg-2);
    border: 1px solid var(--bg-4);
    border-radius: 14px;
    box-shadow: var(--dialog-shadow);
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
