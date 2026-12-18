// A Space's folder/note hierarchy, Icons, and Trash as a Yjs CRDT with Lamport-stamped fields and an incremental index.
import * as Y from "yjs";

/** Encoded state of an empty Space with no Notes or Folders. */
export const emptyTreeState: Uint8Array = Y.encodeStateAsUpdate(new Y.Doc());

/** Note IDs whose creation is carried in `update` itself (works on incremental deltas at any clock and checkpoints). */
export function noteIdsInTreeUpdate(update: Uint8Array): Set<string> {
  const { structs } = Y.decodeUpdate(update);
  const addedEntries = new Map<string, string>();
  for (const struct of structs) {
    if (struct instanceof Y.Item && Object.is(struct.parent, itemsKey) && typeof struct.parentSub === "string") {
      addedEntries.set(`${struct.id.client}:${struct.id.clock}`, struct.parentSub);
    }
  }
  const notes = new Set<string>();
  if (addedEntries.size === 0) return notes;
  for (const struct of structs) {
    if (
      struct instanceof Y.Item &&
      struct.parent instanceof Y.ID &&
      struct.parentSub === "kind" &&
      struct.content instanceof Y.ContentAny &&
      struct.content.arr[0] === "note"
    ) {
      const noteId = addedEntries.get(`${struct.parent.client}:${struct.parent.clock}`);
      if (noteId !== undefined) notes.add(noteId);
    }
  }
  return notes;
}

/** A Note or Folder in the tree, identified by its kind and ID. */
export type TreeItem = { kind: "note" | "folder"; id: string };

/**
 * A single user edit to the tree. Throws without mutating on missing/erased items, non-live parents, moving a Folder
 * into itself, or erasing an item that is not in the Trash.
 */
export type TreeEdit =
  | { type: "addNote"; id: string; parent: string | null; at: number }
  | { type: "addFolder"; id: string; parent: string | null; name: string; at: number }
  | { type: "move"; item: TreeItem; parent: string | null }
  | { type: "rename"; folder: string; name: string }
  | { type: "setIcon"; item: TreeItem; icon: string | null }
  | { type: "delete"; item: TreeItem; at: number }
  | { type: "restore"; item: TreeItem }
  | { type: "erase"; item: TreeItem }
  | { type: "emptyTrash" };

/**
 * Lookup of each Note's Yjs state by ID: `Uint8Array` when loaded, `"erased"` when permanently erased by the Server,
 * or `undefined` when this Device has not loaded the Note's state.
 */
export type NoteStates = (id: string) => Uint8Array | "erased" | undefined;

/** Placement and Trash status of an item in the rendered tree. */
export type PlacedItem = {
  id: string;
  parent: string | null;
  icon: string | null;
  createdAt: number | null;
  deletedAt: number | null;
};

export type FolderView = PlacedItem & { name: string };

export type TrashEntry = {
  item: TreeItem;
  parent: string | null;
  deletedAt: number;
  notes: string[];
};

export type TreeView = {
  folders: FolderView[];
  notes: PlacedItem[];
  erasedNotes: string[];
  trash: TrashEntry[];
};

const itemsKey = "items";
const stampFields = ["parent", "name", "icon", "restored"] as const;

type StampField = (typeof stampFields)[number];
type FieldStamps = Record<StampField, string>;
type FieldSeqs = Record<StampField, number>;
type Deletion = { id: string; at: number; edits: FieldStamps; seen: Uint8Array | undefined };

type Entry = {
  item: TreeItem;
  fields: Y.Map<unknown>;
  deletions: Y.Map<unknown>;
  parent: string | null;
  name: string;
  icon: string | null;
  stamps: FieldStamps;
  seqs: FieldSeqs;
  createdAt: number | null;
  erased: boolean;
};

/** A Space's tree kept open across edits and reads, maintaining an incremental index over its Yjs state. */
export class SpaceTree {
  readonly #doc = new Y.Doc();
  readonly #items: Y.Map<unknown>;
  readonly #entries = new Map<string, Entry>();
  readonly #treeErasedNotes = new Set<string>();
  readonly #withDeletions = new Set<string>();
  readonly #snapshotCache = new WeakMap<Uint8Array, Y.Snapshot | null>();
  readonly #observer: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;

