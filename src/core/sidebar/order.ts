/**
 * The order the sidebar lists Spaces and folders in, and the sort menu that
 * chooses it. Responsible for one decision: what each sort means.
 *
 * Hides: how names compare (without case or accents, numbers by value, so
 * "Space 2" comes before "Space 10"), what a Space's "modified" time is (its
 * latest answer, else when it was made; no time is made up), and that a tie
 * keeps name order and a tie of names keeps the order given, so the result
 * never depends on how the sort is implemented.
 *
 * Folders are listed before Spaces at each level (`arrange` in folders.ts);
 * here they are only ordered among themselves: by name, Z to A under Name
 * (Z to A) and A to Z under every other sort, since the times are a Space's
 * and not a folder's.
 */

/** The choices, in the order the menu lists them. */
export const SORTS = [
  { id: "name-asc", label: "Name (A to Z)" },
  { id: "name-desc", label: "Name (Z to A)" },
  { id: "modified-desc", label: "Modified time (new to old)" },
  { id: "modified-asc", label: "Modified time (old to new)" },
  { id: "created-desc", label: "Created time (new to old)" },
  { id: "created-asc", label: "Created time (old to new)" },
] as const;

export type SortId = (typeof SORTS)[number]["id"];

export const DEFAULT_SORT: SortId = "name-asc";

/** A stored or requested choice: one on the menu; anything else is the default. */
export function validSort(id: unknown): SortId {
  return SORTS.find((sort) => sort.id === id)?.id ?? DEFAULT_SORT;
}

const SORT_PARTS = {
  "name-asc": ["name", "asc"],
  "name-desc": ["name", "desc"],
  "modified-desc": ["modified", "desc"],
  "modified-asc": ["modified", "asc"],
  "created-desc": ["created", "desc"],
  "created-asc": ["created", "asc"],
} as const satisfies Record<SortId, readonly ["name" | "modified" | "created", "asc" | "desc"]>;

/** What a sort needs to know of a Space. */
interface Sortable {
  readonly title: string;
  readonly created: number | null;
  readonly lastActivity: number | null;
}

/** Lower case without accents, so "Étude" sorts with the Es. */
export function plain(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Names in order, numbers inside them by value: "space 2" before "space 10". */
export function compareNames(a: string, b: string): number {
  const x = plain(a).match(/\d+|\D+/g) ?? [];
  const y = plain(b).match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i];
    const q = y[i];
    if (p === undefined || q === undefined) break;
    if (/^\d/.test(p) && /^\d/.test(q)) {
      const [m, n] = [p.replace(/^0+(?=\d)/, ""), q.replace(/^0+(?=\d)/, "")];
      const order = m.length - n.length || compare(m, n);
      if (order) return order;
    } else {
      const order = compare(p, q);
      if (order) return order;
    }
  }
  return x.length - y.length;
}

/** `items` in the order `sort` names. */
export function orderSpaces<T extends Sortable>(items: readonly T[], sort: SortId): T[] {
  const [by, way] = SORT_PARTS[validSort(sort)];
  const sign = way === "desc" ? -1 : 1;
  const created = (s: Sortable) => s.created ?? 0;
  const key = by === "modified" ? (s: Sortable) => s.lastActivity ?? created(s) : by === "created" ? created : null;
  const entries = items.map((item, place) => ({ item, place }));
  const byName = (a: (typeof entries)[number], b: (typeof entries)[number]) =>
    compareNames(a.item.title, b.item.title) || a.place - b.place;
  const order = key
    ? (a: (typeof entries)[number], b: (typeof entries)[number]) => sign * (key(a.item) - key(b.item)) || byName(a, b)
    : (a: (typeof entries)[number], b: (typeof entries)[number]) =>
        sign * compareNames(a.item.title, b.item.title) || a.place - b.place;
  return entries.sort(order).map((e) => e.item);
}

/** `folders` ordered among themselves: by name, Z to A under Name (Z to A), else A to Z. */
export function orderFolders<T extends { readonly title: string }>(
  folders: readonly T[],
  sort: SortId = DEFAULT_SORT,
): T[] {
  const sign = validSort(sort) === "name-desc" ? -1 : 1;
  return folders
    .map((item, place) => ({ item, place }))
    .sort((a, b) => sign * compareNames(a.item.title, b.item.title) || a.place - b.place)
    .map((e) => e.item);
}
