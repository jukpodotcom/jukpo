/**
 * How UI state flows. The core is the source of truth: `createWorkspace`
 * (core/workspace/workspace.ts) holds the record's Spaces, the sidebar, the route and the
 * appearance, and every change is one of its methods. This file is the whole of
 * React's side of that: a context that carries the workspace and a hook that
 * subscribes to it (`useSyncExternalStore`), so a component reads
 * `useSnapshot()` and calls `useWorkspace().someIntent()`, and there is no
 * Redux and no second copy.
 *
 * What stays in a component's own `useState` is only what no one else needs
 * and the core should not remember: whether a menu or the search is open, what
 * has been typed in a field, whether the sidebar is collapsed, a drag in
 * progress. Anything that survives a restart, or that two screens must agree on,
 * is the workspace's.
 *
 * This folder (`app/`) is the wiring every screen shares: the one core
 * (`core.ts`), this subscription, a screen's reads of the record (`useRead.ts`),
 * the system's reduced motion, and the words (`words.ts`, the one place for the
 * window's wording).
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

/**
 * The work in progress (the New space form, areas being opened). Its own subscription: a streamed chunk redraws what shows it, not the sidebar and the window.
 * Given `select`, only what it picks is watched: a component that needs one fact (is the form open) is drawn again only when that fact changes.
 * `select` must give the same value for the same state (a field of it, a boolean), never a new object.
 */
export function useWork(): SpaceWork;
export function useWork<T>(select: (work: SpaceWork) => T): T;
export function useWork<T>(select: (work: SpaceWork) => T = (work) => work as T): T {
  const { work } = useWorkspace();
  return useSyncExternalStore(work.subscribe, () => select(work.state()));
}

/** The tutor's reply on the idea page, if there is one: see core/tutor. */
export function useTutor(): TutorState | null {
  const { tutor } = useWorkspace();
  return useSyncExternalStore(tutor.subscribe, tutor.state);
}

/** The idea being studied (its session, if its page is open): see core/study/study.ts. */
export function useStudy(): IdeaSession | null {
  const { study } = useWorkspace();
  return useSyncExternalStore(study.subscribe, study.state);
}

/** The sitting under way, if there is one: see core/study/sittings.ts. */
export function useSitting(): SittingState | null {
  const { sittings } = useWorkspace();
  return useSyncExternalStore(sittings.subscribe, sittings.state);
}
