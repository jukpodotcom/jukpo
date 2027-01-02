<!-- Read-only README preview whose height is clamped until expanded; focus inside it auto-expands. -->
<script lang="ts">
  import { tick } from "svelte";
  import type { Bridge, FolderSummary, NoteSummary } from "../../bridge";
  import type { OpenNotes } from "../open-notes";
  import { openModeForEvent, type OpenMode } from "../tabs";
  import Icon from "./Icon.svelte";
  import NoteEditor from "./NoteEditor.svelte";

  let {
    accountId,
    spaceId,
    readme,
    notes,
    folders,
    openNotes,
    bridge,
    canEdit,
    layout,
    onopen,
    onerror,
  }: {
    accountId: string;
    spaceId: string;
    readme: NoteSummary;
    notes: readonly NoteSummary[];
    folders: readonly FolderSummary[];
    openNotes: OpenNotes;
    bridge: Pick<Bridge, "attachments" | "index" | "web" | "onWorkspaceEvent">;
    canEdit: boolean;
    layout: "desktop" | "mobile";
    onopen: (noteId: string, mode: OpenMode) => void;
    onerror: (error: unknown) => void;
  } = $props();

  const clampPx = $derived(layout === "mobile" ? 120 : 320);
  const readmeId = $derived(readme.id);
  const bodyId = $props.id();

  let bodyEl = $state<HTMLDivElement | null>(null);
  let collapsed = $state(false);
  let expanded = $state(false);
  let overflows = $state(false);

  $effect(() => {
    void readmeId;
    collapsed = false;
    expanded = false;
  });

  $effect(() => {
    const el = bodyEl;
    const limit = clampPx;
    if (el === null) {
      overflows = false;
      return;
    }
    const measure = () => {
      overflows = el.scrollHeight > limit;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });

  function openFromClick(event: MouseEvent, noteId: string): void {
    if (event.button !== 0 && event.button !== 1) return;
    if (event.button === 1) event.preventDefault();
    const mode = layout === "mobile" ? "current" : openModeForEvent(event);
    onopen(noteId, mode);
  }
</script>

<section class="readme-box" class:mobile={layout === "mobile"} aria-label={readme.title.trim()}>
  <div class="readme-header">
    <button
      type="button"
      class="readme-label"
      aria-expanded={!collapsed}
      aria-controls={bodyId}
      onclick={() => (collapsed = !collapsed)}
    >
      <span class="collapse-chevron" class:open={!collapsed} aria-hidden="true"><Icon name="chevron" /></span>
      <Icon name="note" icon={readme.icon} />
      <span>{readme.title.trim()}</span>
    </button>
    <button
      type="button"
      class="readme-open"
      onclick={(event) => openFromClick(event, readme.id)}
      onauxclick={(event) => {
        if (layout === "desktop") openFromClick(event, readme.id);
      }}
    >
      {canEdit ? "Edit" : "Open"}
    </button>
  </div>
  {#if !collapsed}
    <div
      id={bodyId}
      class="readme-body"
      class:clamped={overflows && !expanded}
      style:--readme-clamp="{clampPx}px"
      bind:this={bodyEl}
      onfocusin={(event) => {
        if (!overflows || expanded || bodyEl === null) return;
        if (!(event.target instanceof Element)) return;
        const target = event.target;
        if (target.getBoundingClientRect().bottom > bodyEl.getBoundingClientRect().bottom) {
          expanded = true;
          void tick().then(() => {
            if (target.isConnected) target.scrollIntoView({ block: "nearest" });
          });
        }
      }}
    >
      {#key `${accountId}:${spaceId}:${readme.id}`}
        <NoteEditor
          layout="embed"
          notes={openNotes}
          {bridge}
          {accountId}
          {spaceId}
          noteId={readme.id}
          spaceNotes={notes}
          spaceFolders={folders}
          canEdit={false}
          {onerror}
          {onopen}
        />
      {/key}
    </div>
    {#if overflows}
      <button type="button" class="readme-toggle" onclick={() => (expanded = !expanded)}>
        {expanded ? "Show less" : "Show more"}
      </button>
    {/if}
  {/if}
</section>

<style>
  .readme-box {
    overflow: hidden;
    background: var(--bg-2);
    border-radius: 8px;
  }

  .readme-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px 5px 12px;
    background: color-mix(in srgb, var(--tx) 4%, var(--bg-2));
    user-select: none;
  }

  .readme-label {
    display: inline-flex;
    flex: 1;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 2px 0;
    font-family: var(--mono);
    font-size: 1.15rem;
    font-weight: 500;
    color: var(--tx-3);
    text-align: left;
    background: transparent;
  }

  .readme-label:hover {
    color: var(--tx);
  }

  .collapse-chevron {
    display: grid;
    flex: none;
    place-items: center;
    transition: transform 120ms ease;
  }

  .collapse-chevron.open {
    transform: rotate(90deg);
  }

  .collapse-chevron :global(svg) {
    width: 12px;
    height: 12px;
  }

  .readme-label span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .readme-label :global(svg) {
    width: 13px;
    height: 13px;
    flex: none;
  }

  .readme-open {
    display: inline-flex;
    flex: none;
    align-items: center;
    height: 22px;
    padding: 0 7px;
    font-size: 1.1rem;
    font-weight: 500;
    color: var(--tx-3);
    background: transparent;
    border-radius: 5px;
  }

  .readme-open:hover {
    color: var(--tx);
    background: var(--bg-3);
  }

  .readme-body {
    padding: 12px 14px;
  }

  .readme-body.clamped {
    max-height: var(--readme-clamp);
    overflow: clip;
    mask-image: linear-gradient(to bottom, #000 72%, transparent);
  }

  .readme-toggle {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 28px;
    font-size: 1.15rem;
    font-weight: 500;
    color: var(--tx-3);
    background: color-mix(in srgb, var(--tx) 3%, var(--bg-2));
    border-radius: 0;
  }

  .readme-toggle:hover {
    color: var(--tx);
    background: color-mix(in srgb, var(--tx) 6%, var(--bg-2));
  }

  .readme-box.mobile {
    border-radius: 12px;
  }

  .readme-box.mobile .readme-header {
    padding: 0 4px 0 14px;
    min-height: 44px;
  }

  .readme-box.mobile .readme-label {
    min-height: 44px;
    font-size: 1.25rem;
    -webkit-tap-highlight-color: transparent;
  }

  .readme-box.mobile .readme-label:hover {
    color: var(--tx-3);
  }

  .readme-box.mobile .readme-open {
    min-width: 44px;
    height: 44px;
    padding: 0 12px;
    font-size: 1.35rem;
    color: var(--accent-text);
    -webkit-tap-highlight-color: transparent;
  }

  .readme-box.mobile .readme-open:hover {
    color: var(--accent-text);
    background: transparent;
  }

  .readme-box.mobile .readme-open:active {
    background: var(--bg-3);
  }

  .readme-box.mobile .readme-body {
    padding: 12px 14px;
  }

  .readme-box.mobile .readme-toggle {
    min-height: 44px;
    font-size: 1.35rem;
    color: var(--accent-text);
    -webkit-tap-highlight-color: transparent;
  }

  .readme-box.mobile .readme-toggle:hover {
    color: var(--accent-text);
    background: color-mix(in srgb, var(--tx) 3%, var(--bg-2));
  }

  .readme-box.mobile .readme-toggle:active {
    background: var(--bg-3);
  }
</style>
