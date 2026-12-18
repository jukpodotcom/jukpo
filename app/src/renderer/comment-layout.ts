// Vertical placement for margin comment cards beside a Page: lines each anchored card up with its highlighted text
// without overlaps, pulls the active card to its text, and stacks detached cards cleanly underneath.

export type MarginItem = {
  readonly id: string;
  /** Desired y coordinate inside the margin canvas, or undefined when the thread's words are gone. */
  readonly anchorTop: number | undefined;
  /** Document position used to break ties when two spans sit on the same line. */
  readonly anchorPos: number;
  /** Rendered height of the card in pixels. */
  readonly height: number;
};

export type MarginLayout = {
  readonly positions: ReadonlyMap<string, number>;
  readonly totalHeight: number;
};

const defaultGap = 10;

/**
 * Places margin cards without overlap. Anchored cards sort top-to-bottom by their text; when `activeId` is anchored,
 * it stays aligned with its text (clamped at `minTop`), pushing cards above upward and cards below downward. Detached
 * cards stack below the last anchored card.
 */
export function layoutMarginComments(
  items: readonly MarginItem[],
  options: { activeId?: string; minTop?: number; gap?: number } = {},
): MarginLayout {
  const minTop = options.minTop ?? 0;
  const gap = options.gap ?? defaultGap;
  const indexed = items.map((item, order) => ({ ...item, order }));
  const anchored = indexed
    .filter((item): item is typeof item & { anchorTop: number } => item.anchorTop !== undefined)
    .toSorted((a, b) => a.anchorTop - b.anchorTop || a.anchorPos - b.anchorPos || a.order - b.order);
  const detached = indexed.filter((item) => item.anchorTop === undefined);

  const tops = new Array<number>(anchored.length).fill(minTop);
  const activeIndex = options.activeId === undefined ? -1 : anchored.findIndex((item) => item.id === options.activeId);

  if (activeIndex >= 0) {
    const active = anchored[activeIndex];
    if (active !== undefined) {
      tops[activeIndex] = Math.max(minTop, active.anchorTop);
      // Pack cards above the active card upward so they stay close to their text without touching the active card.
      for (let i = activeIndex - 1; i >= 0; i--) {
        const item = anchored[i];
        const nextTop = tops[i + 1];
        if (item === undefined || nextTop === undefined) continue;
        tops[i] = Math.min(item.anchorTop, nextTop - item.height - gap);
      }
      // If packing upward pushed the top card above `minTop`, push downward from `minTop` so nothing clips.
      let floor = minTop;
      for (let i = 0; i < anchored.length; i++) {
        const item = anchored[i];
        const placed = tops[i];
        if (item === undefined || placed === undefined) continue;
        const clamped = i <= activeIndex ? Math.max(floor, placed) : Math.max(floor, item.anchorTop);
        tops[i] = clamped;
        floor = clamped + item.height + gap;
      }
    }
  } else {
    let floor = minTop;
    for (let i = 0; i < anchored.length; i++) {
      const item = anchored[i];
      if (item === undefined) continue;
      const top = Math.max(floor, item.anchorTop);
      tops[i] = top;
      floor = top + item.height + gap;
    }
  }

  const positions = new Map<string, number>();
  let bottom = minTop;
  for (let i = 0; i < anchored.length; i++) {
    const item = anchored[i];
    const top = tops[i];
    if (item === undefined || top === undefined) continue;
    positions.set(item.id, Math.round(top));
    bottom = Math.max(bottom, top + item.height);
  }

  let detachedTop = anchored.length > 0 ? bottom + gap * 2 : minTop;
  for (const item of detached) {
    positions.set(item.id, Math.round(detachedTop));
    detachedTop += item.height + gap;
    bottom = Math.max(bottom, detachedTop - gap);
  }

  return { positions, totalHeight: Math.ceil(bottom) };
}
