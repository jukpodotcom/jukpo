// Pure hierarchical tree builder, cycle guard, and folder/page sorting for NoteTree.
import { untitledPageTitle, type FolderSummary, type NoteSummary } from "../bridge";

export type NoteSort = "name-asc" | "name-desc" | "updated-desc" | "updated-asc" | "created-desc" | "created-asc";

export const noteSortOptions: readonly {
  readonly value: NoteSort;
  readonly label: string;
  readonly dividerBefore?: boolean;
}[] = [
  { value: "name-asc", label: "Name (A to Z)" },
  { value: "name-desc", label: "Name (Z to A)" },
  { value: "updated-desc", label: "Modified time (new to old)", dividerBefore: true },
  { value: "updated-asc", label: "Modified time (old to new)" },
  { value: "created-desc", label: "Created time (new to old)", dividerBefore: true },
  { value: "created-asc", label: "Created time (old to new)" },
];

export function isNoteSort(value: unknown): value is NoteSort {
  return typeof value === "string" && noteSortOptions.some((option) => option.value === value);
}

export type FolderTreeNode = {
  kind: "folder";
  folder: FolderSummary;
  children: TreeNode[];
};

export type NoteTreeNode = {
  kind: "note";
  note: NoteSummary;
};

export type TreeNode = FolderTreeNode | NoteTreeNode;

