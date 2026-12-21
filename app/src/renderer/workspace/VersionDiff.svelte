<!--
  How a Page has changed since one of its Versions: its title, Page properties, and Blocks word by word. Words only the
  Version held are struck through and words only the Page holds now are marked as added, so restoring swaps them.
-->
<script lang="ts">
  import { calloutOf } from "@jukpo/core/callout";
  import { blockText } from "@jukpo/core/versions";
  import {
    collectFootnoteItems,
    imageSizeOf,
    pdfPage,
    resolveFootnoteLabels,
    taskStatusOf,
    type BlockJson,
    type FootnoteLabelResolver,
    type ImageSize,
    type NoteProperty,
    type TaskStatus,
  } from "@jukpo/core/note-doc";
  import type { TextChange, VersionDiff } from "../../bridge";
  import { isUnchanged } from "../version-history.svelte";

  let {
    diff,
    pageTitle,
    layout,
  }: {
    diff: VersionDiff;
    /** The title of the Page a `page` property links to. */
    pageTitle: (noteId: string) => string;
    layout: "desktop" | "mobile";
  } = $props();

  const propertyChanges = $derived(diff.properties.filter((change) => change.kind !== "unchanged"));
  // An unchanged empty line, such as the one a Page ends with, says nothing about what changed.
  const blockChanges = $derived(
    diff.blocks.filter(
      (change) => change.kind !== "equal" || change.block.type !== "paragraph" || blockText(change.block).trim() !== "",
    ),
  );

  // Blocks with no text of their own, such as a divider or an image, are named instead.
  const blockNames: Record<string, string> = {
    horizontalRule: "Divider",
    image: "Image",
    file: "File",
    table: "Table",
    paragraph: "Empty line",
    heading: "Heading",
    blockquote: "Quote",
    codeBlock: "Code block",
    bulletList: "Bullet list",
    orderedList: "Numbered list",
    taskList: "Task list",
    taskItem: "Task",
    mermaid: "Diagram",
    callout: "Callout",
    details: "Toggle",
    hiddenCommentBlock: "Hidden comment",
    footnoteDef: "Footnote",
  };

  const taskStatusNames: Record<TaskStatus, string> = {
    todo: "Unchecked",
    done: "Checked",
    cancelled: "Cancelled",
    question: "Question",
  };

  const capitalized = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

  function blockLabel(block: BlockJson): string {
    if (block.type === "heading" && typeof block.attrs?.level === "number") {
      return `Heading ${block.attrs.level}`;
    }
    return blockNames[block.type] ?? "Block";
  }

  function describeNonTextChange(before: BlockJson, after: BlockJson): string {
    if (before.type !== after.type) return `${blockLabel(before)} → ${blockLabel(after)}`;
    if (before.type === "heading" && before.attrs?.level !== after.attrs?.level) {
      return `${blockLabel(before)} → ${blockLabel(after)}`;
    }
    const [wasStatus, nowStatus] = [taskStatusOf(before.attrs), taskStatusOf(after.attrs)];
    if (before.type === "taskItem" && wasStatus !== nowStatus) {
      return `${taskStatusNames[wasStatus]} → ${taskStatusNames[nowStatus]}`;
    }
    if (before.type === "callout") {
      const [was, now] = [calloutOf(before.attrs), calloutOf(after.attrs)];
      if (was.type !== now.type) return `${capitalized(was.type)} → ${capitalized(now.type)} callout`;
      if (was.fold !== now.fold) return "Callout folding changed";
    }
    if (before.type === "details" && before.attrs?.open !== after.attrs?.open) {
      return after.attrs?.open === false ? "Toggle closed" : "Toggle opened";
    }
    if (before.type === "taskList") return "Task list changed";
    if (before.type === "image") return imageChange(imageSizeOf(before.attrs), imageSizeOf(after.attrs));
    if (before.type === "file") return pageChange(pdfPage(before.attrs?.page), pdfPage(after.attrs?.page));
    return "Formatting or attributes changed";
  }

  const sizeText = ({ width, height }: ImageSize): string =>
    width === null ? "original size" : height === null ? `${width} px wide` : `${width} × ${height} px`;

  function imageChange(was: ImageSize, now: ImageSize): string {
    if (was.width === now.width && was.height === now.height) return "Image changed";
    return now.width === null ? "Image size reset" : `Image resized from ${sizeText(was)} to ${sizeText(now)}`;
  }

  function pageChange(was: number | null, now: number | null): string {
    if (was === now) return "File changed";
    if (now === null) return `PDF page ${was} cleared`;
    return was === null ? `PDF set to page ${now}` : `PDF page ${was} → ${now}`;
  }

  const beforeFootnotes = $derived(
    resolveFootnoteLabels(
      collectFootnoteItems(
        diff.blocks.flatMap((change) =>
          change.kind === "changed" ? [change.before] : change.kind === "added" ? [] : [change.block],
        ),
      ),
    ),
  );
  const afterFootnotes = $derived(
    resolveFootnoteLabels(
      collectFootnoteItems(
        diff.blocks.flatMap((change) =>
          change.kind === "changed" ? [change.after] : change.kind === "removed" ? [] : [change.block],
        ),
      ),
    ),
  );

  function shownText(block: BlockJson, footnotes: FootnoteLabelResolver): { text: string; named: boolean } {
    const text = blockText(block, footnotes);
    return text.trim() === "" ? { text: blockNames[block.type] ?? "Empty block", named: true } : { text, named: false };
  }

  function propertyText(property: NoteProperty): string {
    switch (property.type) {
      case "text":
        return property.value === "" ? "Empty" : property.value;
      case "number":
        return property.value === null ? "Empty" : String(property.value);
      case "checkbox":
        return property.value ? "Checked" : "Unchecked";
      case "date":
        return property.value ?? "Empty";
      case "list":
        return property.value.length === 0 ? "Empty" : property.value.join(", ");
      case "tags":
        return property.value.length === 0 ? "Empty" : property.value.map((tag) => `#${tag}`).join(" ");
      case "page":
        return property.value === null ? "Empty" : pageTitle(property.value);
    }
  }
