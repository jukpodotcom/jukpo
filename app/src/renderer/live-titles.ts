// Multi-holder live title claims so closing one split editor keeps a surviving editor's unsaved title.

export function latestLiveTitle(
  claims: ReadonlyMap<string, ReadonlyMap<string, string>>,
  noteId: string,
): string | undefined {
  const holders = claims.get(noteId);
  if (holders === undefined || holders.size === 0) return undefined;
  let latest: string | undefined;
  for (const value of holders.values()) latest = value;
  return latest;
}

export function setLiveTitleClaim(
  claims: Map<string, Map<string, string>>,
  noteId: string,
  title: string | null,
  holder: string,
  createHolderMap: () => Map<string, string> = () => new Map(),
): void {
  if (title === null) {
    const holders = claims.get(noteId);
    if (holders === undefined) return;
    holders.delete(holder);
    if (holders.size === 0) claims.delete(noteId);
    return;
  }
  let holders = claims.get(noteId);
  if (holders === undefined) {
    holders = createHolderMap();
    claims.set(noteId, holders);
  }
  holders.delete(holder);
  holders.set(holder, title);
}
