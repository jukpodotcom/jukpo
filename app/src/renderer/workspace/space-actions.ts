// The Space actions a Member's role and the Space's edge state allow, listed the same way by every Space menu.
import type { SpaceSummary } from "../../bridge";
import { spaceCapabilities } from "../space-access";
import type { MenuAction } from "./ContextMenu.svelte";

/** A Space-wide action, each opening its own dialog. */
export type SpaceAction = "share" | "edit" | "leave" | "delete" | "refused";

/** Whether `action` applies to the Space as it stands, so a dialog closes once a sync takes it away. */
export function allowsSpaceAction(space: SpaceSummary, action: SpaceAction): boolean {
  const can = spaceCapabilities(space);
  switch (action) {
    case "share":
      return can.canViewMembers;
    case "edit":
      return can.canManageSpace;
    case "leave":
      return can.canLeave;
    case "delete":
      return can.canDelete;
    case "refused":
      return can.canReviewRefusedEdits;
  }
}

/** Whether any Space action applies, so a Space with none shows no options button. */
export function hasSpaceActions(space: SpaceSummary): boolean {
  return spaceActions.some((action) => allowsSpaceAction(space, action));
}

const spaceActions: readonly SpaceAction[] = ["refused", "share", "edit", "leave", "delete"];

export function spaceMenuActions(space: SpaceSummary, run: (action: SpaceAction) => void): MenuAction[] {
  const manages = spaceCapabilities(space).canManageSpace;
  // Leaving and deleting sit in a group of their own, so neither is picked by a slip of the pointer.
  const entries: { action: SpaceAction; label: string; icon: NonNullable<MenuAction["icon"]>; parting: boolean }[] = [
    { action: "refused", label: "Review unsaved changes…", icon: "warning", parting: false },
    { action: "share", label: manages ? "Share…" : "Members…", icon: "users", parting: false },
    { action: "edit", label: "Edit space…", icon: "shapes", parting: false },
    { action: "leave", label: "Leave space…", icon: "leave", parting: true },
    { action: "delete", label: "Delete space…", icon: "trash", parting: true },
  ];
  const allowed = entries.filter((entry) => allowsSpaceAction(space, entry.action));
  return allowed.map((entry, index) => ({
    label: entry.label,
    icon: entry.icon,
    dividerBefore: index > 0 && entry.parting && allowed[index - 1]?.parting === false,
    destructive: entry.action === "delete",
    run: () => run(entry.action),
  }));
}
