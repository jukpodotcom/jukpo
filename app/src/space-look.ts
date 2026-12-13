// Shared Space Look color palette and Item Icon validation (Lucide icon, single emoji, or 1-2 char letter monogram).
export const spaceColors = ["amber", "clay", "rose", "plum", "iris", "delft", "teal", "fern", "moss"] as const;

export type SpaceColor = (typeof spaceColors)[number];

export type SpaceLook = {
  color: SpaceColor | null;
  icon: string | null;
};

const spaceColorSet: ReadonlySet<string> = new Set(spaceColors);
const iconNamePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const emojiPattern = /\p{Extended_Pictographic}/u;
const regionalFlagPattern = /^\p{Regional_Indicator}{2}$/u;
const keycapPattern = /^[#*0-9]\uFE0F?\u20E3$/u;
const letterPrefix = "letter:";
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function isSpaceColor(value: unknown): value is SpaceColor {
  return typeof value === "string" && spaceColorSet.has(value);
}

export function normalizeSpaceColor(value: string | null): SpaceColor | null {
  return value !== null && isSpaceColor(value) ? value : null;
}

export function isEmojiIcon(value: string): boolean {
  if (value.length === 0 || value.length > 32) return false;
  if (!emojiPattern.test(value) && !regionalFlagPattern.test(value) && !keycapPattern.test(value)) return false;
  let count = 0;
  for (const segment of graphemeSegmenter.segment(value)) {
    count += 1;
    if (count > 1 || segment.segment !== value) return false;
  }
  return count === 1;
}

export function parseEmojiIcon(input: string): string | null {
  const trimmed = input.trim();
  return isEmojiIcon(trimmed) ? trimmed : null;
}

export function parseLetterIcon(value: string): string | null {
  if (!value.startsWith(letterPrefix) || value.length > 24) return null;
  const raw = value.slice(letterPrefix.length);
  if (raw.length === 0 || /\s/.test(raw)) return null;
  const upper = raw.toUpperCase();
  const graphemes = [...graphemeSegmenter.segment(upper)].map((s) => s.segment);
  if (graphemes.length < 1 || graphemes.length > 2) return null;
  return graphemes.join("");
}

export function formatLetterIcon(input: string): string | null {
  const cleaned = input.replace(/\s+/g, "").trim();
  if (cleaned.length === 0) return null;
  const upper = cleaned.toUpperCase();
  const graphemes = [...graphemeSegmenter.segment(upper)].slice(0, 2).map((s) => s.segment);
  if (graphemes.length === 0) return null;
  const formatted = `${letterPrefix}${graphemes.join("")}`;
  return parseLetterIcon(formatted) !== null ? formatted : null;
}

export function initialOf(text: string, fallback = "?"): string {
  const trimmed = text.trim();
  for (const segment of graphemeSegmenter.segment(trimmed)) {
    return segment.segment.toUpperCase();
  }
  return fallback;
}

export function isLucideIconName(value: string): boolean {
  return value.length > 0 && value.length <= 48 && iconNamePattern.test(value);
}

export function isItemIcon(value: unknown): value is string {
  return (
    typeof value === "string" && (isLucideIconName(value) || isEmojiIcon(value) || parseLetterIcon(value) !== null)
  );
}

export function isNullableItemIcon(value: unknown): value is string | null {
  return value === null || isItemIcon(value);
}
