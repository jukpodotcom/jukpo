import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { chromium, type Browser } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FLYNT_ICON_PALETTE, NIB_GEOMETRY, renderAppIconSvg, type IconVariant } from "../src/brand-mark.ts";
import { ICON_ASSETS, launchRasterizer, syncCapacitorIcons } from "./generate-icons.ts";
import { packIcns, packIco, readPngHeader, stripPngAlphaToRgb } from "./icon-formats.ts";

const appDir = path.resolve(import.meta.dirname, "..");
const rgb = 2;
const rgba = 6;

describe("PNG handling", () => {
  it("strips alpha from RGBA rows written with every scanline filter", () => {
    const pixels = Array.from({ length: 5 }, (_, y) =>
      Array.from({ length: 3 }, (_, x) => [(x * 97 + y * 31) % 256, (x * 13 + y * 151) % 256, (x + y) * 40, 255]),
    );
    const stripped = stripPngAlphaToRgb(encodePng(pixels));

    expect(readPngHeader(stripped)).toEqual({ width: 3, height: 5, bitDepth: 8, colorType: rgb });
    expect(decodeUnfilteredRgb(stripped)).toEqual(pixels.map((row) => row.map(([r, g, b]) => [r, g, b])));
  });

  it("passes RGB through and refuses translucent pixels", () => {
    const opaque = stripPngAlphaToRgb(encodePng([[[1, 2, 3, 255]]]));
    expect(stripPngAlphaToRgb(opaque)).toEqual(opaque);
    expect(() => stripPngAlphaToRgb(encodePng([[[1, 2, 3, 128]]]))).toThrow(/translucent/);
  });

  it("rejects bytes that are not a PNG", () => {
    expect(() => readPngHeader(Buffer.from("GIF89a, definitely not a PNG file here"))).toThrow(/Not a PNG/);
  });
});

describe("icon containers", () => {
  it("packs PNG entries into an ICO directory", () => {
    const entries = [1, 2].map((size) => ({ size, png: solidPng(size) }));
    const ico = packIco(entries);
    expect(readIco(ico).map(({ size, png }) => ({ size, png: Buffer.from(png) }))).toEqual(entries);
  });

  it("packs PNG chunks into an ICNS file and checks each chunk's size", () => {
    const png = solidPng(16);
    const icns = packIcns([{ osType: "icp4", png }]);
    expect(readIcns(icns)).toEqual([{ osType: "icp4", png }]);
    expect(() => packIcns([{ osType: "ic07", png }])).toThrow(/128×128/);
  });
});

describe("committed icon assets", () => {
  const pngs: Record<string, { size: number; colorType: number }> = {
    "build/icon.png": { size: 512, colorType: rgba },
    "build/icon-mac.png": { size: 512, colorType: rgba },
    ...Object.fromEntries(
      [16, 32, 48, 64, 128, 256, 512, 1024].map((size) => [
        `build/icons/${size}x${size}.png`,
        { size, colorType: rgba },
      ]),
    ),
    "assets/icon-only.png": { size: 1024, colorType: rgb },
    "assets/icon-dark.png": { size: 1024, colorType: rgb },
    "assets/icon-tinted.png": { size: 1024, colorType: rgb },
    "assets/icon-background.png": { size: 1024, colorType: rgb },
    "assets/icon-foreground.png": { size: 1024, colorType: rgba },
    "assets/icon-monochrome.png": { size: 1024, colorType: rgba },
    "src/renderer/public/apple-touch-icon.png": { size: 180, colorType: rgb },
  };

  it("covers every file the generator writes", () => {
    const checked = [...Object.keys(pngs), "build/icon.ico", "build/icon.icns", "src/renderer/public/favicon.svg"];
    expect(ICON_ASSETS.map((asset) => asset.path).sort()).toEqual(checked.sort());
  });

  it.each(Object.entries(pngs))("%s has the expected size and colour type", async (file, { size, colorType }) => {
    const header = readPngHeader(await readFile(path.join(appDir, file)));
    expect(header).toEqual({ width: size, height: size, bitDepth: 8, colorType });
  });

  it("build/icon.ico holds the Windows sizes as PNGs", async () => {
    const entries = readIco(await readFile(path.join(appDir, "build/icon.ico")));
    expect(entries.map(({ size }) => size)).toEqual([16, 24, 32, 48, 64, 128, 256]);
    for (const { size, png } of entries) expect(readPngHeader(png)).toMatchObject({ width: size, height: size });
  });

  it("build/icon.icns holds every PNG slot iconutil recognises", async () => {
    const chunks = readIcns(await readFile(path.join(appDir, "build/icon.icns")));
    expect(chunks.map(({ osType }) => osType)).toEqual([
      "icp4",
      "icp5",
      "ic07",
      "ic08",
      "ic09",
      "ic10",
      "ic11",
      "ic12",
      "ic13",
      "ic14",
    ]);
    const sizes = [16, 32, 128, 256, 512, 1024, 32, 64, 256, 512];
    chunks.forEach(({ png }, i) => expect(readPngHeader(png).width).toBe(sizes[i]));
  });

  it("favicon.svg is the current brand drawing", async () => {
    const favicon = await readFile(path.join(appDir, "src/renderer/public/favicon.svg"), "utf8");
    expect(favicon).toBe(renderAppIconSvg("favicon"));
  });
});