</script>

{#snippet runs(changes: readonly TextChange[])}
  {#each changes as change, index (index)}
    {#if change.kind === "added"}<ins>{change.text}</ins>{:else if change.kind === "removed"}<del>
        {change.text}
      </del>{:else}{change.text}{/if}
  {/each}
{/snippet}

<div class="version-diff" class:mobile={layout === "mobile"}>
  {#if isUnchanged(diff)}
    <p class="same" role="status">Matches the current page.</p>
  {/if}

  {#if diff.title.changed}
    <section aria-label="Title changes">
      <h3>Title</h3>
      <p class="title-diff">{@render runs(diff.title.text)}</p>
    </section>
  {/if}

  {#if propertyChanges.length > 0}
    <section aria-label="Property changes">
      <h3>Properties</h3>
      <dl class="properties">
        {#each propertyChanges as change (change.key)}
          <div class="property {change.kind}">
            <dt>{change.key}</dt>
            <dd>
              {#if change.kind === "added"}
                <ins>{propertyText(change.after)}</ins>
              {:else if change.kind === "removed"}
                <del>{propertyText(change.before)}</del>
              {:else if change.kind === "changed"}
                <del>{propertyText(change.before)}</del>
                <span class="arrow" aria-hidden="true">→</span>
                <ins>{propertyText(change.after)}</ins>
              {/if}
            </dd>
          </div>
        {/each}
      </dl>
    </section>
  {/if}

  <section aria-label="Page changes">
    {#if diff.title.changed || propertyChanges.length > 0}<h3>Page</h3>{/if}
    {#if diff.blocks.length === 0}
      <p class="block named">This page is empty.</p>
    {/if}
    {#each blockChanges as change, index (index)}
      {#if change.kind === "changed"}
        {@const hasTextDiff = change.text.some((run) => run.kind !== "equal")}
        {@const shown = shownText(change.after, afterFootnotes)}
        <p class="block changed {change.after.type}" class:named={!hasTextDiff && shown.named}>
          {#if hasTextDiff}
            {@render runs(change.text)}
          {:else}
            {#if !shown.named}{shown.text}{/if}
            <span class="meta-change">{describeNonTextChange(change.before, change.after)}</span>
          {/if}
        </p>
      {:else}
        {@const shown = shownText(change.block, change.kind === "removed" ? beforeFootnotes : afterFootnotes)}
        <p class="block {change.kind} {change.block.type}" class:named={shown.named}>
          {#if change.kind === "added"}
            <ins>{shown.text}</ins>
          {:else if change.kind === "removed"}
            <del>{shown.text}</del>
          {:else}
            {shown.text}
          {/if}
        </p>
      {/if}
    {/each}
  </section>
</div>

<style>
  .version-diff {
    --diff-added-text: var(--code-addition);
    --diff-added-tint: color-mix(in srgb, var(--code-addition) 18%, transparent);
    --diff-removed-text: var(--code-deletion);
    --diff-removed-tint: color-mix(in srgb, var(--code-deletion) 14%, transparent);

    display: flex;
    flex-direction: column;
    gap: 18px;
    font-size: 14px;
    line-height: 1.6;
    color: var(--tx);
  }

  section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  h3 {
    margin: 0;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--tx-4);
  }

  .same {
    margin: 0;
    padding: 8px 12px;
    font-size: 13px;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 8px;
  }

  .meta-change {
    display: inline-block;
    margin-left: 6px;
    padding: 1px 6px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--tx-3);
    background: var(--bg-3);
    border-radius: 5px;
  }

  .title-diff {
    margin: 0;
    font-size: 19px;
    font-weight: 600;
    letter-spacing: -0.015em;
    overflow-wrap: anywhere;
  }

  ins,
  del {
    padding: 0 2px;
    border-radius: 3px;
    text-decoration-thickness: 1.5px;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }

  ins {
    color: var(--diff-added-text);
    text-decoration: none;
    background: var(--diff-added-tint);
  }

  del {
    color: var(--diff-removed-text);
    text-decoration: line-through;
    background: var(--diff-removed-tint);
  }

  /* Screen readers announce neither colour nor strike-through, so each change says what it is. */
  ins::before,
  ins::after,
  del::before,
  del::after {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    white-space: nowrap;
    clip-path: inset(50%);
  }

  ins::before {
    content: " [added since: ";
  }

  del::before {
    content: " [only in this version: ";
  }

  ins::after,
  del::after {
    content: "] ";
  }

  .properties {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0;
  }

  .property {
    display: grid;
    grid-template-columns: minmax(80px, 140px) minmax(0, 1fr);
    gap: 12px;
    align-items: baseline;
    font-size: 13px;
  }

  dt {
    overflow: hidden;
    color: var(--tx-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  dd {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 6px;
    align-items: baseline;
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
  }

  .arrow {
    color: var(--tx-4);
  }

  .block {
    position: relative;
    margin: 0;
    padding: 2px 8px 2px 14px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    border-radius: 6px;
  }

  /* A bar in the gutter marks each Block that changed, so they stand out while scanning a long Page. */
  .block::before {
    position: absolute;
    top: 4px;
    bottom: 4px;
    left: 3px;
    width: 3px;
    content: "";
    border-radius: 2px;
  }

  .block.added::before {
    background: var(--diff-added-text);
  }

  .block.removed::before {
    background: var(--diff-removed-text);
  }

  .block.changed::before {
    background: var(--tx-4);
  }

  .block.equal {
    color: var(--tx-3);
  }

  .block.named {
    font-style: italic;
    color: var(--tx-4);
  }

  .block.heading {
    font-size: 16px;
    font-weight: 600;
  }

  .block.codeBlock {
    font-family: var(--mono);
    font-size: 12.5px;
  }

  .block.blockquote {
    font-style: italic;
  }

  .mobile {
    font-size: 15px;
  }

  .mobile .property {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
    font-size: 14px;
  }
</style>
