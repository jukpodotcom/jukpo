/** Where highlighted passages sit in a run of plain text: the first place each is found, with overlapping and touching ones merged into one span, in order. */
export function markSpans(text: string, marks: readonly string[]): [number, number][] {
  const found: [number, number][] = [];
  for (const m of marks) {
    const at = m === "" ? -1 : text.indexOf(m);
    if (at >= 0) found.push([at, at + m.length]);
  }
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: [number, number][] = [];
  for (const span of found) {
    const last = out[out.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else out.push([...span]);
  }
  return out;
}
