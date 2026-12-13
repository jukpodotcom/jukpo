// Full Lucide 24x24 outline icon set and full Unicode emoji catalog for Space, Folder, and Note Icons.
import compactEmoji from "emojibase-data/en/compact.json";
import { icons as lucideIconsMap, type IconNode } from "lucide";
import { isEmojiIcon, parseEmojiIcon } from "../bridge";

export type LucideIconChoice = {
  kind: "lucide";
  name: string;
  label: string;
  words: string;
  node: IconNode;
};

export type EmojiIconChoice = {
  kind: "emoji";
  name: string;
  label: string;
  words: string;
};

export type IconChoice = LucideIconChoice | EmojiIconChoice;

const featuredLucideNames: readonly string[] = [
  "book-open",
  "notebook",
  "pencil",
  "bookmark",
  "file-text",
  "lightbulb",
  "tag",
  "pin",
  "inbox",
  "calendar",
  "flag",
  "layers",
  "target",
  "briefcase",
  "bar-chart3",
  "folder",
  "users",
  "clock",
  "code",
  "terminal",
  "database",
  "cpu",
  "flask-conical",
  "rocket",
  "wrench",
  "cloud",
  "home",
  "compass",
  "leaf",
  "coffee",
  "music",
  "camera",
  "star",
  "heart",
  "flame",
  "sparkles",
  "globe",
  "shield",
  "key",
  "archive",
];

function toKebabName(pascal: string): string {
  return pascal
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
}

function toLabel(kebab: string): string {
  return kebab
    .split("-")
    .map((part) => (part.length > 0 ? `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}` : ""))
    .join(" ");
}

const lucideByName = new Map<string, LucideIconChoice>();
const lucideByNode = new Map<IconNode, LucideIconChoice>();
const builtLucide: LucideIconChoice[] = [];

for (const [pascal, node] of Object.entries(lucideIconsMap)) {
  const name = toKebabName(pascal);
  const existing = lucideByNode.get(node);
  if (existing !== undefined) {
    existing.words = `${existing.words} ${name} ${name.replaceAll("-", " ")}`;
    lucideByName.set(name, existing);
    continue;
  }
  const choice: LucideIconChoice = {
    kind: "lucide",
    name,
    label: toLabel(name),
    words: `${name} ${name.replaceAll("-", " ")}`,
    node,
  };
  lucideByNode.set(node, choice);
  lucideByName.set(name, choice);
  builtLucide.push(choice);
}

const featuredRank = new Map<string, number>();
featuredLucideNames.forEach((name, index) => {
  const canonical = lucideByName.get(name)?.name ?? name;
  if (!featuredRank.has(canonical)) featuredRank.set(canonical, index);
});

export const lucideIcons: readonly LucideIconChoice[] = [...builtLucide].sort((left, right) => {
  const leftRank = featuredRank.get(left.name);
  const rightRank = featuredRank.get(right.name);
  if (leftRank !== undefined && rightRank !== undefined) return leftRank - rightRank;
  if (leftRank !== undefined) return -1;
  if (rightRank !== undefined) return 1;
  return left.name.localeCompare(right.name);
});

type RawEmojiEntry = {
  unicode?: string;
  label?: string;
  tags?: readonly string[];
  group?: number;
  order?: number;
};

const rawEmojiEntries: readonly RawEmojiEntry[] = compactEmoji;

export const emojiIcons: readonly EmojiIconChoice[] = rawEmojiEntries
  .filter(
    (entry): entry is RawEmojiEntry & { unicode: string; label: string; group: number; order: number } =>
      typeof entry.unicode === "string" &&
      typeof entry.label === "string" &&
      typeof entry.group === "number" &&
      typeof entry.order === "number" &&
      isEmojiIcon(entry.unicode),
  )
  .sort((left, right) => left.order - right.order)
  .map((entry) => ({
    kind: "emoji",
    name: entry.unicode,
    label: entry.label,
    words: `${entry.label} ${entry.tags?.join(" ") ?? ""}`.toLowerCase(),
  }));

export function lucideIconOf(name: string): LucideIconChoice | undefined {
  return lucideByName.get(name);
}

function searchPool(query: string, kind: "lucide" | "emoji"): IconChoice[] {
  const trimmed = query.trim();
  const pastedEmoji = kind === "lucide" ? null : parseEmojiIcon(trimmed);
  const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  const pool: readonly IconChoice[] = kind === "lucide" ? lucideIcons : emojiIcons;

  const matches =
    terms.length === 0 ? [...pool] : pool.filter((icon) => terms.every((term) => icon.words.includes(term)));

  if (pastedEmoji !== null && !matches.some((icon) => icon.name === pastedEmoji)) {
    matches.unshift({
      kind: "emoji",
      name: pastedEmoji,
      label: pastedEmoji,
      words: pastedEmoji,
    });
  }
  return matches;
}

export function searchIconsPrioritized(query: string, primary: "lucide" | "emoji"): IconChoice[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return [...(primary === "lucide" ? lucideIcons : emojiIcons)];
  }
  const secondary: "lucide" | "emoji" = primary === "lucide" ? "emoji" : "lucide";
  const primaryMatches = searchPool(trimmed, primary);
  const secondaryMatches = searchPool(trimmed, secondary);
  return [...primaryMatches, ...secondaryMatches];
}
