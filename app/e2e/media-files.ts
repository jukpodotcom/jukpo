// Sound, video, and picture files for E2E tests to upload, made at run time so the repository holds no binaries. Each
// is in a format every Chromium plays without proprietary codecs.
import { crc32, deflateSync } from "node:zlib";
import type { Page } from "@playwright/test";

/** A `width` × `height` PNG of one solid sage colour. */
export function solidPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(2, 9);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([126, 160, 120]))]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
}

/** A quiet 440 Hz tone `seconds` long, as an 8 kHz mono 16-bit WAV. */
export function toneWav(seconds: number): Buffer {
  const rate = 8000;
  const samples = Math.round(rate * seconds);
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0, "latin1");
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8, "latin1");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "latin1");
  wav.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) {
    wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * index) / rate) * 3000), 44 + index * 2);
  }
  return wav;
}

/** Bytes named and typed as an MP3 that no player can decode. */
export const brokenMp3 = Buffer.from("This is not an MP3 file, only words. ".repeat(64));

/** A short 160 × 90 WebM clip of a moving square, recorded by `page`'s own MediaRecorder. */
export async function recordedClip(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("No 2D canvas");
    const recorder = new MediaRecorder(canvas.captureStream(15), { mimeType: "video/webm;codecs=vp8" });
    const chunks: Blob[] = [];
    recorder.addEventListener("dataavailable", (event) => chunks.push(event.data));
    const stopped = new Promise((resolve) => recorder.addEventListener("stop", resolve));
    let frame = 0;
    const draw = () => {
      context.fillStyle = "#203040";
      context.fillRect(0, 0, 160, 90);
      context.fillStyle = "#e0a040";
      context.fillRect((frame * 8) % 140, 30, 20, 20);
      frame++;
    };
    draw();
    recorder.start();
    const timer = setInterval(draw, 60);
    await new Promise((resolve) => setTimeout(resolve, 900));
    recorder.stop();
    clearInterval(timer);
    await stopped;
    return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
  });
  return Buffer.from(bytes);
}

/** Counts, on `document.body`'s `data-media-errors`, every sound or video in `page` that fails to play. */
export async function countMediaErrors(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    document.body.dataset.mediaErrors = "0";
    document.addEventListener(
      "error",
      (event) => {
        if (!(event.target instanceof HTMLMediaElement)) return;
        document.body.dataset.mediaErrors = String(Number(document.body.dataset.mediaErrors) + 1);
      },
      true,
    );
  });
  return () => page.evaluate(() => Number(document.body.dataset.mediaErrors));
}
