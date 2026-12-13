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

/** jukpo-brand `colors.json` dark icon colours (Flynt), plus specular glass and monochrome/tinted neutrals. */
export const FLYNT_ICON_PALETTE = {
  bg: "#100e0c",
  bg2: "#1c1916",
  nibGold: "#dfc168",
  goldLight: "#ecd383",
  goldDeep: "#c69f2a",
  glassTop: "#1e1a17",
  glassBottom: "#0d0b09",
  glassCavern: "#191613",
  glassRim: "#fffcef",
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

type Tile = { inset: number; radius: number; fill: string; finish: "flat" | "glass"; shadow: boolean };

type NibFinish = "flat" | "metallic";

type Nib = {
  x: number;
  y: number;
  scale: number;
  fill: string;
  ink: string;
  finish: NibFinish;
  strokeWidth: number;
  holeRadius: number;
  slitWidth: number;
};

type Drawing = { canvas: number; tile: Tile | null; nib: Nib | null };

const palette = FLYNT_ICON_PALETTE;
const gold = {
  fill: palette.bg2,
  ink: palette.nibGold,
  finish: "flat",
  strokeWidth: NIB_GEOMETRY.strokeWidth,
  holeRadius: NIB_GEOMETRY.hole.r,
  slitWidth: NIB_GEOMETRY.slitWidth,
} as const;
const metallicGold = {
  ...gold,
  fill: palette.glassCavern,
  finish: "metallic",
} as const;
const fullBleed = { inset: 0, radius: 0, fill: palette.bg, finish: "flat", shadow: false } as const;

// Tile shapes and scales follow the jukpo-brand masters; desktop tiles add a Tahoe-style specular glass bezel so dark
// tiles stay distinct on dark docks, and every nib is posed via poseFor for consistent optical centering.
const drawings: Record<IconVariant, Drawing> = {
  // icon/svg/jukpo-icon-macos.svg
  macos: {
    canvas: 1024,
    tile: { inset: 100, radius: 185, fill: palette.bg, finish: "glass", shadow: true },
    nib: { ...poseFor(1024, 6.4), scale: 6.4, ...metallicGold },
  },
  // icon/svg/jukpo-icon-dark.svg
  desktop: {
    canvas: 1024,
    tile: { inset: 0, radius: 230, fill: palette.bg, finish: "glass", shadow: false },
    nib: { ...poseFor(1024, 8), scale: 8, ...metallicGold },
  },
  // icon/svg/jukpo-favicon.svg
  favicon: {
    canvas: 128,
    tile: { inset: 0, radius: 28, fill: palette.bg, finish: "flat", shadow: false },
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
    tile: { inset: 0, radius: 512, fill: palette.bg, finish: "flat", shadow: false },
    nib: { ...poseFor(1024, 8), scale: 8, ...gold },
  },
};

/** Renders a standalone, size-independent SVG (viewBox only) for one platform icon slot. */
export function renderAppIconSvg(variant: IconVariant): string {
  const { canvas, tile, nib } = drawings[variant];
  const defs = [...(tile === null ? [] : renderTileDefs(tile)), ...(nib === null ? [] : renderNibDefs(nib))];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvas} ${canvas}" fill="none">`,
    ...(defs.length === 0 ? [] : ["  <defs>", ...defs, "  </defs>"]),
    ...(tile === null ? [] : renderTile(tile, canvas)),
    ...(nib === null ? [] : renderNib(nib)),
    "</svg>",
    "",
  ].join("\n");
}