  #sortedIds: string[] = [];
  #sortedDirty = true;
  #parents = new Map<string, string | undefined>();
  #children = new Map<string, string[]>();
  #hierarchyDirty = true;

  /** Throws if `state` is not a valid Yjs update. Pass `client` per session to avoid growing the Yjs state vector. */
  constructor(state: Uint8Array, client?: number) {
    Y.applyUpdate(this.#doc, state);
    if (client !== undefined) this.#doc.clientID = client;
    this.#items = this.#doc.getMap<unknown>(itemsKey);
    this.#loadAll();
    this.#observer = (events) => {
      const touched = new Set<string>();
      for (const event of events) {
        if (event.target === this.#items && event instanceof Y.YMapEvent) {
          for (const key of event.keysChanged) touched.add(key);
        } else if (event.path.length > 0 && typeof event.path[0] === "string") {
          touched.add(event.path[0]);
        }
      }
      for (const id of touched) this.#syncEntry(id);
    };
    this.#items.observeDeep(this.#observer);
  }

  /** Applies `edit` in one transaction and returns the resulting Yjs delta, or undefined if nothing changed. */
  edit(edit: TreeEdit, notes: NoteStates): Uint8Array | undefined {
    let made: Uint8Array | undefined;
    const capture = (update: Uint8Array) => {
      made = update;
    };
    this.#doc.on("update", capture);
    try {
      this.#doc.transact(() => this.#applyEdit(edit, notes));
    } finally {
      this.#doc.off("update", capture);
    }
    return made;
  }

  /** Merges a remote Yjs update in any order; throws if `update` is invalid. */
  apply(update: Uint8Array): void {
    Y.applyUpdate(this.#doc, update);
  }

  /** Computes the deterministic tree view from the current tree state and loaded Note states. */
  view(notes: NoteStates): TreeView {
    const sortedIds = this.#getSortedIds();
    const { parents, children } = this.#getHierarchy();

    const deletions = new Map<string, Deletion>();
    for (const id of this.#withDeletions) {
      const entry = this.#entries.get(id);
      if (entry === undefined) continue;
      if (entry.item.kind === "note" && notes(id) === "erased") continue;
      const deletion = this.#standingDeletion(entry, notes);
      if (deletion !== undefined) deletions.set(id, deletion);
    }

    const isLive = (id: string) => !deletions.has(id);
    const shownParent = (id: string): string | null => {
      const parentId = parents.get(id);
      return parentId !== undefined && isLive(parentId) ? parentId : null;
    };
    const deletedTogether = (a: string, b: string): boolean => {
      const deletion = deletions.get(a);
      return deletion !== undefined && deletion.id === deletions.get(b)?.id;
    };

    const folders: FolderView[] = [];
    const liveNotes: PlacedItem[] = [];
    const erasedNotes = [...this.#treeErasedNotes];
    const trash: TrashEntry[] = [];

    for (const id of sortedIds) {
      const entry = this.#entries.get(id);
      if (entry === undefined) continue;
      if (entry.item.kind === "note" && notes(id) === "erased") {
        erasedNotes.push(id);
        continue;
      }

      const deletion = deletions.get(id);
      const parent = shownParent(id);
      const placed: PlacedItem = {
        id,
        parent,
        icon: entry.icon,
        createdAt: entry.createdAt,
        deletedAt: deletion?.at ?? null,
      };

      if (entry.item.kind === "folder") {
        folders.push({ ...placed, name: entry.name });
      } else {
        liveNotes.push(placed);
      }

      const rawParent = parents.get(id);
      if (deletion !== undefined && (rawParent === undefined || !deletedTogether(rawParent, id))) {
        const takenNotes: string[] = [];
        const stack = [...(children.get(id) ?? [])];
        for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
          const child = this.#entries.get(current);
          if (child === undefined) continue;
          if (child.item.kind === "note" && notes(current) === "erased") continue;
          if (!deletedTogether(current, id)) continue;
          if (child.item.kind === "note") takenNotes.push(current);
          const grandChildren = children.get(current);
          if (grandChildren !== undefined) stack.push(...grandChildren);
        }
        takenNotes.sort(compareStrings);
        trash.push({ item: entry.item, parent, deletedAt: deletion.at, notes: takenNotes });
      }
    }

    erasedNotes.sort(compareStrings);
    return { folders, notes: liveNotes, erasedNotes, trash };
  }

  /** Full Yjs state encoded as a single update. */
  get state(): Uint8Array {
    return Y.encodeStateAsUpdate(this.#doc);
  }

  destroy(): void {
    this.#items.unobserveDeep(this.#observer);
    this.#doc.destroy();
  }

  #loadAll(): void {
    this.#entries.clear();
    this.#treeErasedNotes.clear();
    this.#withDeletions.clear();
    for (const [id, value] of this.#items) {
      this.#storeEntry(id, readEntry(id, value));
    }
    this.#sortedDirty = true;
    this.#hierarchyDirty = true;
  }

  #syncEntry(id: string): void {
    const prev = this.#entries.get(id);
    const next = readEntry(id, this.#items.get(id));
    const wasActive = prev !== undefined;
    const isActive = next !== undefined && !next.erased;

    this.#storeEntry(id, next);

    if (wasActive !== isActive) {
      this.#sortedDirty = true;
      this.#hierarchyDirty = true;
    } else if (
      prev !== undefined &&
      next !== undefined &&
      (prev.parent !== next.parent || prev.item.kind !== next.item.kind)
    ) {
      this.#hierarchyDirty = true;
    }
  }

  #storeEntry(id: string, entry: Entry | undefined): void {
    if (entry === undefined) {
      this.#entries.delete(id);
      this.#treeErasedNotes.delete(id);
      this.#withDeletions.delete(id);
      return;
    }
    if (entry.erased) {
      this.#entries.delete(id);
      this.#withDeletions.delete(id);
      if (entry.item.kind === "note") this.#treeErasedNotes.add(id);
      else this.#treeErasedNotes.delete(id);
      return;
    }
    this.#treeErasedNotes.delete(id);
    this.#entries.set(id, entry);
    if (entry.deletions.size > 0) this.#withDeletions.add(id);
    else this.#withDeletions.delete(id);
  }

