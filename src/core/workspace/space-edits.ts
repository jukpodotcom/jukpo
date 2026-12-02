/**
 * What the learner changes of a Space as a whole, written to the record: its name, icon, colour and bridges, and the
 * read that shows them. A name is trimmed, and an empty one or the one it has writes nothing; renaming in place ends
 * when the name is committed, written or not. No method throws: a failure is `snapshot().notice` and the change is
 * not shown as made.
 */
import type { BridgeId, SpaceId } from "../ids";
import type { BridgeChange, SpaceChange } from "../types";
import type { Listing } from "./listing";
import type { WindowState } from "./state";

export interface SpaceEdits {
  rename(id: SpaceId, title: string): Promise<void>;
  setStyle(id: SpaceId, style: Pick<SpaceChange, "icon" | "colour">): Promise<void>;
  setBridge(bridge: BridgeId, change: BridgeChange): Promise<void>;
}

export function createSpaceEdits(state: WindowState, listing: Listing): SpaceEdits {
  return {
    async rename(id, title) {
      const text = title.trim();
      state.set({ editing: null });
      if (!text || state.snapshot().spaces.find((s) => s.id === id)?.title === text) return;
      await listing.act((r) => r.space(id).outline.set(id, { title: text }));
    },
    async setStyle(id, style) {
      await listing.act((r) => r.space(id).outline.set(id, style));
    },
    async setBridge(bridge, change) {
      await listing.act((r) => r.setBridge(bridge, change));
    },
  };
}
