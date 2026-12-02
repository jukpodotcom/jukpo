/**
 * What the note picker lists, in what groups and order, for a search: the
 * Space notebook; the idea the page is about; then every other idea of the
 * Space under its area, in the Space's order, whether it has a note or not;
 * then the notes of removed ideas. Each row says whether there is anything
 * written in it. Pure, so the picker's component only draws and moves.
 *
 * A caller may rely on: every row's key is one `Notebook.show` takes; a key is
 * in one group only (the page's idea is not listed again under its area); an
 * empty search lists everything, and no group is ever empty.
 */
import { SPACE_NOTEBOOK, SPACE_NOTEBOOK_TITLE, type CardView } from "../../core";

export interface PickerRow {
  readonly key: string;
  readonly title: string;
  /** The first line of what is written, or "" when nothing is (no note, or only its title). */
  readonly preview: string;
  /** There is a note file for it (an idea without one is offered, and showing it offers to start one). */
  readonly exists: boolean;
}

export interface PickerGroup {
  readonly label: string;
  readonly rows: readonly PickerRow[];
}

export interface PickerArea {
  readonly title: string;
  readonly ideas: readonly { readonly id: string; readonly title: string }[];
}

const matches = (query: string, ...texts: (string | null)[]) =>
  texts.some((t) => t !== null && t.toLowerCase().includes(query));

/** `areas` is null while the Space is being read: the ideas with a note are listed from the cards meanwhile. */
export function pickerGroups(
  cards: readonly CardView[],
  areas: readonly PickerArea[] | null,
  idea: string | null,
  search: string,
): PickerGroup[] {
  const query = search.trim().toLowerCase();
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const row = (key: string, title: string): PickerRow => {
    const card = byKey.get(key);
    return { key, title, preview: card?.firstLine ?? "", exists: card !== undefined };
  };
  const groups: PickerGroup[] = [];
  const push = (label: string, rows: PickerRow[], area: string | null = null) => {
    const kept = query ? rows.filter((r) => matches(query, r.title, r.preview, area)) : rows;
    if (kept.length > 0) groups.push({ label, rows: kept });
  };

  push("Space", [row(SPACE_NOTEBOOK, SPACE_NOTEBOOK_TITLE)]);
  const known = areas ?? groupCards(cards);
  const titleOf = (key: string) =>
    known.flatMap((a) => a.ideas).find((i) => i.id === key)?.title ?? byKey.get(key)?.title ?? null;
  const here = idea !== null ? titleOf(idea) : null;
  if (idea !== null && here !== null) push("This idea", [row(idea, here)]);
  for (const area of known) {
    push(
      area.title,
      area.ideas.filter((i) => i.id !== idea).map((i) => row(i.id, i.title)),
      area.title,
    );
  }
  push(
    "Removed ideas",
    cards.filter((c) => c.kind === "removed").map((c) => row(c.key, c.title)),
  );
  return groups;
}

/** The ideas with a note, grouped by their area as the cards name it (the cards are in the Space's order already). */
function groupCards(cards: readonly CardView[]): PickerArea[] {
  const out: { title: string; ideas: { id: string; title: string }[] }[] = [];
  for (const c of cards) {
    if (c.kind !== "idea") continue;
    const title = c.area ?? "Ideas";
    let area = out.find((a) => a.title === title);
    if (!area) out.push((area = { title, ideas: [] }));
    area.ideas.push({ id: c.key, title: c.title });
  }
  return out;
}