describe("brand drawings", () => {
  const variants: IconVariant[] = [
    "macos",
    "desktop",
    "favicon",
    "ios-default",
    "ios-tinted",
    "android-foreground",
    "android-monochrome",
    "android-round",
  ];

  it.each(variants)("%s draws the official nib", (variant) => {
    const svg = renderAppIconSvg(variant);
    expect(svg).toContain(`d="${NIB_GEOMETRY.path}"`);
    expect(svg).toContain('clip-path="url(#nib-silhouette)"');
  });

  it("uses the brand's dark icon colours and reserves the specular bezel for desktop icons", () => {
    const svg = renderAppIconSvg("ios-default");
    for (const color of [FLYNT_ICON_PALETTE.bg, FLYNT_ICON_PALETTE.bg2, FLYNT_ICON_PALETTE.nibGold]) {
      expect(svg).toContain(color);
    }
    expect(svg).not.toContain("tile-rim");
    expect(renderAppIconSvg("macos")).toContain('stroke="url(#tile-rim)"');
    expect(renderAppIconSvg("desktop")).toContain('stroke="url(#tile-rim)"');
    expect(renderAppIconSvg("android-background")).not.toContain("<path");
  });
});

describe("rasterized icons", { timeout: 60_000 }, () => {
  let rasterizer: Awaited<ReturnType<typeof launchRasterizer>>;
  let browser: Browser;
  let fixture: string;

  beforeAll(async () => {
    rasterizer = await launchRasterizer();
    browser = await chromium.launch();
    fixture = await mkdtemp(path.join(tmpdir(), "jukpo-icons-"));
  });

  afterAll(async () => {
    await rasterizer.close();
    await browser.close();
    await rm(fixture, { recursive: true, force: true });
  });

  it.each(["android-foreground", "android-monochrome"] as const)(
    "%s keeps every inked pixel inside Android's 66/108 safe zone",
    async (variant) => {
      const size = 432;
      const outside = await countInkOutsideCircle(
        browser,
        await rasterizer.rasterize(variant, size),
        (size * 66) / 108,
      );
      expect(outside).toBe(0);
    },
  );

  it("writes the iOS app icon set and Android launcher icons into Capacitor projects", async () => {
    const iosDir = path.join(fixture, "ios");
    const androidDir = path.join(fixture, "android");
    await mkdir(path.join(iosDir, "App/App/Assets.xcassets/AppIcon.appiconset"), { recursive: true });
    await mkdir(path.join(androidDir, "app/src/main/res"), { recursive: true });

    expect(await syncCapacitorIcons({ iosDir, androidDir, rasterize: rasterizer.rasterize })).toEqual({
      ios: true,
      android: true,
    });

    const iconSet = path.join(iosDir, "App/App/Assets.xcassets/AppIcon.appiconset");
    const contents: unknown = JSON.parse(await readFile(path.join(iconSet, "Contents.json"), "utf8"));
    expect(contents).toMatchObject({
      images: [
        { filename: "AppIcon-512@2x.png", idiom: "universal", platform: "ios", size: "1024x1024" },
        { filename: "AppIcon-512@2x-dark.png", appearances: [{ appearance: "luminosity", value: "dark" }] },
        { filename: "AppIcon-512@2x-tinted.png", appearances: [{ appearance: "luminosity", value: "tinted" }] },
      ],
    });
    for (const name of ["AppIcon-512@2x.png", "AppIcon-512@2x-dark.png", "AppIcon-512@2x-tinted.png"]) {
      expect(readPngHeader(await readFile(path.join(iconSet, name)))).toMatchObject({ width: 1024, colorType: rgb });
    }

    const res = path.join(androidDir, "app/src/main/res");
    for (const name of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
      const xml = await readFile(path.join(res, "mipmap-anydpi-v26", name), "utf8");
      for (const layer of ["background", "foreground", "monochrome"]) {
        expect(xml).toContain(`<${layer} android:drawable="@mipmap/ic_launcher_${layer}"/>`);
      }
    }
    const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
    for (const [density, legacy] of Object.entries(densities)) {
      const dir = path.join(res, `mipmap-${density}`);
      const adaptive = (legacy * 108) / 48;
      const expected: Record<string, { width: number; colorType: number }> = {
        "ic_launcher.png": { width: legacy, colorType: rgba },
        "ic_launcher_round.png": { width: legacy, colorType: rgba },
        "ic_launcher_foreground.png": { width: adaptive, colorType: rgba },
        "ic_launcher_background.png": { width: adaptive, colorType: rgb },
        "ic_launcher_monochrome.png": { width: adaptive, colorType: rgba },
      };
      expect((await readdir(dir)).sort()).toEqual(Object.keys(expected).sort());
      for (const [file, header] of Object.entries(expected)) {
        expect(readPngHeader(await readFile(path.join(dir, file)))).toMatchObject(header);
      }
    }
  });

  it("skips platforms whose native project does not exist", async () => {
    const missing = path.join(fixture, "missing");
    expect(await syncCapacitorIcons({ iosDir: missing, androidDir: missing, rasterize: rasterizer.rasterize })).toEqual(
      {
        ios: false,
        android: false,
      },
    );
    expect(existsSync(missing)).toBe(false);
  });
});

