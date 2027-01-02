<!-- Line icon (16px) or chosen Lucide icon / emoji for Notes, Folders, and Spaces. -->
<script lang="ts" module>
  const uiPaths = {
    chevron: "M6 4l4 4-4 4",
    back: "M13 8H3M7 4L3 8l4 4",
    folder:
      "M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z",
    "folder-plus":
      "M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5zM8 7v4M6 9h4",
    note: "M4.5 2h5l3 3v8.5a.5.5 0 0 1-.5.5H4.5a.5.5 0 0 1-.5-.5v-11a.5.5 0 0 1 .5-.5zM9.5 2v3h3M6 8.5h4M6 11h3",
    table:
      "M2.5 3h11a.5.5 0 0 1 .5.5v9a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5v-9a.5.5 0 0 1 .5-.5zM2 6.5h12M6 6.5v6.5M10 6.5v6.5",
    compose: "M13 9v3.5a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5v-9a.5.5 0 0 1 .5-.5H7M11.5 2.5l2 2L8 10H6V8z",
    plus: "M8 3v10M3 8h10",
    more: "M3 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0M7 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0M11 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
    rename: "M10.5 2.5l3 3L6 13H3v-3zM9 4l3 3",
    trash: "M2.5 4.5h11M6.5 4.5V3h3v1.5M4 4.5l.7 8.6a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.6M6.75 7v4.5M9.25 7v4.5",
    spaces:
      "M3.5 2.5h2.5a1 1 0 0 1 1 1v2.5a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1v-2.5a1 1 0 0 1 1-1z" +
      "M10 2.5h2.5a1 1 0 0 1 1 1v2.5a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1v-2.5a1 1 0 0 1 1-1z" +
      "M3.5 9h2.5a1 1 0 0 1 1 1v2.5a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1v-2.5a1 1 0 0 1 1-1z" +
      "M10 9h2.5a1 1 0 0 1 1 1v2.5a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1v-2.5a1 1 0 0 1 1-1z",
    sidebar: "M2.5 3h11a.5.5 0 0 1 .5.5v9a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5v-9a.5.5 0 0 1 .5-.5zM6 3v10",
    split: "M2.5 3h11a.5.5 0 0 1 .5.5v9a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5v-9a.5.5 0 0 1 .5-.5zM8 3v10",
    home: "M2.5 7.5L8 2.5l5.5 5M4 6.5v6.5a.5.5 0 0 0 .5.5h7a.5.5 0 0 0 .5-.5V6.5M6.5 13.5v-3.5h3v3.5",
    check: "M3.5 8.5l3 3 6-7",
    send: "M8 13V3M4 7l4-4 4 4",
    appearance: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 2v12M8 4.5h4.75M8 8h6M8 11.5h4.75",
    shapes: "M5 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM9 9.5h4.5V14H9zM11.25 2l2.75 4.75H8.5z",
    person: "M8 8a2.75 2.75 0 1 0 0-5.5A2.75 2.75 0 0 0 8 8zM3 13.5c.5-2.5 2.5-4 5-4s4.5 1.5 5 4",
    close: "M4.5 4.5l7 7M11.5 4.5l-7 7",
    "new-tab": "M9 3h4v4M13 3L7.5 8.5M11 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2.5",
    link: "M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1a2.5 2.5 0 0 1-3.5-3.5l1-1",
    copy: "M6 5.5h6.5a.5.5 0 0 1 .5.5v7a.5.5 0 0 1-.5.5H6a.5.5 0 0 1-.5-.5V6a.5.5 0 0 1 .5-.5zM3 10.5v-7a.5.5 0 0 1 .5-.5H10",
    refresh: "M2.5 8a5.5 5.5 0 1 0 1.6-3.9L2.5 5.5M2.5 2.5v3h3",
    history: "M2.5 8a5.5 5.5 0 1 0 1.6-3.9L2.5 5.5M2.5 2.5v3h3M8 5v3.25l2 1.25",
    shield: "M8 2l5 1.75v4c0 3-2.1 5.1-5 6.25-2.9-1.15-5-3.25-5-6.25v-4z",
    block: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM3.75 3.75l8.5 8.5",
    search: "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM14 14l-3.5-3.5",
    sort: "M5 3v10M2.5 10.5L5 13l2.5-2.5M11 13V3M8.5 5.5L11 3l2.5 2.5",
    server:
      "M3 3.5h10a.5.5 0 0 1 .5.5v2.5a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5zM3 9h10a.5.5 0 0 1 .5.5V12a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V9.5A.5.5 0 0 1 3 9zM5 5.25h.01M5 10.75h.01",
    logout:
      "M8.667 8v.007M2 14h12M3.333 14V3.333a1.333 1.333 0 0 1 1.334-1.333h5m1.666 7v5M9.333 4.667h4.667m-2-2l2 2-2 2",
    settings:
      "M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" +
      "M13 8a5 5 0 0 0-.08-.87l1.33-1.04-1.25-2.16-1.57.63a5.04 5.04 0 0 0-1.5-.87L9.68 2H7.18l-.25 1.69c-.54.2-1.05.5-1.5.87l-1.57-.63L2.61 6.1l1.33 1.04a5.1 5.1 0 0 0 0 1.74L2.61 9.91l1.25 2.16 1.57-.63c.45.37.96.67 1.5.87L7.18 14h2.5l.25-1.69c.54-.2 1.05-.5 1.5-.87l1.57.63 1.25-2.16-1.33-1.04c.05-.28.08-.57.08-.87z",
    "prop-text": "M2.5 4h11M2.5 8h8M2.5 12h9.5",
    "prop-number": "M6 2.5L4.5 13.5M11.5 2.5L10 13.5M2.5 6h11M2.5 10h11",
    "prop-checkbox": "M3 3h10a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM5.5 8.2l1.8 1.8 3.4-3.8",
    "prop-date": "M3 4h10a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM5.5 2.5V5M10.5 2.5V5M2 7.5h12",
    "prop-list": "M5.5 4.5h8M5.5 8h8M5.5 11.5h8M2.5 4.5h.01M2.5 8h.01M2.5 11.5h.01",
    users:
      "M6 7.5a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5zM1.75 13.5c.4-2.2 2-3.5 4.25-3.5s3.85 1.3 4.25 3.5" +
      "M10.5 3.2a2.25 2.25 0 0 1 0 4.1M12 10.2c1.2.5 2 1.6 2.25 3.3",
    lock:
      "M4 7.5h8a.5.5 0 0 1 .5.5v5a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5V8a.5.5 0 0 1 .5-.5z" +
      "M5.5 7.5v-2a2.5 2.5 0 0 1 5 0v2",
    download: "M8 2.5v7.5M5 7l3 3 3-3M3 11.5V13a.5.5 0 0 0 .5.5h9a.5.5 0 0 0 .5-.5v-1.5",
    warning: "M7.13 3l-5 8.75A1 1 0 0 0 3 13.25h10a1 1 0 0 0 .87-1.5L8.87 3a1 1 0 0 0-1.74 0zM8 6.5v3M8 11.25h.01",
    info: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 7.25v4M8 5h.01",
    comment: "M3 2.75h10a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H7.25L4.5 13.5v-2.25H3a1 1 0 0 1-1-1v-6.5a1 1 0 0 1 1-1z",
    leave: "M6.5 13.5h-3a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5h3M10.5 11l3-3-3-3M13.5 8h-7",
    "prop-tags": "M2.5 7.8V3.5a1 1 0 0 1 1-1h4.3l5.7 5.7a1 1 0 0 1 0 1.4l-3.9 3.9a1 1 0 0 1-1.4 0zM5.5 5.5h.01",
  } as const;

  export type UiIconName = keyof typeof uiPaths;
