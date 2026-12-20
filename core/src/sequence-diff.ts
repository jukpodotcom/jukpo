// Aligns two sequences of JSON values by content, keyed by canonical JSON text, for Version diffs and restores.
// Hides the dynamic-programming table and the O(N log N) unique-anchor fallback used for very long middles.

/** Cells of the alignment table past which the differing middles fall back to unique-anchor alignment. */
const maxCells = 4_000_000;

/**
 * Index pairs `[i, j]` with `a[i] === b[j]`, increasing in both, forming a longest common subsequence of `a` and `b`
 * (or, when their differing middles exceed `maxCells`, a patience-style alignment around unique anchors).
 */
export function commonSubsequence(a: readonly string[], b: readonly string[]): [number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i++) pairs.push([i, i]);
  const rows = endA - start;
  const columns = endB - start;
  if (rows > 0 && columns > 0 && (rows + 1) * (columns + 1) <= maxCells) {
    const width = columns + 1;
    // `table[i * width + j]` is the length of the longest common subsequence of the middles from `i` and `j` on.
    const table = new Uint32Array((rows + 1) * width);
    const at = (i: number, j: number): number => table[i * width + j] ?? 0;
    for (let i = rows - 1; i >= 0; i--) {
      for (let j = columns - 1; j >= 0; j--) {
        table[i * width + j] =
          a[start + i] === b[start + j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
      }
    }
    let i = 0;
    let j = 0;
    while (i < rows && j < columns) {
      if (a[start + i] === b[start + j]) {
        pairs.push([start + i, start + j]);
        i++;
        j++;
      } else if (at(i + 1, j) >= at(i, j + 1)) {
        i++;
      } else {
        j++;
      }
    }
  } else if (rows > 0 && columns > 0) {
    for (const pair of uniqueAnchors(a, b, start, endA, endB)) pairs.push(pair);
  }
  for (let k = 0; endA + k < a.length; k++) pairs.push([endA + k, endB + k]);
  return pairs;
}

// Patience-style O(N log N) fallback for long middles: aligns items unique on both sides via LIS, then expands into
// matching neighbors so unchanged middle Blocks stay intact even on multi-thousand-Block Pages.
function uniqueAnchors(
  a: readonly string[],
  b: readonly string[],
  start: number,
  endA: number,
  endB: number,
): [number, number][] {
  const indexA = new Map<string, number>();
  for (let i = start; i < endA; i++) {
    const key = a[i] ?? "";
    indexA.set(key, indexA.has(key) ? -1 : i);
  }
  const indexB = new Map<string, number>();
  for (let j = start; j < endB; j++) {
    const key = b[j] ?? "";
    indexB.set(key, indexB.has(key) ? -1 : j);
  }
  const matches: [number, number][] = [];
  for (let i = start; i < endA; i++) {
    const key = a[i] ?? "";
    if (indexA.get(key) !== i) continue;
    const j = indexB.get(key);
    if (j !== undefined && j >= start) matches.push([i, j]);
  }
  if (matches.length === 0) return greedyAlign(a, b, start, start, endA, endB);
  // Longest increasing subsequence on `j` in `matches` (which is already sorted by `i`).
  const tails: number[] = [];
  const prev = new Int32Array(matches.length).fill(-1);
  for (let k = 0; k < matches.length; k++) {
    const j = matches[k]?.[1] ?? 0;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((matches[tails[mid] ?? 0]?.[1] ?? 0) < j) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[k] = tails[lo - 1] ?? -1;
    tails[lo] = k;
  }
  const anchors: [number, number][] = [];
  for (let cur = tails[tails.length - 1] ?? -1; cur >= 0; cur = prev[cur] ?? -1) {
    const match = matches[cur];
    if (match !== undefined) anchors.push(match);
  }
  anchors.reverse();
  // Expand each anchor into matching adjacent blocks within its gap.
  const expanded: [number, number][] = [];
  let minA = start;
  let minB = start;
  for (let idx = 0; idx < anchors.length; idx++) {
    const [ai, aj] = anchors[idx] ?? [start, start];
    const [nextA, nextB] = anchors[idx + 1] ?? [endA, endB];
    let loA = ai;
    let loB = aj;
    while (loA > minA && loB > minB && a[loA - 1] === b[loB - 1]) {
      loA--;
      loB--;
    }
    let hiA = ai;
    let hiB = aj;
    while (hiA + 1 < nextA && hiB + 1 < nextB && a[hiA + 1] === b[hiB + 1]) {
      hiA++;
      hiB++;
    }
    if (loA > minA && loB > minB) {
      for (const pair of greedyAlign(a, b, minA, minB, loA, loB)) expanded.push(pair);
    }
    for (let offset = 0; loA + offset <= hiA; offset++) {
      expanded.push([loA + offset, loB + offset]);
    }
    minA = hiA + 1;
    minB = hiB + 1;
  }
  if (minA < endA && minB < endB) {
    for (const pair of greedyAlign(a, b, minA, minB, endA, endB)) expanded.push(pair);
  }
  return expanded;
}

// Linear fallback when a long middle has no unique anchors (e.g. thousands of identical paragraphs).
function greedyAlign(
  a: readonly string[],
  b: readonly string[],
  startA: number,
  startB: number,
  endA: number,
  endB: number,
): [number, number][] {
  const queues = new Map<string, { indices: number[]; head: number }>();
  for (let j = startB; j < endB; j++) {
    const key = b[j] ?? "";
    let entry = queues.get(key);
    if (entry === undefined) {
      entry = { indices: [], head: 0 };
      queues.set(key, entry);
    }
    entry.indices.push(j);
  }
  const pairs: [number, number][] = [];
  let lastJ = startB - 1;
  for (let i = startA; i < endA; i++) {
    const entry = queues.get(a[i] ?? "");
    if (entry === undefined) continue;
    while (entry.head < entry.indices.length && (entry.indices[entry.head] ?? -1) <= lastJ) entry.head++;
    const j = entry.indices[entry.head];
    if (j !== undefined) {
      pairs.push([i, j]);
      lastJ = j;
      entry.head++;
    }
  }
  return pairs;
}

/** JSON text of `value` with every object's keys sorted, so equal values always encode to equal text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortedKeys(value));
}

function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (typeof value !== "object" || value === null) return value;
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(entries.map(([key, item]) => [key, sortedKeys(item)]));
}