/** Resolves a Page title to its Note in `notes` (exact case match preferred over case-insensitive). */
export function resolveNoteByTitle(notes: readonly NoteSummary[], title: string): NoteSummary | undefined {
  const wanted = title.trim().normalize("NFC");
  if (wanted === "") return undefined;
  const exact = notes.find((note) => noteDisplayTitle(note.title).normalize("NFC") === wanted);
  if (exact !== undefined) return exact;
  const lower = wanted.toLowerCase();
  return notes.find((note) => noteDisplayTitle(note.title).normalize("NFC").toLowerCase() === lower);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function noteDisplayTitle(title: string): string {
  const trimmed = title.trim();
  return trimmed.length > 0 ? trimmed : untitledPageTitle;
}

export function isDescendant(
  folders: readonly FolderSummary[],
  candidateParentId: string | null,
  folderId: string,
): boolean {
  if (candidateParentId === null) return false;
  if (candidateParentId === folderId) return true;
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const visited = new Set<string>();
  let current: string | null = candidateParentId;
  while (current !== null) {
    if (current === folderId) return true;
    if (visited.has(current)) return false;
    visited.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return false;
}

export function ancestorsOf(folders: readonly FolderSummary[], folderId: string | null): string[] {
  if (folderId === null) return [];
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const chain: string[] = [];
  const visited = new Set<string>();
  let current: string | null = folderId;
  while (current !== null) {
    if (visited.has(current)) break;
    visited.add(current);
    const folder = byId.get(current);
    if (!folder) break;
    chain.push(folder.id);
    current = folder.parentId;
  }
  return chain.reverse();
}

export function buildTree(
  folders: readonly FolderSummary[],
  notes: readonly NoteSummary[],
  sort: NoteSort = "name-asc",
): TreeNode[] {
  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  const foldersByParent = new Map<string | null, FolderSummary[]>();
  const notesByParent = new Map<string | null, NoteSummary[]>();

  for (const folder of folders) {
    // Hoist orphans and cyclic folders to root so every folder stays reachable.
    const safeParent =
      folder.parentId !== null && folderById.has(folder.parentId) && !isDescendant(folders, folder.parentId, folder.id)
        ? folder.parentId
        : null;
    const list = foldersByParent.get(safeParent);
    if (list) list.push(folder);
    else foldersByParent.set(safeParent, [folder]);
  }

  for (const note of notes) {
    const safeParent = note.parentId !== null && folderById.has(note.parentId) ? note.parentId : null;
    const list = notesByParent.get(safeParent);
    if (list) list.push(note);
    else notesByParent.set(safeParent, [note]);
  }

  const compareNotes = (a: NoteSummary, b: NoteSummary): number => {
    const titleA = noteDisplayTitle(a.title);
    const titleB = noteDisplayTitle(b.title);
    switch (sort) {
      case "name-desc":
        return collator.compare(titleB, titleA) || b.id.localeCompare(a.id);
      case "updated-desc":
        return b.updatedAt - a.updatedAt || collator.compare(titleA, titleB) || a.id.localeCompare(b.id);
      case "updated-asc":
        return a.updatedAt - b.updatedAt || collator.compare(titleA, titleB) || a.id.localeCompare(b.id);
      case "created-desc":
        return (b.createdAt ?? 0) - (a.createdAt ?? 0) || collator.compare(titleA, titleB) || a.id.localeCompare(b.id);
      case "created-asc":
        return (a.createdAt ?? 0) - (b.createdAt ?? 0) || collator.compare(titleA, titleB) || a.id.localeCompare(b.id);
      case "name-asc":
        return collator.compare(titleA, titleB) || a.id.localeCompare(b.id);
    }
  };

  const folderModifiedCache = new Map<string, number>();
  const folderModifiedAt = (folderId: string, seen: ReadonlySet<string>): number => {
    const cached = folderModifiedCache.get(folderId);
    if (cached !== undefined) return cached;
    const folder = folderById.get(folderId);
    let latest = folder?.createdAt ?? 0;
    for (const note of notesByParent.get(folderId) ?? []) {
      if (note.updatedAt > latest) latest = note.updatedAt;
    }
    const nextSeen = new Set(seen);
    nextSeen.add(folderId);
    for (const child of foldersByParent.get(folderId) ?? []) {
      if (nextSeen.has(child.id)) continue;
      const childLatest = folderModifiedAt(child.id, nextSeen);
      if (childLatest > latest) latest = childLatest;
    }
    folderModifiedCache.set(folderId, latest);
    return latest;
  };

  const compareFolders = (a: FolderSummary, b: FolderSummary): number => {
    switch (sort) {
      case "name-desc":
        return collator.compare(b.name, a.name) || b.id.localeCompare(a.id);
      case "updated-desc":
        return (
          folderModifiedAt(b.id, new Set()) - folderModifiedAt(a.id, new Set()) ||
          collator.compare(a.name, b.name) ||
          a.id.localeCompare(b.id)
        );
      case "updated-asc":
        return (
          folderModifiedAt(a.id, new Set()) - folderModifiedAt(b.id, new Set()) ||
          collator.compare(a.name, b.name) ||
          a.id.localeCompare(b.id)
        );
      case "created-desc":
        return (b.createdAt ?? 0) - (a.createdAt ?? 0) || collator.compare(a.name, b.name) || a.id.localeCompare(b.id);
      case "created-asc":
        return (a.createdAt ?? 0) - (b.createdAt ?? 0) || collator.compare(a.name, b.name) || a.id.localeCompare(b.id);
      case "name-asc":
        return collator.compare(a.name, b.name) || a.id.localeCompare(b.id);
    }
  };

  const buildLevel = (parentId: string | null, seen: ReadonlySet<string>): TreeNode[] => {
    const childFolders = [...(foldersByParent.get(parentId) ?? [])].sort(compareFolders);
    const childNotes = [...(notesByParent.get(parentId) ?? [])].sort(compareNotes);

    const nodes: TreeNode[] = [];
    for (const folder of childFolders) {
      if (seen.has(folder.id)) continue;
      const nextSeen = new Set(seen);
      nextSeen.add(folder.id);
      nodes.push({
        kind: "folder",
        folder,
        children: buildLevel(folder.id, nextSeen),
      });
    }
    for (const note of childNotes) {
      nodes.push({ kind: "note", note });
    }
    return nodes;
  };

  return buildLevel(null, new Set());
}

/** Returns one Folder's sorted contents (the Space root for `null`), or `undefined` once that Folder is gone. */
export function folderContents(tree: readonly TreeNode[], folderId: string | null): readonly TreeNode[] | undefined {
  if (folderId === null) return tree;
  for (const node of tree) {
    if (node.kind !== "folder") continue;
    if (node.folder.id === folderId) return node.children;
    const nested = folderContents(node.children, folderId);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/** Describes how many Notes and Folders a Space or Folder holds, for list subtitles. */
export function contentsSummary(noteCount: number, folderCount: number): string {
  if (noteCount === 0 && folderCount === 0) return "Empty";
  const parts = [`${noteCount} ${noteCount === 1 ? "page" : "pages"}`];
  if (folderCount > 0) parts.push(`${folderCount} ${folderCount === 1 ? "folder" : "folders"}`);
  return parts.join(" · ");
}

const readmePattern = /^readme(\.md)?$/i;

function readmeRank(title: string): number {
  const trimmed = title.trim();
  if (trimmed === "README") return 0;
  if (trimmed === "README.md") return 1;
  return 2;
}

/** Finds the direct README Page (`README` or `README.md`, any case) of a Space root (`parentId = null`) or Folder. */
export function findReadme(notes: readonly NoteSummary[], parentId: string | null = null): NoteSummary | undefined {
  const matches = notes.filter((note) => note.parentId === parentId && readmePattern.test(note.title.trim()));
  if (matches.length === 0) return undefined;
  return [...matches].sort(
    (a, b) => readmeRank(a.title) - readmeRank(b.title) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id),
  )[0];
}

/** Returns every Page inside `folderId` and its descendant Folders, or all Pages for `null`. */
export function subtreeNotes(
  notes: readonly NoteSummary[],
  folders: readonly FolderSummary[],
  folderId: string | null,
): readonly NoteSummary[] {
  if (folderId === null) return notes;
  return notes.filter((note) => note.parentId !== null && ancestorsOf(folders, note.parentId).includes(folderId));
}

/** Counts descendant Folders inside `folderId`, or every Folder in the Space for `null`. */
export function subtreeFolderCount(folders: readonly FolderSummary[], folderId: string | null): number {
  if (folderId === null) return folders.length;
  return folders.filter((item) => item.parentId !== null && ancestorsOf(folders, item.parentId).includes(folderId))
    .length;
}
