// Zero-dependency workspace event contract shared by Bridge, client engine, and sandboxed Electron preload.
export type WorkspaceEvent =
  | { kind: "catalog-changed" }
  | { kind: "space-changed"; spaceId: string }
  /** A merged Yjs update from the Server for one Note, already saved locally. */
  | { kind: "note-changed"; spaceId: string; noteId: string; update: Uint8Array };

export function isWorkspaceEvent(value: unknown): value is WorkspaceEvent {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const kind: unknown = Reflect.get(value, "kind");
  const keyCount = Object.keys(value).length;
  if (kind === "catalog-changed") return keyCount === 1;
  if (kind === "space-changed") return keyCount === 2 && isId(Reflect.get(value, "spaceId"));
  if (kind === "note-changed") {
    const update: unknown = Reflect.get(value, "update");
    return (
      keyCount === 4 &&
      isId(Reflect.get(value, "spaceId")) &&
      isId(Reflect.get(value, "noteId")) &&
      update instanceof Uint8Array &&
      update.byteLength > 0
    );
  }
  return false;
}

const isId = (value: unknown): boolean => typeof value === "string" && value.length > 0;
