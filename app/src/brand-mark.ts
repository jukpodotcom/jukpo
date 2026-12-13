// The Jukpo fountain-pen nib and app icon drawings, derived from jukpodotcom/jukpo-brand with optical centering.
// Callers pick an IconVariant and get a standalone SVG; tile shapes, poses, and small-size tuning stay in here.
export const NIB_GEOMETRY = {
  path: "M-18 -34H18L31 -8C32.5 -5 32.2 -1.2 30 1.4L0 42L-30 1.4C-32.2 -1.2 -32.5 -5 -31 -8L-18 -34Z",
  hole: { cx: 0, cy: -2, r: 7 },
  slit: { y: 3, height: 39 },
  strokeWidth: 5.2,
  slitWidth: 5.2,
} as const;

// Rotating the nib 32 deg shifts its silhouette right and up; this local-unit offset blends visual mass and bounds.
const OPTICAL_OFFSET = { x: -2, y: 1 } as const;

function poseFor(canvas: number, scale: number): { x: number; y: number } {
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    x: round(canvas / 2 + OPTICAL_OFFSET.x * scale),
    y: round(canvas / 2 + OPTICAL_OFFSET.y * scale),
  };
}

/** The logo mark's pose inside its 128×128 viewBox, optically centered to match the app icons. */
export const MARK_POSE = { ...poseFor(128, 1.18), rotate: 32, scale: 1.18 } as const;

/** jukpo-brand `colors.json` dark icon colours (Flynt), plus the neutrals iOS tinted and Android themed icons need. */
export const FLYNT_ICON_PALETTE = {
  bg: "#100e0c",
  bg2: "#1c1916",
  nibGold: "#dfc168",
  tintedBg: "#0e0e0e",
  tintedFill: "#1a1a1a",
  white: "#ffffff",
} as const;

/**
 * One drawing per platform slot. `favicon` is also the brand's drawing for every raster at 32 px and below, and
 * `ios-default` serves the iOS dark appearance too, because the main brand icon is already dark.
 */
export type IconVariant =
  | "macos"
  | "desktop"
  | "favicon"
  | "ios-default"
  | "ios-tinted"
  | "android-foreground"
  | "android-background"
  | "android-monochrome"
  | "android-round";

type Tile = { inset: number; radius: number; fill: string; shadow: boolean };

type Nib = {
  x: number;
  y: number;
  scale: number;
  fill: string;
  ink: string;
  strokeWidth: number;
  holeRadius: number;
  slitWidth: number;
};

type Drawing = { canvas: number; tile: Tile | null; nib: Nib | null };

const palette = FLYNT_ICON_PALETTE;
const gold = {
  fill: palette.bg2,
  ink: palette.nibGold,
  strokeWidth: NIB_GEOMETRY.strokeWidth,
  holeRadius: NIB_GEOMETRY.hole.r,
  slitWidth: NIB_GEOMETRY.slitWidth,
} as const;
const fullBleed = { inset: 0, radius: 0, fill: palette.bg, shadow: false } as const;

