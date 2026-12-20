// Zero-dependency workspace event contract shared by Bridge, client engine, and sandboxed Electron preload.
export type WorkspaceEvent =
  | { kind: "catalog-changed" }
  | { kind: "space-changed"; spaceId: string }
  | { kind: "note-updated"; spaceId: string; noteId: string; update: Uint8Array; restored?: true }
  | { kind: "comments-changed"; spaceId: string; noteId: string }
  | { kind: "versions-changed"; spaceId: string; noteId: string };

export const isNonEmptyBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array && value.length > 0;

const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0;

export function isWorkspaceEvent(value: unknown): value is WorkspaceEvent {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const kind: unknown = Reflect.get(value, "kind");
  const keyCount = Object.keys(value).length;
  if (kind === "catalog-changed") return keyCount === 1;
  if (kind === "space-changed") return keyCount === 2 && isId(Reflect.get(value, "spaceId"));
  if (kind === "comments-changed" || kind === "versions-changed") {
    return keyCount === 3 && isId(Reflect.get(value, "spaceId")) && isId(Reflect.get(value, "noteId"));
  }
  if (kind === "note-updated") {
    const hasRestored = Object.hasOwn(value, "restored");
    const restoredValid = !hasRestored || Reflect.get(value, "restored") === true;
    return (
      keyCount === (hasRestored ? 5 : 4) &&
      restoredValid &&
      isId(Reflect.get(value, "spaceId")) &&
      isId(Reflect.get(value, "noteId")) &&
      isNonEmptyBytes(Reflect.get(value, "update"))
    );
  }
  return false;
}
