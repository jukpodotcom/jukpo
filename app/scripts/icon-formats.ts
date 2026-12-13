// Byte-level PNG, ICO, and ICNS handling for the icon generator, so no image tooling dependency is needed.
// Callers pass whole PNG files in and get whole files out; chunk layouts, filters, and checksums stay in here.
import { crc32, deflateSync, inflateSync } from "node:zlib";

export type PngHeader = { width: number; height: number; bitDepth: number; colorType: number };

/** ICNS chunk types that hold a PNG, keyed to the pixel size Apple expects in each. */
export const ICNS_PNG_SIZES = {
  icp4: 16,
  icp5: 32,
  ic07: 128,
  ic08: 256,
  ic09: 512,
  ic10: 1024,
  ic11: 32,
  ic12: 64,
  ic13: 256,
  ic14: 512,
} as const;

export type IcnsOsType = keyof typeof ICNS_PNG_SIZES;

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const colorTypeRgb = 2;
const colorTypeRgba = 6;

export function readPngHeader(bytes: Uint8Array): PngHeader {
  const png = Buffer.from(bytes);
  if (png.length < 33 || !png.subarray(0, 8).equals(pngSignature)) throw new Error("Not a PNG file.");
  if (png.toString("latin1", 12, 16) !== "IHDR") throw new Error("PNG is missing its IHDR chunk.");
  return {
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
    bitDepth: png.readUInt8(24),
    colorType: png.readUInt8(25),
  };
}

/**
 * Re-encodes a fully opaque 8-bit RGBA PNG as RGB with no alpha channel, as App Store Connect requires (ITMS-90717).
 * RGB input passes through unchanged; a translucent pixel throws rather than being silently flattened.
 */
export function stripPngAlphaToRgb(pngBytes: Uint8Array): Buffer {
  const header = readPngHeader(pngBytes);
  if (header.bitDepth !== 8 || (header.colorType !== colorTypeRgba && header.colorType !== colorTypeRgb)) {
    throw new Error(`Unsupported PNG: bit depth ${header.bitDepth}, color type ${header.colorType}.`);
  }
  if (header.colorType === colorTypeRgb) return Buffer.from(pngBytes);
  const { width, height } = header;
  const rgba = unfilter(inflateSync(concatIdat(Buffer.from(pngBytes))), width, height, 4);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const out = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      const pixel = (y * width + x) * 4;
      if (rgba[pixel + 3] !== 255) throw new Error(`PNG has a translucent pixel at ${x},${y}.`);
      rgba.copy(rows, out + 1 + x * 3, pixel, pixel + 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, colorTypeRgb, 0, 0, 0], 8);
  return Buffer.concat([
    pngSignature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(rows, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Packs square PNGs into a Windows .ico; Windows reads PNG entries natively since Vista. */
export function packIco(entries: readonly { size: number; png: Uint8Array }[]): Buffer {
  const directory = Buffer.alloc(6 + entries.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(entries.length, 4);
  let offset = directory.length;
  entries.forEach(({ size, png }, index) => {
    expectSquare(png, size, `ICO entry ${index}`);
    if (size > 256) throw new Error(`ICO entries cannot exceed 256 px; got ${size}.`);
    const entry = 6 + index * 16;
    // A 0 byte means 256, the largest size the format can name.
    directory.writeUInt8(size % 256, entry);
    directory.writeUInt8(size % 256, entry + 1);
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(png.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([directory, ...entries.map(({ png }) => png)]);
}

export function packIcns(entries: readonly { osType: IcnsOsType; png: Uint8Array }[]): Buffer {
  const chunks = entries.map(({ osType, png }) => {
    expectSquare(png, ICNS_PNG_SIZES[osType], `ICNS ${osType}`);
    const header = Buffer.alloc(8);
    header.write(osType, 0, "latin1");
    header.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([header, png]);
  });
  const header = Buffer.alloc(8);
  header.write("icns", 0, "latin1");
  header.writeUInt32BE(8 + chunks.reduce((total, chunk) => total + chunk.length, 0), 4);
  return Buffer.concat([header, ...chunks]);
}

function expectSquare(png: Uint8Array, size: number, label: string): void {
  const { width, height } = readPngHeader(png);
  if (width !== size || height !== size) throw new Error(`${label} must be ${size}×${size}; got ${width}×${height}.`);
}

function concatIdat(png: Buffer): Buffer {
  const parts: Buffer[] = [];
  for (let offset = 8; offset + 8 <= png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    if (type === "IDAT") parts.push(png.subarray(offset + 8, offset + 8 + length));
    if (type === "IEND") break;
    offset += length + 12;
  }
  return Buffer.concat(parts);
}

/** Reverses PNG scanline filters 0–4 (None, Sub, Up, Average, Paeth) into raw pixel rows. */
function unfilter(data: Buffer, width: number, height: number, bytesPerPixel: number): Buffer {
  const stride = width * bytesPerPixel;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)];
    const source = y * (stride + 1) + 1;
    const row = y * stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= bytesPerPixel ? (pixels[row + i - bytesPerPixel] ?? 0) : 0;
      const up = y > 0 ? (pixels[row - stride + i] ?? 0) : 0;
      const upLeft = y > 0 && i >= bytesPerPixel ? (pixels[row - stride + i - bytesPerPixel] ?? 0) : 0;
      const raw = data[source + i] ?? 0;
      switch (filter) {
        case 0:
          pixels[row + i] = raw;
          break;
        case 1:
          pixels[row + i] = raw + left;
          break;
        case 2:
          pixels[row + i] = raw + up;
          break;
        case 3:
          pixels[row + i] = raw + ((left + up) >> 1);
          break;
        case 4:
          pixels[row + i] = raw + paeth(left, up, upLeft);
          break;
        default:
          throw new Error(`Unknown PNG filter ${filter} on row ${y}.`);
      }
    }
  }
  return pixels;
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}
