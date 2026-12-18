// What the signed-in Account may do in a Space and which edge state it should be told about, judged from its summary
// alone, so every view agrees on when a Reader, a Held Space, a Lease lock, or refused edits disable a control.
import type { SpaceSummary } from "../bridge";

export type SpaceCapabilities = {
  /** Change Pages, Folders, and the Trash. */
  canEdit: boolean;
  /** Comment on Pages and reply to or resolve threads: any Member, a Reader or one whose edits were refused too. */
  canComment: boolean;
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
  /** Open the refused-edits review and export dialog (N13). */
  canReviewRefusedEdits: boolean;
};

/** The strip a Space's sheet shows for non-blocking edge states, loudest first; a Lease lock uses the unlock gate. */
export type SpaceBanner =
  { kind: "lost" } | { kind: "held" } | { kind: "refused-read-only" } | { kind: "refused-notes" } | undefined;

/** The compact state badge shown on Space tiles and Home cards, loudest first. */
export type SpaceBadge =
  | { kind: "locked"; label: string }
  | { kind: "unsaved"; label: string }
  | { kind: "read-only"; label: string }
  | undefined;

export function spaceCapabilities(space: SpaceSummary): SpaceCapabilities {
  const { role, locked, held, refusal } = space;
  const writable = !locked && !held && refusal === null;
  return {
    canEdit: writable && (role === "owner" || role === "editor"),
    canComment: !locked && !held && refusal !== "not-a-member",
    canManageSpace: writable && role === "owner",
    canViewMembers: !locked && refusal !== "not-a-member",
    canLeave: !locked && !held && refusal !== "not-a-member" && (role !== "owner" || space.shared),
    canDelete: writable && role === "owner",
    canBrowse: !locked,
    canReviewRefusedEdits: !locked && space.hasRefusedEdits,
  };
}

export function spaceBannerFor(space: SpaceSummary): SpaceBanner {
  if (space.locked) return undefined;
  if (space.refusal === "not-a-member") return { kind: "lost" };
  if (space.held) return { kind: "held" };
  if (space.refusal === "read-only") return { kind: "refused-read-only" };
  if (space.hasRefusedEdits) return { kind: "refused-notes" };
  return undefined;
}

export function spaceBadgeFor(space: SpaceSummary): SpaceBadge {
  if (space.locked) return { kind: "locked", label: "Locked" };
  if (space.hasRefusedEdits) return { kind: "unsaved", label: "Unsaved changes" };
  if (space.held) return { kind: "read-only", label: "Read-only" };
  return undefined;
}

/** Whether the Page path shows the quiet `Read-only` pill (when no louder Space banner already explains it). */
export function showsReadOnlyTag(space: SpaceSummary): boolean {
  return space.role === "reader" && !space.locked && spaceBannerFor(space) === undefined;
}