/** Writes an 8-bit RGBA PNG, cycling row filters through None, Sub, Up, Average, and Paeth. */
function encodePng(pixels: readonly (readonly number[][])[]): Buffer {
  const height = pixels.length;
  const width = pixels[0]?.length ?? 0;
  const raw = pixels.map((row) => row.flat());
  const rows = raw.map((row, y) => {
    const filter = y % 5;
    const above = raw[y - 1];
    const filtered = row.map((value, i) => {
      const left = i >= 4 ? (row[i - 4] ?? 0) : 0;
      const up = above?.[i] ?? 0;
      const upLeft = i >= 4 ? (above?.[i - 4] ?? 0) : 0;
      const predictor = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter] ?? 0;
      return (value - predictor) & 0xff;
    });
    return [filter, ...filtered];
  });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, rgba, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from(rows.flat()))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function solidPng(size: number): Buffer {
  return encodePng(Array.from({ length: size }, () => Array.from({ length: size }, () => [16, 14, 12, 255])));
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const [a, b, c] = [Math.abs(estimate - left), Math.abs(estimate - up), Math.abs(estimate - upLeft)];
  if (a <= b && a <= c) return left;
  return b <= c ? up : upLeft;
}

function chunk(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length, 0);
  header.write(type, 4, "latin1");
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), data])), 0);
  return Buffer.concat([header, data, checksum]);
}

/** Reads back an RGB PNG whose rows all use filter None, as stripPngAlphaToRgb writes them. */
function decodeUnfilteredRgb(png: Buffer): number[][][] {
  const { width, height } = readPngHeader(png);
  const idatLength = png.readUInt32BE(33);
  expect(png.toString("latin1", 37, 41)).toBe("IDAT");
  const data = inflateSync(png.subarray(41, 41 + idatLength));
  return Array.from({ length: height }, (_, y) => {
    const row = y * (width * 3 + 1);
    expect(data[row]).toBe(0);
    return Array.from({ length: width }, (_, x) => [...data.subarray(row + 1 + x * 3, row + 4 + x * 3)]);
  });
}

function readIco(ico: Buffer): { size: number; png: Buffer }[] {
  expect([ico.readUInt16LE(0), ico.readUInt16LE(2)]).toEqual([0, 1]);
  return Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const entry = 6 + i * 16;
    const offset = ico.readUInt32LE(entry + 12);
    return { size: ico.readUInt8(entry) || 256, png: ico.subarray(offset, offset + ico.readUInt32LE(entry + 8)) };
  });
}

function readIcns(icns: Buffer): { osType: string; png: Buffer }[] {
  expect(icns.toString("latin1", 0, 4)).toBe("icns");
  expect(icns.readUInt32BE(4)).toBe(icns.length);
  const chunks = [];
  for (let offset = 8; offset < icns.length; offset += icns.readUInt32BE(offset + 4)) {
    chunks.push({
      osType: icns.toString("latin1", offset, offset + 4),
      png: icns.subarray(offset + 8, offset + icns.readUInt32BE(offset + 4)),
    });
  }
  return chunks;
}

async function countInkOutsideCircle(browser: Browser, png: Uint8Array, diameter: number): Promise<number> {
  const page = await browser.newPage();
  try {
    return await page.evaluate(
      async ({ src, radius }) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext("2d");
        if (context === null) throw new Error("No 2D canvas.");
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, image.width, image.height);
        let outside = 0;
        for (let y = 0; y < image.height; y++) {
          for (let x = 0; x < image.width; x++) {
            const alpha = data[(y * image.width + x) * 4 + 3] ?? 0;
            const distance = Math.hypot(x + 0.5 - image.width / 2, y + 0.5 - image.height / 2);
            if (alpha > 0 && distance > radius) outside++;
          }
        }
        return outside;
      },
      { src: `data:image/png;base64,${Buffer.from(png).toString("base64")}`, radius: diameter / 2 },
    );
  } finally {
    await page.close();
  }
}
