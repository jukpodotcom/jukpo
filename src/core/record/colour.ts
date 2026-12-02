/**
 * What the record holds as a Space's colour: a hue, the string `hue:<degrees>`, degrees 0 to 350
 * in steps of 10, so 36 to choose from around a ring; and the colour of a Space nobody coloured.
 * How a hue is drawn (its lightness and chroma, which differ by theme so each reads on its ground)
 * is the UI's and `theme.css`'s; which hue a new Space gets is look/style.ts's.
 *
 * Hides: what is read: the eight named colours an earlier version stored (`sage`, `peach`, …) are
 * read as their nearest hue, and the record is not rewritten; a hue between the steps is rounded to
 * a step; anything else (a name nobody knows, a number out of range, nothing) is the default hue.
 *
 * What a caller may rely on: nothing here can fail, so a record written by a newer Jukpo cannot
 * break a screen; a Space nobody coloured has the same colour at every read.
 */
export const HUES: readonly number[] = Array.from({ length: 36 }, (_, i) => i * 10);

/** Sage's nearest hue: a Space nobody has coloured still reads as one. */
export const DEFAULT_HUE = 130;

const LEGACY: Readonly<Record<string, number>> = {
  sage: 130,
  peach: 20,
  sky: 210,
  lilac: 260,
  rose: 340,
  amber: 40,
  teal: 180,
  stone: 50,
};

/** The hue of whatever a record holds as a Space's colour. */
export function hueOf(colour: string | null | undefined): number {
  if (colour === null || colour === undefined) return DEFAULT_HUE;
  const legacy = LEGACY[colour];
  if (legacy !== undefined) return legacy;
  const m = /^hue:(\d{1,3})$/.exec(colour);
  if (!m) return DEFAULT_HUE;
  const degrees = Number(m[1]);
  return degrees <= 359 ? (Math.round(degrees / 10) * 10) % 360 : DEFAULT_HUE;
}

/** A hue as the string a record stores. */
export const colourOfHue = (degrees: number): string => `hue:${(((Math.round(degrees / 10) * 10) % 360) + 360) % 360}`;

/**
 * The hue of a Space nobody coloured (an old one): a fixed pick from its id, so old Spaces differ from each other and
 * none changes between reads.
 */
export function fallbackColour(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  return colourOfHue(HUES[h % HUES.length] ?? DEFAULT_HUE);
}