// Tile shapes and scales follow the jukpo-brand masters, with every nib posed via poseFor for consistent centering.
const drawings: Record<IconVariant, Drawing> = {
  // icon/svg/jukpo-icon-macos.svg
  macos: {
    canvas: 1024,
    tile: { inset: 100, radius: 185, fill: palette.bg, shadow: true },
    nib: { ...poseFor(1024, 6.4), scale: 6.4, ...gold },
  },
  // icon/svg/jukpo-icon-dark.svg
  desktop: {
    canvas: 1024,
    tile: { inset: 0, radius: 230, fill: palette.bg, shadow: false },
    nib: { ...poseFor(1024, 8), scale: 8, ...gold },
  },
  // icon/svg/jukpo-favicon.svg
  favicon: {
    canvas: 128,
    tile: { inset: 0, radius: 28, fill: palette.bg, shadow: false },
    nib: { ...poseFor(128, 1.12), scale: 1.12, ...gold, strokeWidth: 6.2, holeRadius: 7.5, slitWidth: 6 },
  },
  // icon/svg/jukpo-icon-dark-square.svg
  "ios-default": {
    canvas: 1024,
    tile: fullBleed,
    nib: { ...poseFor(1024, 8), scale: 8, ...gold },
  },
  // Not in jukpo-brand: the dark square in grayscale with a white ink, which iOS 18 recolours with the user's tint.
  "ios-tinted": {
    canvas: 1024,
    tile: { ...fullBleed, fill: palette.tintedBg },
    nib: { ...poseFor(1024, 8), scale: 8, ...gold, fill: palette.tintedFill, ink: palette.white },
  },
  // icon/svg/android-foreground.svg
  "android-foreground": {
    canvas: 1024,
    tile: null,
    nib: { ...poseFor(1024, 5.6), scale: 5.6, ...gold },
  },
  // The adaptive background layer is a flat #100E0C per the jukpo-brand README.
  "android-background": { canvas: 1024, tile: fullBleed, nib: null },
  // icon/svg/android-monochrome.svg
  "android-monochrome": {
    canvas: 1024,
    tile: null,
    nib: { ...poseFor(1024, 5.6), scale: 5.6, ...gold, fill: "none", ink: palette.white, strokeWidth: 5.6 },
  },
  // Not in jukpo-brand: jukpo-icon-dark.svg on a circle, for the round launcher icon of Android before adaptive icons.
  "android-round": {
    canvas: 1024,
    tile: { inset: 0, radius: 512, fill: palette.bg, shadow: false },
    nib: { ...poseFor(1024, 8), scale: 8, ...gold },
  },
};

/** Renders a standalone, size-independent SVG (viewBox only) for one platform icon slot. */
export function renderAppIconSvg(variant: IconVariant): string {
  const { canvas, tile, nib } = drawings[variant];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvas} ${canvas}" fill="none">`,
    ...(tile === null ? [] : renderTile(tile, canvas)),
    ...(nib === null ? [] : renderNib(nib)),
    "</svg>",
    "",
  ].join("\n");
}

function renderTile({ inset, radius, fill, shadow }: Tile, canvas: number): string[] {
  const side = canvas - inset * 2;
  const position = inset === 0 ? "" : `x="${inset}" y="${inset}" `;
  const corner = radius === 0 ? "" : ` rx="${radius}"`;
  const rect = `<rect ${position}width="${side}" height="${side}"${corner} fill="${fill}"/>`;
  if (!shadow) return [`  ${rect}`];
  return [
    "  <defs>",
    // jukpo-brand's master uses x/y 4% and width 92%, which crops the tile's own edges; this region fits the shadow.
    '    <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">',
    '      <feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#000000" flood-opacity="0.32"/>',
    "    </filter>",
    "  </defs>",
    `  <g filter="url(#shadow)">${rect}</g>`,
  ];
}

function renderNib(nib: Nib): string[] {
  const { hole, slit } = NIB_GEOMETRY;
  return [
    // The slit's square ends would graze past the pointed tip, so the slit is clipped to the nib silhouette.
    `  <clipPath id="nib-silhouette"><path d="${NIB_GEOMETRY.path}"/></clipPath>`,
    `  <g transform="translate(${nib.x}, ${nib.y}) rotate(${MARK_POSE.rotate}) scale(${nib.scale})">`,
    `    <path d="${NIB_GEOMETRY.path}" fill="${nib.fill}" stroke="${nib.ink}" stroke-width="${nib.strokeWidth}" ` +
      'stroke-linejoin="round"/>',
    `    <circle cx="${hole.cx}" cy="${hole.cy}" r="${nib.holeRadius}" fill="${nib.ink}"/>`,
    `    <rect x="${-nib.slitWidth / 2}" y="${slit.y}" width="${nib.slitWidth}" height="${slit.height}" ` +
      `fill="${nib.ink}" clip-path="url(#nib-silhouette)"/>`,
    "  </g>",
  ];
}