  #getSortedIds(): string[] {
    if (this.#sortedDirty) {
      this.#sortedIds = [...this.#entries.keys()].sort(compareStrings);
      this.#sortedDirty = false;
    }
    return this.#sortedIds;
  }

  #getHierarchy(): { parents: Map<string, string | undefined>; children: Map<string, string[]> } {
    if (this.#hierarchyDirty) {
      const sortedIds = this.#getSortedIds();
      this.#parents = placeAll(sortedIds, this.#entries);
      this.#children = buildChildren(sortedIds, this.#parents);
      this.#hierarchyDirty = false;
    }
    return { parents: this.#parents, children: this.#children };
  }

  #applyEdit(edit: TreeEdit, notes: NoteStates): void {
    const writeField = (entry: Entry, field: "parent" | "name" | "icon", value: string | null) => {
      entry.fields.set(field, [value, this.#doc.clientID, nextSeq(entry.seqs[field])]);
    };

    switch (edit.type) {
      case "addNote":
      case "addFolder": {
        if (!Number.isFinite(edit.at)) throw new RangeError("Timestamp must be a finite number");
        if (this.#items.has(edit.id)) throw new Error(`The tree already holds ${edit.id}`);
        this.#requireLiveParent(edit.parent, notes);
        const fields = new Y.Map<unknown>();
        this.#items.set(edit.id, fields);
        fields.set("kind", edit.type === "addNote" ? "note" : "folder");
        fields.set("parent", [edit.parent, this.#doc.clientID, 0]);
        fields.set("at", edit.at);
        if (edit.type === "addFolder") fields.set("name", [edit.name, this.#doc.clientID, 0]);
        fields.set("deletions", new Y.Map<unknown>());
        return;
      }
      case "move": {
        const entry = this.#requireEntry(edit.item, notes);
        this.#requireLiveParent(edit.parent, notes);
        if (entry.item.kind === "folder" && this.#isWithin(edit.parent, entry.item.id)) {
          throw new Error(`Folder ${entry.item.id} can't go inside itself`);
        }
        writeField(entry, "parent", edit.parent);
        return;
      }
      case "rename": {
        const entry = this.#requireEntry({ kind: "folder", id: edit.folder }, notes);
        writeField(entry, "name", edit.name);
        return;
      }
      case "setIcon": {
        const entry = this.#requireEntry(edit.item, notes);
        writeField(entry, "icon", edit.icon);
        return;
      }
      case "delete": {
        if (!Number.isFinite(edit.at)) throw new RangeError("Timestamp must be a finite number");
        const entry = this.#requireEntry(edit.item, notes);
        if (this.#standingDeletion(entry, notes) !== undefined) return;
        const targets = this.#liveWithin(entry, notes);
        const snapshots = new Map<string, Uint8Array>();
        for (const taken of targets) {
          if (taken.item.kind === "note") snapshots.set(taken.item.id, snapshotOf(notes(taken.item.id)));
        }
        const id = `${this.#doc.clientID}:${Y.getState(this.#doc.store, this.#doc.clientID)}`;
        for (const taken of targets) {
          pruneSupersededDeletions(taken);
          const record = new Y.Map<unknown>();
          taken.deletions.set(id, record);
          record.set("at", edit.at);
          record.set("edits", { ...taken.stamps });
          const seen = snapshots.get(taken.item.id);
          if (seen !== undefined) record.set("seen", seen);
        }
        return;
      }
      case "restore": {
        const entry = this.#requireEntry(edit.item, notes);
        const deletion = this.#standingDeletion(entry, notes);
        if (deletion === undefined) return;
        const { parents } = this.#getHierarchy();
        const rawParent = parents.get(entry.item.id);
        const parentEntry = rawParent === undefined ? undefined : this.#entries.get(rawParent);
        const placed =
          parentEntry !== undefined && this.#standingDeletion(parentEntry, notes) === undefined
            ? parentEntry.item.id
            : null;
        for (const taken of this.#takenWith(entry, deletion.id, notes)) {
          taken.deletions.clear();
          taken.fields.set("restored", [this.#doc.clientID, nextSeq(taken.seqs.restored)]);
        }
        if (placed !== entry.parent) writeField(entry, "parent", placed);
        return;
      }
      case "erase": {
        const entry = this.#requireEntry(edit.item, notes);
        const deletion = this.#standingDeletion(entry, notes);
        if (deletion === undefined) throw new Error(`${entry.item.id} is not in the Trash`);
        for (const taken of this.#takenWith(entry, deletion.id, notes)) {
          taken.fields.set("erased", true);
        }
        return;
      }
      case "emptyTrash": {
        for (const id of [...this.#withDeletions]) {
          const entry = this.#entries.get(id);
          if (entry === undefined) continue;
          if (entry.item.kind === "note" && notes(id) === "erased") continue;
          if (this.#standingDeletion(entry, notes) !== undefined) entry.fields.set("erased", true);
        }
        return;
      }
    }
  }

  #requireEntry(item: TreeItem, notes: NoteStates): Entry {
    const entry = this.#entries.get(item.id);
    if (entry === undefined || entry.item.kind !== item.kind || (item.kind === "note" && notes(item.id) === "erased")) {
      throw new Error(`No ${item.kind} has id ${item.id}`);
    }
    return entry;
  }

  #requireLiveParent(parent: string | null, notes: NoteStates): void {
    if (parent === null) return;
    const folder = this.#entries.get(parent);
    if (folder === undefined || folder.item.kind !== "folder" || this.#standingDeletion(folder, notes) !== undefined) {
      throw new Error(`Folder ${parent} is not a live Folder of this Space`);
    }
  }

  #isWithin(folderId: string | null, ancestorId: string): boolean {
    if (folderId === null) return false;
    const { parents } = this.#getHierarchy();
    for (let at: string | undefined = folderId; at !== undefined; at = parents.get(at)) {
      if (at === ancestorId) return true;
    }
    return false;
  }

  #liveWithin(root: Entry, notes: NoteStates): Entry[] {
    const { children } = this.#getHierarchy();
    const found: Entry[] = [];
    const stack: Entry[] = [root];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      found.push(at);
      for (const childId of children.get(at.item.id) ?? []) {
        const child = this.#entries.get(childId);
        if (child === undefined) continue;
        if (child.item.kind === "note" && notes(childId) === "erased") continue;
        if (this.#standingDeletion(child, notes) === undefined) stack.push(child);
      }
    }
    return found;
  }

  #takenWith(root: Entry, deletionId: string, notes: NoteStates): Entry[] {
    const { children } = this.#getHierarchy();
    const found: Entry[] = [];
    const stack: Entry[] = [root];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      found.push(at);
      for (const childId of children.get(at.item.id) ?? []) {
        const child = this.#entries.get(childId);
        if (child === undefined) continue;
        if (child.item.kind === "note" && notes(childId) === "erased") continue;
        if (this.#standingDeletion(child, notes)?.id === deletionId) stack.push(child);
      }
    }
    return found;
  }

  #standingDeletion(entry: Entry, notes: NoteStates): Deletion | undefined {
    if (entry.deletions.size === 0) return undefined;
    let earliest: Deletion | undefined;
    for (const [id, raw] of entry.deletions) {
      const deletion = readDeletion(id, raw);
      if (deletion === undefined) continue;
      if (!stampsMatch(deletion.edits, entry.stamps)) continue;
      if (entry.item.kind === "note" && !sawAllNote(deletion.seen, notes(entry.item.id), this.#snapshotCache)) {
        continue;
      }
      if (
        earliest === undefined ||
        deletion.at < earliest.at ||
        (deletion.at === earliest.at && deletion.id < earliest.id)
      ) {
        earliest = deletion;
      }
    }
    return earliest;
  }
}

function readStampedText(raw: unknown): { value: string | null; stamp: string; seq: number } {
  if (!Array.isArray(raw) || raw.length !== 3) return { value: null, stamp: "", seq: 0 };
  const [value, client, seq] = raw;
  if (!isSafeNonNegativeInt(client) || !isSafeNonNegativeInt(seq)) return { value: null, stamp: "", seq: 0 };
  return {
    value: typeof value === "string" ? value : null,
    stamp: `${client}:${seq}`,
    seq,
  };
}

function readRestoredStamp(raw: unknown): { stamp: string; seq: number } {
  if (!Array.isArray(raw) || raw.length !== 2) return { stamp: "", seq: 0 };
  const [client, seq] = raw;
  if (!isSafeNonNegativeInt(client) || !isSafeNonNegativeInt(seq)) return { stamp: "", seq: 0 };
  return { stamp: `${client}:${seq}`, seq };
}

function readEntry(id: string, value: unknown): Entry | undefined {
  if (!(value instanceof Y.Map)) return undefined;
  const fields: Y.Map<unknown> = value;
  const kind = fields.get("kind");
  const deletions = fields.get("deletions");
  if ((kind !== "note" && kind !== "folder") || !(deletions instanceof Y.Map)) {
    return undefined;
  }
  const parent = readStampedText(fields.get("parent"));
  const name = readStampedText(fields.get("name"));
  const icon = readStampedText(fields.get("icon"));
  const restored = readRestoredStamp(fields.get("restored"));
  const at = fields.get("at");
  return {
    item: { kind, id },
    fields,
    deletions,
    parent: parent.value,
    name: name.value ?? "",
    icon: icon.value,
    stamps: { parent: parent.stamp, name: name.stamp, icon: icon.stamp, restored: restored.stamp },
    seqs: { parent: parent.seq, name: name.seq, icon: icon.seq, restored: restored.seq },
    createdAt: typeof at === "number" && Number.isFinite(at) ? at : null,
    erased: fields.get("erased") === true,
  };
}

function readDeletion(id: string, raw: unknown): Deletion | undefined {
  if (!(raw instanceof Y.Map)) return undefined;
  const at = raw.get("at");
  const editsRaw = raw.get("edits");
  if (
    typeof at !== "number" ||
    !Number.isFinite(at) ||
    typeof editsRaw !== "object" ||
    editsRaw === null ||
    Array.isArray(editsRaw)
  ) {
    return undefined;
  }
  const readStamp = (field: StampField): string | undefined => {
    const val: unknown = Object.hasOwn(editsRaw, field) ? Reflect.get(editsRaw, field) : undefined;
    return typeof val === "string" ? val : undefined;
  };
  const parent = readStamp("parent");
  const name = readStamp("name");
  const icon = readStamp("icon");
  const restored = readStamp("restored");
  if (parent === undefined || name === undefined || icon === undefined || restored === undefined) {
    return undefined;
  }
  const seenRaw = raw.get("seen");
  return {
    id,
    at,
    edits: { parent, name, icon, restored },
    seen: seenRaw instanceof Uint8Array ? seenRaw : undefined,
  };
}

function stampsMatch(seen: FieldStamps, current: FieldStamps): boolean {
  for (const field of stampFields) {
    if (seen[field] !== current[field]) return false;
  }
  return true;
}

function pruneSupersededDeletions(entry: Entry): void {
  const stale: string[] = [];
  for (const [id, raw] of entry.deletions) {
    const deletion = readDeletion(id, raw);
    if (deletion === undefined || !stampsMatch(deletion.edits, entry.stamps)) stale.push(id);
  }
  for (const id of stale) entry.deletions.delete(id);
}

function placeAll(sortedIds: string[], entries: Map<string, Entry>): Map<string, string | undefined> {
  const parents = new Map<string, string | undefined>();
  for (const id of sortedIds) {
    const entry = entries.get(id);
    if (entry === undefined) continue;
    const parent = entry.parent === null ? undefined : entries.get(entry.parent);
    parents.set(id, parent !== undefined && parent.item.kind === "folder" ? parent.item.id : undefined);
  }

  // Concurrent moves can create a folder cycle; detach the lowest ID in each cycle so all Devices resolve identically.
  const settled = new Set<string>();
  for (const start of sortedIds) {
    const path: string[] = [];
    const onPath = new Set<string>();
    let at: string | undefined = start;
    while (at !== undefined && !settled.has(at) && !onPath.has(at)) {
      onPath.add(at);
      path.push(at);
      at = parents.get(at);
    }
    if (at !== undefined && onPath.has(at)) {
      const cycle = path.slice(path.indexOf(at));
      const lowest = cycle.reduce((low, id) => (id < low ? id : low));
      parents.set(lowest, undefined);
    }
    for (const id of path) settled.add(id);
  }
  return parents;
}

function buildChildren(sortedIds: string[], parents: Map<string, string | undefined>): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const id of sortedIds) {
    const parentId = parents.get(id);
    if (parentId === undefined) continue;
    const siblings = children.get(parentId);
    if (siblings === undefined) children.set(parentId, [id]);
    else siblings.push(id);
  }
  return children;
}

function snapshotOf(state: ReturnType<NoteStates>): Uint8Array {
  const note = new Y.Doc();
  try {
    if (state instanceof Uint8Array) Y.applyUpdate(note, state);
    return Y.encodeSnapshot(Y.snapshot(note));
  } finally {
    note.destroy();
  }
}

// Missing (unloaded) Note state is never treated as seen, so a remote deletion cannot hide an unloaded Note.
function sawAllNote(
  seen: Uint8Array | undefined,
  state: ReturnType<NoteStates>,
  snapshotCache: WeakMap<Uint8Array, Y.Snapshot | null>,
): boolean {
  if (!(state instanceof Uint8Array) || seen === undefined) return false;
  let decoded = snapshotCache.get(seen);
  if (decoded === undefined) {
    try {
      decoded = Y.decodeSnapshot(seen);
    } catch {
      decoded = null;
    }
    snapshotCache.set(seen, decoded);
  }
  if (decoded === null) return false;
  try {
    return Y.snapshotContainsUpdate(decoded, state);
  } catch {
    return false;
  }
}

function isSafeNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function nextSeq(seq: number): number {
  return seq < Number.MAX_SAFE_INTEGER ? seq + 1 : 0;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
