/**
 * The look/ folder owns how a Space looks, for the Spaces' work and for the
 * drafting that proposes a look; this module is its face: a Space's icon and
 * colour, as the strings the record stores (`space.set` icon and colour are
 * plain strings), and the search of the icons.
 *
 * Hides: the catalogue (every Lucide icon, by name and tags: `icon-catalog.ts`,
 * generated), what a stored icon means (a Lucide name; `"none"` is the learner's
 * choice of no icon; anything else a record holds, from a newer Jukpo or an
 * icon Lucide has dropped, is no icon), and which hue a new Space or a model's
 * choice gets (the hues themselves are the record's: record/colour.ts).
 * What the colours and the icons *look* like is the UI's: the core knows only ids.
 *
 * What a caller may rely on: `styleOf` always answers synchronously (an icon or
 * null, and a hue). Once `whenIconsLoaded()` has resolved, an icon is one in the
 * catalogue; before, it is any stored name of a catalogue name's shape (lower-case
 * words joined by hyphens), which may not be in the catalogue (asked again once it
 * is loaded, such a name is null). `searchIcons` is a pure ranking, and
 * an empty query is the whole catalogue in its own order; `iconShortlist` waits for
 * the catalogue itself and answers a pure choice of candidates from words.
 */

import type { RandomPort } from "../port";
import { below } from "../learning/taps";
import { colourOfHue, hueOf, HUES } from "../record/colour";

export interface IconEntry {
  readonly id: string;
  readonly label: string;
  /** Other words that find it: "dna" is found by "genes". */
  readonly keywords: readonly string[];
}

const labelOf = (id: string) => id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

/**
 * The icons offered first when nothing is searched: the ones a learner's subjects most often want (study, science,
 * language, music, making, places), before the rest of Lucide.
 */
const FEATURED: readonly string[] = [
  "layers",
  "book-open",
  "library",
  "graduation-cap",
  "brain",
  "lightbulb",
  "flask-conical",
  "atom",
  "microscope",
  "dna",
  "leaf",
  "sprout",
  "flower-2",
  "trees",
  "tree-pine",
  "sun",
  "moon",
  "cloud-rain",
  "snowflake",
  "flame",
  "droplets",
  "mountain",
  "globe",
  "map",
  "compass",
  "landmark",
  "scroll-text",
  "pen-tool",
  "pencil",
  "palette",
  "guitar",
  "piano",
  "mic",
  "headphones",
  "film",
  "camera",
  "image",
  "theater",
  "gamepad-2",
  "dices",
  "puzzle",
  "trophy",
  "medal",
  "target",
  "swords",
  "shield",
  "lock",
  "key",
  "code",
  "terminal",
  "cpu",
  "database",
  "server",
  "network",
  "wifi",
  "smartphone",
  "laptop",
  "bot",
  "binary",
  "braces",
  "git-branch",
  "bug",
  "wrench",
  "hammer",
  "cog",
  "calculator",
  "sigma",
  "pi",
  "chart-bar",
  "chart-line",
  "chart-pie",
  "trending-up",
  "coins",
  "banknote",
  "wallet",
  "briefcase",
  "scale",
  "gavel",
  "heart-pulse",
  "stethoscope",
  "pill",
  "syringe",
  "activity",
  "apple",
  "utensils",
  "chef-hat",
  "coffee",
  "wine",
  "languages",
  "message-circle",
  "messages-square",
  "users",
  "baby",
  "dumbbell",
  "bike",
  "footprints",
  "tent",
  "plane",
  "car",
  "ship",
  "rocket",
  "satellite",
  "telescope",
  "orbit",
  "star",
  "sparkles",
  "zap",
  "gem",
  "crown",
  "bookmark",
  "flag",
  "calendar",
  "clock",
  "hourglass",
  "lamp",
  "house",
  "bird",
  "fish",
  "cat",
  "dog",
  "paw-print",
  "shell",
  "list-music",
  "square-function",
  "building",
  "train-front",
];

let loaded: { readonly all: readonly IconEntry[]; readonly byId: ReadonlyMap<string, IconEntry> } | null = null;
let loading: Promise<void> | null = null;

/**
 * Loads the icon catalogue (every Lucide icon's name and tags: a table of about 2,000 rows, kept out of
 * the main bundle and read here, once, when first wanted). Resolves when `icons()` and `searchIcons`
 * can answer; asking again is the same promise. Until then `icons()` is empty and an icon
 * name is taken at its shape (a Lucide name is lower-case words joined by hyphens).
 */
export function whenIconsLoaded(): Promise<void> {
  loading ??= import("./icon-catalog").then(({ ICON_CATALOG }) => {
    const all = ICON_CATALOG.map(([id, tags]) => ({
      id,
      label: labelOf(id),
      keywords: tags.split(" ").filter(Boolean),
    }));
    const featured = new Set(FEATURED);
    const ordered = [
      ...FEATURED.flatMap((id) => all.filter((i) => i.id === id)),
      ...all.filter((i) => !featured.has(i.id)),
    ];
    loaded = { all: ordered, byId: new Map(ordered.map((i) => [i.id, i])) };
  });
  return loading;
}
export const iconsLoaded = (): boolean => loaded !== null;

/**
 * Every Lucide icon: the featured ones first, in their order, then the rest alphabetically. Empty until
 * `whenIconsLoaded()` has resolved.
 */
export const icons = (): readonly IconEntry[] => loaded?.all ?? [];

/**
 * What the record holds for "this Space has no icon": the learner took it off (a Space never given one holds nothing).
 */
export const NO_ICON = "none";

/** Names an earlier catalogue used that Lucide has since renamed. */
const RENAMED: Readonly<Record<string, string>> = {
  music: "eighth-notes",
  "function-square": "square-function",
  "building-2": "building",
  train: "train-front",
};

