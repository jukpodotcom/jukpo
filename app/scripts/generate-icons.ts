// Regenerates every committed Jukpo icon file from brand-mark.ts and, with --sync-native, the Capacitor native icons.
// It owns which drawing fills each platform slot at each size, and which slots must be opaque.
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { renderAppIconSvg, type IconVariant } from "../src/brand-mark.ts";
import { ICNS_PNG_SIZES, packIcns, packIco, stripPngAlphaToRgb, type IcnsOsType } from "./icon-formats.ts";

/** Draws one variant as a square PNG of `size` pixels; opaque slots come back as RGB with no alpha channel. */
export type Rasterize = (variant: IconVariant, size: number) => Promise<Uint8Array>;

type IconAsset = { path: string; build: (rasterize: Rasterize) => Promise<Uint8Array | string> };

// Apple rejects app icons with an alpha channel, and Android needs its adaptive background layer solid.
const opaqueVariants: ReadonlySet<IconVariant> = new Set(["ios-default", "ios-tinted", "android-background"]);

// jukpo-brand draws 32 px and below with the favicon artwork so the breather hole and slit stay readable.
const desktopVariant = (size: number): IconVariant => (size <= 32 ? "favicon" : "desktop");

const icnsTypes = Object.keys(ICNS_PNG_SIZES).filter((key): key is IcnsOsType => key in ICNS_PNG_SIZES);
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const linuxSizes = [16, 32, 48, 64, 128, 256, 512, 1024];

/** Every committed icon file, relative to the app package. */
export const ICON_ASSETS: readonly IconAsset[] = [
  {
    path: "build/icon.icns",
    build: async (rasterize) =>
      packIcns(
        await Promise.all(
          icnsTypes.map(async (osType) => ({ osType, png: await rasterize("macos", ICNS_PNG_SIZES[osType]) })),
        ),
      ),
  },
  {
    path: "build/icon.ico",
    build: async (rasterize) =>
      packIco(
        await Promise.all(icoSizes.map(async (size) => ({ size, png: await rasterize(desktopVariant(size), size) }))),
      ),
  },
  { path: "build/icon.png", build: (rasterize) => rasterize("desktop", 512) },
  { path: "build/icon-mac.png", build: (rasterize) => rasterize("macos", 512) },
  ...linuxSizes.map((size) => ({
    path: `build/icons/${size}x${size}.png`,
    build: (rasterize: Rasterize) => rasterize(desktopVariant(size), size),
  })),
  { path: "assets/icon-only.png", build: (rasterize) => rasterize("ios-default", 1024) },
  { path: "assets/icon-dark.png", build: (rasterize) => rasterize("ios-default", 1024) },
  { path: "assets/icon-tinted.png", build: (rasterize) => rasterize("ios-tinted", 1024) },
  { path: "assets/icon-foreground.png", build: (rasterize) => rasterize("android-foreground", 1024) },
  { path: "assets/icon-background.png", build: (rasterize) => rasterize("android-background", 1024) },
  { path: "assets/icon-monochrome.png", build: (rasterize) => rasterize("android-monochrome", 1024) },
  { path: "src/renderer/public/favicon.svg", build: async () => renderAppIconSvg("favicon") },
  { path: "src/renderer/public/apple-touch-icon.png", build: (rasterize) => rasterize("ios-default", 180) },
];

const iosAppIcons = [
  { filename: "AppIcon-512@2x.png", variant: "ios-default", appearance: null },
  { filename: "AppIcon-512@2x-dark.png", variant: "ios-default", appearance: "dark" },
  { filename: "AppIcon-512@2x-tinted.png", variant: "ios-tinted", appearance: "tinted" },
] as const;

const androidDensities = [
  { name: "mdpi", legacy: 48, adaptive: 108 },
  { name: "hdpi", legacy: 72, adaptive: 162 },
  { name: "xhdpi", legacy: 96, adaptive: 216 },
  { name: "xxhdpi", legacy: 144, adaptive: 324 },
  { name: "xxxhdpi", legacy: 192, adaptive: 432 },
] as const;

const androidLayers = [
  { file: "ic_launcher_foreground.png", variant: "android-foreground" },
  { file: "ic_launcher_background.png", variant: "android-background" },
  { file: "ic_launcher_monochrome.png", variant: "android-monochrome" },
] as const;

