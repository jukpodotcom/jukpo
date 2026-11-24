/** The splits store (core/spaces/splits.ts) as React state: its own subscription, so a streamed plan redraws only what shows it. */
import { useSyncExternalStore } from "react";
import type { SplitsState } from "../../core";
import { useWorkspace } from "../app/workspace";

export function useSplits(): SplitsState {
  const { splits } = useWorkspace();
  return useSyncExternalStore(splits.subscribe, splits.state);
}