/**
 * The icon a stored value means: a catalogue name, or null (nothing, "none", or anything this app does not have);
 * before the catalogue is loaded, any name of a catalogue name's shape.
 */
export function iconOf(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const name = RENAMED[stored] ?? stored;
  // Before the catalogue is loaded a name is judged by its shape; after, by the catalogue.
  if (!loaded) return name !== NO_ICON && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) ? name : null;
  return loaded.byId.has(name) ? name : null;
}

/**
 * The colour a new Space begins with when the model gave none: a hue among the least used by the
 * learner's live Spaces (`used`: their stored colours, `null` for none), ties broken at random.
 * An unset colour counts for nothing: it is not a hue anyone chose.
 */
export function newSpaceColour(used: readonly (string | null)[], random: RandomPort): string {
  const count = new Map<number, number>(HUES.map((h) => [h, 0]));
  for (const c of used) if (c !== null) count.set(hueOf(c), (count.get(hueOf(c)) ?? 0) + 1);
  const least = Math.min(...count.values());
  const tied = HUES.filter((h) => count.get(h) === least);
  const chosen = tied[below(tied.length, random)];
  if (chosen === undefined) throw new Error("No hue to choose from");
  return colourOfHue(chosen);
}

/**
 * A model's choice of hue: a whole number of degrees on a step of the ring (0 to 350, by 10), as a number or a numeral;
 * anything else is no choice (null).
 */
export function chosenHue(proposed: unknown): number | null {
  const n = typeof proposed === "string" && /^\d{1,3}$/.test(proposed.trim()) ? Number(proposed) : proposed;
  return typeof n === "number" && Number.isInteger(n) && HUES.includes(n) ? n : null;
}

interface Style {
  /** A catalogue name, or null: the Space has no icon (its tile shows its first letter). */
  readonly icon: string | null;
  /** Always `hue:<degrees>`. */
  readonly colour: string;
  readonly hue: number;
}

/** A Space's icon and colour as this app shows them. */
export function styleOf(space: { readonly icon: string | null; readonly colour: string | null }): Style {
  const hue = hueOf(space.colour);
  return { icon: iconOf(space.icon), colour: colourOfHue(hue), hue };
}

/**
 * The icons that answer `query`: every word of it must start a word of the
 * icon's name or keywords, or be inside its name; a name match comes before a
 * keyword match, and an exact id before both. Ties keep the catalogue's order.
 */
export function searchIcons(query: string): readonly IconEntry[] {
  const words = query
    .toLowerCase()
    .split(/[\s-]+/)
    .filter(Boolean);
  if (words.length === 0) return icons();
  const scored: { entry: IconEntry; score: number; order: number }[] = [];
  icons().forEach((entry, order) => {
    const name = entry.label
      .toLowerCase()
      .split(/[\s-]+/)
      .concat(entry.id.split("-"));
    let score = 0;
    for (const w of words) {
      const best =
        entry.id === w
          ? 4
          : name.some((n) => n.startsWith(w))
            ? 3
            : entry.label.toLowerCase().includes(w)
              ? 2
              : entry.keywords.some((k) => k.startsWith(w))
                ? 1
                : 0;
      if (best === 0) return;
      score += best;
    }
    scored.push({ entry, score, order });
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((s) => s.entry);
}

const STOP = new Set([
  "the",
  "and",
  "for",
  "with",
  "how",
  "what",
  "why",
  "who",
  "about",
  "into",
  "from",
  "that",
  "this",
  "are",
  "you",
  "your",
  "want",
  "learn",
  "learning",
  "basics",
  "introduction",
  "intro",
  "guide",
  "understand",
  "understanding",
  "study",
  "know",
  "need",
  "can",
  "get",
  "use",
  "using",
]);

/**
 * Picks the icons that might suit some words; only `iconShortlist()` makes one, so it never picks from a catalogue not
 * yet loaded.
 */
export type IconShortlist = (text: string, limit?: number) => readonly string[];

/**
 * The shortlist of the icons that might suit some words (what a learner wrote, a drafted title), once the
 * catalogue is loaded (it is loaded if need be): up to `limit` catalogue names, best first. A word counts for
 * an icon when it is a whole part of the icon's name (most), starts one (more than a tag), or is one of its
 * tags; a plural is its singular. Nothing scores for words that match nothing, so the list can be empty; a
 * catalogue that cannot be loaded (a broken install) shortlists nothing, and a Space is made without an icon.
 */
export async function iconShortlist(): Promise<IconShortlist> {
  const all = await whenIconsLoaded().then(icons, () => []);
  return (text, limit = 40) => {
    const words = [
      ...new Set(
        text
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 3 && !STOP.has(w))
          .map((w) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)),
      ),
    ];
    if (words.length === 0) return [];
    const scored: { id: string; score: number }[] = [];
    for (const icon of all) {
      const parts = icon.id.split("-");
      let score = 0;
      for (const w of words) {
        if (icon.id === w) score += 8;
        else if (parts.includes(w)) score += 5;
        else if (parts.some((p) => p.startsWith(w))) score += 3;
        else if (icon.keywords.includes(w)) score += 3;
        else if (icon.keywords.some((k) => k.startsWith(w))) score += 1;
      }
      if (score > 0) scored.push({ id: icon.id, score });
    }
    return scored
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map((s) => s.id);
  };
}

/**
 * A model's choice of icon, kept only if it is one of the candidates it was offered (and in the catalogue); otherwise
 * null.
 */
export function chosenIcon(proposed: unknown, candidates: readonly string[]): string | null {
  if (typeof proposed !== "string") return null;
  const name = proposed.trim().toLowerCase();
  return candidates.includes(name) ? iconOf(name) : null;
}
