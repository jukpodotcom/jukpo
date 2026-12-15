// Reactive multi-holder live title claims so closing one split editor keeps a surviving editor's unsaved title.
import { SvelteMap } from "svelte/reactivity";

export type LiveTitles = {
  claim(noteId: string, title: string | null, holder: string): void;
  titleFor(noteId: string): string | undefined;
};

export function createLiveTitles(): LiveTitles {
  const claims = new SvelteMap<string, SvelteMap<string, string>>();
  return {
    claim(noteId, title, holder) {
      if (title === null) {
        const holders = claims.get(noteId);
        if (holders === undefined) return;
        holders.delete(holder);
        if (holders.size === 0) claims.delete(noteId);
        return;
      }
      let holders = claims.get(noteId);
      if (holders === undefined) {
        holders = new SvelteMap<string, string>();
        claims.set(noteId, holders);
      }
      holders.delete(holder);
      holders.set(holder, title);
    },
    titleFor(noteId) {
      const holders = claims.get(noteId);
      if (holders === undefined || holders.size === 0) return undefined;
      let latest: string | undefined;
      for (const value of holders.values()) latest = value;
      return latest;
    },
  };
}
