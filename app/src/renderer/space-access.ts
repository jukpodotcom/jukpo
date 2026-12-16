// What the signed-in Account may do in a Space and which edge state it should be told about, judged from its summary
// alone, so every view agrees on when a Reader, a Held Space, a Lease lock, or refused edits disable a control.
import type { SpaceSummary } from "../bridge";

export type SpaceCapabilities = {
  /** Change Pages, Folders, and the Trash. */
  canEdit: boolean;
  /** Change the Space's Look and Members. */
  canManageSpace: boolean;
  /** See the member list (M11). */
  canViewMembers: boolean;
  /** Leave, or as the Owner of a shared Space, hand it over and leave (M15, M16). */
  canLeave: boolean;
  /** Delete the Space for every Member (D1). */
  canDelete: boolean;
  /** Open the Space's Pages and tree at all; a Lease lock hides them until unlocked (D7). */
  canBrowse: boolean;
};

/** The edge state a Space's sheet explains, loudest first; undefined when the Space works as its role says. */
export type SpaceBanner =
  | { kind: "locked" }
  | { kind: "lost" }
  | { kind: "held" }
  | { kind: "refused-read-only" }
  | { kind: "refused-notes" }
  | undefined;

export function spaceCapabilities(space: SpaceSummary): SpaceCapabilities {
  const { role, locked, held, refusal } = space;
  const writable = !locked && !held && refusal === null;
  return {
    canEdit: writable && (role === "owner" || role === "editor"),
    canManageSpace: writable && role === "owner",
    canViewMembers: !locked && refusal !== "not-a-member",
    canLeave: !locked && !held && refusal !== "not-a-member" && (role !== "owner" || space.shared),
    canDelete: writable && role === "owner",
    canBrowse: !locked,
  };
}

export function spaceBannerFor(space: SpaceSummary): SpaceBanner {
  if (space.locked) return { kind: "locked" };
  if (space.refusal === "not-a-member") return { kind: "lost" };
  if (space.held) return { kind: "held" };
  if (space.refusal === "read-only") return { kind: "refused-read-only" };
  if (space.hasRefusedEdits) return { kind: "refused-notes" };
  return undefined;
}
