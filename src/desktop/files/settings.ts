/**
 * The device folder's `settings.json`: the one module that reads and writes the whole file. Two owners keep a key each
 * in it (places.ts, the models' store), and each changes it only through `changeSettings`, so neither writes back a
 * copy it read before the other's change landed.
 *
 * Callers may rely on: `readSettings` gives the object or "damaged"; `changeSettings` applies `change` to the file as
 * it is once earlier changes landed and leaves a damaged file alone.
 */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createDeviceFiles } from "./files";
import { isObject } from "../../core/record/schema";

const SETTINGS = "settings.json";

export type Settings = Readonly<Record<string, unknown>>;

export async function readSettings(device: string): Promise<Settings | "damaged"> {
  let text: string;
  try {
    text = await readFile(join(device, SETTINGS), "utf8");
  } catch (e) {
    const code = typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : undefined;
    if (code === "ENOENT" || code === "ENOTDIR") return {};
    throw Object.assign(new Error(`${code ?? "EIO"}: ${SETTINGS} cannot be read`), { code: code ?? "EIO" });
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? parsed : "damaged";
  } catch {
    return "damaged";
  }
}

/** The tail of each file's queue of changes, by the file's absolute path. */
const queues = new Map<string, Promise<unknown>>();

export function changeSettings(device: string, change: (settings: Settings) => Settings): Promise<boolean> {
  const file = resolve(device, SETTINGS);
  const run = async (): Promise<boolean> => {
    const settings = await readSettings(device);
    if (settings === "damaged") return false;
    const next = change(settings);
    if (next !== settings)
      await createDeviceFiles(device).writeText(SETTINGS, `${JSON.stringify({ format: 1, ...next }, null, 2)}\n`);
    return true;
  };
  const done = (queues.get(file) ?? Promise.resolve()).then(run, run);
  const tail = done.catch(() => undefined);
  queues.set(file, tail);
  void tail.then(() => {
    if (queues.get(file) === tail) queues.delete(file);
  });
  return done;
}
