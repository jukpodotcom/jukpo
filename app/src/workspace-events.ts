// Zero-dependency workspace event contract shared by Bridge, client engine, and sandboxed Electron preload.
export type WorkspaceEvent = { kind: "catalog-changed" } | { kind: "space-changed"; spaceId: string };

export function isWorkspaceEvent(value: unknown): value is WorkspaceEvent {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const kind: unknown = Reflect.get(value, "kind");
  if (kind === "catalog-changed") return Object.keys(value).length === 1;
  if (kind === "space-changed") {
    const spaceId: unknown = Reflect.get(value, "spaceId");
    return Object.keys(value).length === 2 && typeof spaceId === "string" && spaceId.length > 0;
  }
  return false;
}
