/**
 * How UI state flows. The core is the source of truth: `createWorkspace` (core/workspace/workspace.ts) holds the
 * record's Spaces, the sidebar, the route and the appearance, and every change is an intent on the object that owns it.
 * This file is the whole of React's side of that: a context carrying the workspace, `useSnapshot`, and `useStore` for
 * any of the core's own stores, so there is no Redux and no second copy.
 *
 * A component's own `useState` holds only what no one else needs and the core should not remember (an open menu, text
 * being typed, a drag). Anything that survives a restart, or that two screens must agree on, is the workspace's.
 */
import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import type { IdeaSession, SittingState, Snapshot, SpaceWork, TutorState, Workspace } from "../../core";

const Context = createContext<Workspace | null>(null);

export function WorkspaceProvider({ workspace, children }: { workspace: Workspace; children: ReactNode }) {
  return <Context.Provider value={workspace}>{children}</Context.Provider>;
}

export function useWorkspace(): Workspace {
  const workspace = useContext(Context);
  if (!workspace) throw new Error("useWorkspace outside a WorkspaceProvider");
  return workspace;
}

export function useSnapshot(): Snapshot {
  const workspace = useWorkspace();
  return useSyncExternalStore(workspace.subscribe, workspace.snapshot);
}

/** What a store of the core's offers React: its state, and word when that state is replaced. */
interface Store<S> {
  subscribe(listener: () => void): () => void;
  state(): S;
}

/**
 * One of the core's stores as React state, on its own subscription: a streamed chunk redraws what shows that store, not
 * the window. Given `select`, only what it picks is watched; it must give the same value for the same state (a field,
 * a boolean), never a new object.
 */
export function useStore<S>(store: Store<S>): S;
export function useStore<S, T>(store: Store<S>, select: (state: S) => T): T;
export function useStore<S>(store: Store<S>, select: (state: S) => unknown = (state) => state): unknown {
  return useSyncExternalStore(store.subscribe, () => select(store.state()));
}

/** The work in progress (the New space form, areas being opened); `select` as in `useStore`. */
export function useWork(): SpaceWork;
export function useWork<T>(select: (work: SpaceWork) => T): T;
export function useWork<T>(select?: (work: SpaceWork) => T): SpaceWork | T {
  return useStore<SpaceWork, SpaceWork | T>(useWorkspace().work, select ?? ((w) => w));
}

/** The tutor's reply on the idea page, if there is one: see core/tutor. */
export function useTutor(): TutorState | null {
  return useStore(useWorkspace().tutor);
}

/** The idea being studied (its session, if its page is open): see core/study/study.ts. */
export function useStudy(): IdeaSession | null {
  return useStore(useWorkspace().study);
}

/** The sitting under way, if there is one: see core/study/sittings.ts. */
export function useSitting(): SittingState | null {
  return useStore(useWorkspace().sittings);
}