const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
`;

export async function writeIconAssets(appDir: string, rasterize: Rasterize): Promise<void> {
  for (const asset of ICON_ASSETS) {
    await writeFileWithDirs(path.join(appDir, asset.path), await asset.build(rasterize));
  }
}

/**
 * Replaces the app icons inside Capacitor's generated native projects. A platform whose project is missing is skipped
 * and reported false, so this is safe to run before `cap add`.
 */
export async function syncCapacitorIcons(options: {
  iosDir?: string;
  androidDir?: string;
  rasterize: Rasterize;
}): Promise<{ ios: boolean; android: boolean }> {
  const { rasterize } = options;
  const xcassets = options.iosDir === undefined ? undefined : path.join(options.iosDir, "App/App/Assets.xcassets");
  const res = options.androidDir === undefined ? undefined : path.join(options.androidDir, "app/src/main/res");
  const ios = xcassets !== undefined && existsSync(xcassets);
  const android = res !== undefined && existsSync(res);

  if (ios) {
    const iconSet = path.join(xcassets, "AppIcon.appiconset");
    await rm(iconSet, { recursive: true, force: true });
    const images = [];
    for (const { filename, variant, appearance } of iosAppIcons) {
      await writeFileWithDirs(path.join(iconSet, filename), await rasterize(variant, 1024));
      images.push({
        ...(appearance === null ? {} : { appearances: [{ appearance: "luminosity", value: appearance }] }),
        filename,
        idiom: "universal",
        platform: "ios",
        size: "1024x1024",
      });
    }
    const contents = { images, info: { author: "xcode", version: 1 } };
    await writeFile(path.join(iconSet, "Contents.json"), `${JSON.stringify(contents, null, 2)}\n`);
  }

  if (android) {
    for (const name of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
      await writeFileWithDirs(path.join(res, "mipmap-anydpi-v26", name), adaptiveIconXml);
    }
    for (const density of androidDensities) {
      const dir = path.join(res, `mipmap-${density.name}`);
      await writeFileWithDirs(path.join(dir, "ic_launcher.png"), await rasterize("desktop", density.legacy));
      await writeFileWithDirs(
        path.join(dir, "ic_launcher_round.png"),
        await rasterize("android-round", density.legacy),
      );
      for (const layer of androidLayers) {
        await writeFileWithDirs(path.join(dir, layer.file), await rasterize(layer.variant, density.adaptive));
      }
    }
  }

  return { ios, android };
}

/** Starts a headless Chromium that rasterizes icons one at a time on a single reused page. */
export async function launchRasterizer(): Promise<{ rasterize: Rasterize; close: () => Promise<void> }> {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
  let queue: Promise<unknown> = Promise.resolve();

  const draw = async (variant: IconVariant, size: number): Promise<Uint8Array> => {
    await page.setContent(
      `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;` +
        `height:${size}px}</style>${renderAppIconSvg(variant)}`,
    );
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: size, height: size }, omitBackground: true });
    return opaqueVariants.has(variant) ? stripPngAlphaToRgb(png) : png;
  };

  return {
    // One page means one drawing at a time, so concurrent callers are chained rather than interleaved.
    rasterize: (variant, size) => {
      const result = queue.then(() => draw(variant, size));
      queue = result.catch(() => undefined);
      return result;
    },
    close: () => browser.close(),
  };
}

async function writeFileWithDirs(file: string, contents: Uint8Array | string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, contents);
}

if (import.meta.main) {
  const appDir = path.resolve(import.meta.dirname, "..");
  const { rasterize, close } = await launchRasterizer();
  try {
    await writeIconAssets(appDir, rasterize);
    console.log(`Wrote ${ICON_ASSETS.length} icon files.`);
    if (process.argv.includes("--sync-native")) {
      const synced = await syncCapacitorIcons({
        iosDir: path.join(appDir, "ios"),
        androidDir: path.join(appDir, "android"),
        rasterize,
      });
      console.log(
        `Native icons synced: iOS ${synced.ios ? "yes" : "skipped"}, Android ${synced.android ? "yes" : "skipped"}.`,
      );
    }
  } finally {
    await close();
  }
}
