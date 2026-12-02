/**
 * How a Space looks, as the strings the record stores: its icon and colour, and the search of the icons.
 *
 * Hides the catalogue (every Lucide icon: `icon-catalog.ts`, generated), what a stored icon means (`"none"` is the
 * learner's choice of no icon; anything the catalogue lacks is no icon), and which hue a new Space gets (the hues are
 * the record's: record/colour.ts). What they look like is the UI's.
 *
 * Callers may rely on: `styleOf` always answers synchronously. Before `whenIconsLoaded()` resolves, an icon is any
 * stored name of a catalogue name's shape; after, only one in the catalogue. `searchIcons` is a pure ranking, and
 * `iconShortlist` waits for the catalogue.
 */

import type { RandomPort } from "../port";
import { below } from "../learning/taps";
import { colourOfHue, hueOf, HUES } from "../record/colour";

export interface IconEntry {
  readonly id: string;
  readonly label: string;
  readonly keywords: readonly string[];
}

const labelOf = (id: string) => id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

/** The icons offered first when nothing is searched: the ones a learner's subjects most often want. */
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

/** Loads the catalogue once, kept out of the main bundle until first wanted. Until it resolves, `icons()` is empty. */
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

/** The featured icons first, then the rest alphabetically. Empty until `whenIconsLoaded()` has resolved. */
export const icons = (): readonly IconEntry[] => loaded?.all ?? [];

/** What the record holds when the learner took the icon off (a Space never given one holds nothing). */
export const NO_ICON = "none";

/** Names an earlier catalogue used that Lucide has since renamed. */
const RENAMED: Readonly<Record<string, string>> = {
  music: "eighth-notes",
  "function-square": "square-function",
  "building-2": "building",
  train: "train-front",
};

/** A catalogue name, or null (nothing, "none", or anything this app does not have). */
export function iconOf(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const name = RENAMED[stored] ?? stored;
  if (!loaded) return name !== NO_ICON && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) ? name : null;
  return loaded.byId.has(name) ? name : null;
}

/** A hue among the least used by the learner's live Spaces, ties at random. An unset colour counts for nothing. */
export function newSpaceColour(used: readonly (string | null)[], random: RandomPort): string {
  const count = new Map<number, number>(HUES.map((h) => [h, 0]));
  for (const c of used) if (c !== null) count.set(hueOf(c), (count.get(hueOf(c)) ?? 0) + 1);
  const least = Math.min(...count.values());
  const tied = HUES.filter((h) => count.get(h) === least);
  const chosen = tied[below(tied.length, random)];
  if (chosen === undefined) throw new Error("No hue to choose from");
  return colourOfHue(chosen);
}

/** A whole number of degrees on a step of the ring (0 to 350, by 10), as a number or numeral; else null. */
export function chosenHue(proposed: unknown): number | null {
  const n = typeof proposed === "string" && /^\d{1,3}$/.test(proposed.trim()) ? Number(proposed) : proposed;
  return typeof n === "number" && Number.isInteger(n) && HUES.includes(n) ? n : null;
}

interface Style {
  /** Null: the tile shows the Space's first letter. */
  readonly icon: string | null;
  /** Always `hue:<degrees>`. */
  readonly colour: string;
  readonly hue: number;
}

export function styleOf(space: { readonly icon: string | null; readonly colour: string | null }): Style {
  const hue = hueOf(space.colour);
  return { icon: iconOf(space.icon), colour: colourOfHue(hue), hue };
}

/** Name matches rank before keyword matches, and an exact id before both. Ties keep the catalogue's order. */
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

/** Only `iconShortlist()` makes one, so it never picks from a catalogue not yet loaded. */
export type IconShortlist = (text: string, limit?: number) => readonly string[];

/**
 * Up to `limit` catalogue names, best first, for some words. May be empty: a catalogue that cannot be loaded
 * shortlists nothing, and a Space is made without an icon.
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

/** Kept only if it is one of the candidates the model was offered (and in the catalogue); else null. */
export function chosenIcon(proposed: unknown, candidates: readonly string[]): string | null {
  if (typeof proposed !== "string") return null;
  const name = proposed.trim().toLowerCase();
  return candidates.includes(name) ? iconOf(name) : null;
}
