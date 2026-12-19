// Aligns two sequences of JSON values by content, keyed by canonical JSON text, for Version diffs and restores.
// Hides the dynamic-programming table and the size cap past which two long middles are treated as sharing nothing.

/** Cells of the alignment table past which the differing middles of two sequences are not aligned at all. */
const maxCells = 4_000_000;

/**
 * Index pairs `[i, j]` with `a[i] === b[j]`, increasing in both, forming a longest common subsequence of `a` and `b`
 * (or, when their differing middles are too long to align, just their common prefix and suffix).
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
  }
  for (let k = 0; endA + k < a.length; k++) pairs.push([endA + k, endB + k]);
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
