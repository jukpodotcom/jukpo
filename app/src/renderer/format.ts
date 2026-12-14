// Shared display formatting for workspace views: relative edit timestamps and Space role labels.
import type { SpaceRole } from "../bridge";

export const roleLabels: Record<SpaceRole, string> = {
  owner: "Owner",
  editor: "Editor",
  reader: "Reader",
};

export function formatEdited(timestamp: number, current: number): string {
  const deltaSeconds = Math.max(0, Math.floor((current - timestamp) / 1000));
  if (deltaSeconds < 60) return "Just now";
  const minutes = Math.floor(deltaSeconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