function renderTileDefs({ finish, shadow }: Tile): string[] {
  const defs: string[] = [];
  if (finish === "glass") {
    defs.push(
      '    <linearGradient id="tile-bg" x1="0" y1="0" x2="0" y2="1">',
      `      <stop offset="0%" stop-color="${palette.glassTop}"/>`,
      `      <stop offset="100%" stop-color="${palette.glassBottom}"/>`,
      "    </linearGradient>",
      '    <radialGradient id="tile-sheen" cx="0.22" cy="0.14" r="0.78">',
      `      <stop offset="0%" stop-color="${palette.glassRim}" stop-opacity="0.08"/>`,
      `      <stop offset="100%" stop-color="${palette.glassRim}" stop-opacity="0"/>`,
      "    </radialGradient>",
      '    <linearGradient id="tile-rim" x1="0" y1="0" x2="1" y2="1">',
      `      <stop offset="0%" stop-color="${palette.glassRim}" stop-opacity="0.56"/>`,
      `      <stop offset="32%" stop-color="${palette.glassRim}" stop-opacity="0.14"/>`,
      `      <stop offset="50%" stop-color="${palette.glassRim}" stop-opacity="0.06"/>`,
      `      <stop offset="70%" stop-color="${palette.glassRim}" stop-opacity="0.14"/>`,
      `      <stop offset="100%" stop-color="${palette.glassRim}" stop-opacity="0.4"/>`,
      "    </linearGradient>",
    );
  }
  if (shadow) {
    // jukpo-brand's master uses x/y 4% and width 92%, which crops the tile's own edges; this region fits the shadow.
    defs.push(
      '    <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">',
      '      <feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#000000" flood-opacity="0.38"/>',
      "    </filter>",
    );
  }
  return defs;
}

function renderTile({ inset, radius, fill, finish, shadow }: Tile, canvas: number): string[] {
  const side = canvas - inset * 2;
  const position = inset === 0 ? "" : `x="${inset}" y="${inset}" `;
  const corner = radius === 0 ? "" : ` rx="${radius}"`;
  const rimWidth = 12;
  const rimInset = inset + rimWidth / 2;
  const rimSide = side - rimWidth;
  const rimRadius = Math.max(0, radius - rimWidth / 2);
  const layers =
    finish === "glass"
      ? [
          `<rect ${position}width="${side}" height="${side}"${corner} fill="url(#tile-bg)"/>`,
          `<rect ${position}width="${side}" height="${side}"${corner} fill="url(#tile-sheen)"/>`,
          `<rect x="${rimInset}" y="${rimInset}" width="${rimSide}" height="${rimSide}" rx="${rimRadius}" ` +
            `stroke="url(#tile-rim)" stroke-width="${rimWidth}"/>`,
        ]
      : [`<rect ${position}width="${side}" height="${side}"${corner} fill="${fill}"/>`];
  if (!shadow) return layers.map((line) => `  ${line}`);
  return ['  <g filter="url(#shadow)">', ...layers.map((line) => `    ${line}`), "  </g>"];
}

function renderNibDefs({ finish }: Nib): string[] {
  if (finish !== "metallic") return [];
  return [
    '    <linearGradient id="nib-gold" x1="0" y1="-34" x2="0" y2="42" gradientUnits="userSpaceOnUse">',
    `      <stop offset="0%" stop-color="${palette.goldLight}"/>`,
    `      <stop offset="55%" stop-color="${palette.nibGold}"/>`,
    `      <stop offset="100%" stop-color="${palette.goldDeep}"/>`,
    "    </linearGradient>",
    // Applied in 1024x1024 canvas space outside the scaled nib transform so the nib edges stay sharp.
    '    <filter id="nib-shadow" x="-10%" y="-10%" width="120%" height="125%">',
    '      <feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#000000" flood-opacity="0.5"/>',
    "    </filter>",
  ];
}

function renderNib(nib: Nib): string[] {
  const { hole, slit } = NIB_GEOMETRY;
  const ink = nib.finish === "metallic" ? "url(#nib-gold)" : nib.ink;
  const group = [
    `  <g transform="translate(${nib.x}, ${nib.y}) rotate(${MARK_POSE.rotate}) scale(${nib.scale})">`,
    `    <path d="${NIB_GEOMETRY.path}" fill="${nib.fill}" stroke="${ink}" stroke-width="${nib.strokeWidth}" ` +
      'stroke-linejoin="round"/>',
    `    <circle cx="${hole.cx}" cy="${hole.cy}" r="${nib.holeRadius}" fill="${ink}"/>`,
    `    <rect x="${-nib.slitWidth / 2}" y="${slit.y}" width="${nib.slitWidth}" height="${slit.height}" ` +
      `fill="${ink}" clip-path="url(#nib-silhouette)"/>`,
    "  </g>",
  ];
  return [
    // The slit's square ends would graze past the pointed tip, so the slit is clipped to the nib silhouette.
    `  <clipPath id="nib-silhouette"><path d="${NIB_GEOMETRY.path}"/></clipPath>`,
    ...(nib.finish === "metallic"
      ? ['  <g filter="url(#nib-shadow)">', ...group.map((line) => `  ${line}`), "  </g>"]
      : group),
  ];
}