</script>

<script lang="ts">
  import { isEmojiIcon } from "../../bridge";
  import { lucideIconOf } from "../icon-catalog";

  let { name, icon = null }: { name: UiIconName; icon?: string | null } = $props();

  const emoji = $derived(icon !== null && isEmojiIcon(icon) ? icon : null);
  const lucide = $derived(icon !== null && emoji === null ? lucideIconOf(icon) : undefined);
  const str = (value: string | number | undefined): string | undefined =>
    typeof value === "string" ? value : undefined;
</script>

{#if emoji !== null}
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <text x="8" y="8" text-anchor="middle" dominant-baseline="central" font-size="12.5">{emoji}</text>
  </svg>
{:else if lucide !== undefined}
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    {#each lucide.node as [tag, attrs], index (index)}
      {#if tag === "path"}
        <path d={str(attrs.d)} />
      {:else if tag === "circle"}
        <circle cx={attrs.cx} cy={attrs.cy} r={attrs.r} fill={str(attrs.fill) ?? "none"} />
      {:else if tag === "rect"}
        <rect x={attrs.x} y={attrs.y} width={attrs.width} height={attrs.height} rx={attrs.rx} ry={attrs.ry} />
      {:else if tag === "line"}
        <line x1={attrs.x1} y1={attrs.y1} x2={attrs.x2} y2={attrs.y2} />
      {:else if tag === "ellipse"}
        <ellipse cx={attrs.cx} cy={attrs.cy} rx={attrs.rx} ry={attrs.ry} />
      {:else if tag === "polyline"}
        <polyline points={str(attrs.points)} />
      {:else if tag === "polygon"}
        <polygon points={str(attrs.points)} />
      {/if}
    {/each}
  </svg>
{:else}
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path
      d={uiPaths[name]}
      fill="none"
      stroke="currentColor"
      stroke-width="1.35"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
{/if}

<style>
  svg {
    display: block;
    flex: none;
  }
</style>
