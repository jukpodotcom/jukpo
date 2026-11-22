/**
 * The bridge's one method table. It is the only place that knows which port
 * methods cross the process boundary and what arguments each takes, and it
 * drives all three ends: the preload builds `window.jukpo` from it, the main
 * process registers one handler per entry, and `checkArgs` validates every
 * call from the renderer. A method added to the port's files or to `Port` is
 * a compile error here until it has a signature, so nothing can be exposed
 * unvalidated.
 *
 * Every port is a security boundary (AGENTS.md): fixed operations with typed,
 * validated arguments; never a command, an argument list or a URL chosen by
 * the renderer. Pure (no Node, no Electron) so the sandboxed preload can import it.
 */
import type { DeviceFiles, Port, RecordFiles } from "../core/port";

/** "string"; "expect": "absent" or a file version (a kind, a size, a modified time and a content hash). */
type ArgType = "string" | "expect";

const RECORD_METHODS = {
  readText: ["string"],
  list: ["string"],
  stat: ["string"],
  appendText: ["string", "string"],
  writeText: ["string", "string", "expect"],
} as const satisfies Record<keyof RecordFiles, readonly ArgType[]>;

const DEVICE_METHODS = {
  readText: ["string"],
  list: ["string"],
  stat: ["string"],
  appendText: ["string", "string"],
  writeText: ["string", "string"],
  remove: ["string"],
} as const satisfies Record<keyof DeviceFiles, readonly ArgType[]>;

/** The port's own methods, beside the two file roots. The clock and random bytes do not cross: the renderer has its own. */
const PORT_METHODS = { machine: [] } as const satisfies Record<Exclude<keyof Port, "record" | "device" | "clock" | "random" | "models">, readonly ArgType[]>;

/** Every method that crosses, by channel name: "record:readText", "device:remove", "port:machine". */
export const CHANNELS: Record<string, readonly ArgType[]> = {
  ...Object.fromEntries(Object.entries(RECORD_METHODS).map(([m, types]) => [`record:${m}`, types])),
  ...Object.fromEntries(Object.entries(DEVICE_METHODS).map(([m, types]) => [`device:${m}`, types])),
  ...Object.fromEntries(Object.entries(PORT_METHODS).map(([m, types]) => [`port:${m}`, types])),
};

export const RECORD_METHOD_NAMES = Object.keys(RECORD_METHODS) as (keyof RecordFiles)[];
export const DEVICE_METHOD_NAMES = Object.keys(DEVICE_METHODS) as (keyof DeviceFiles)[];
export const PORT_METHOD_NAMES = Object.keys(PORT_METHODS) as (keyof typeof PORT_METHODS)[];

const MAX_STRING = 64 * 1024 * 1024;

const isCount = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isStat = (x: unknown): boolean => {
  if (typeof x !== "object" || x === null) return false;
  const o = x as Record<string, unknown>;
  return (o["kind"] === "file" || o["kind"] === "dir") && isCount(o["size"]) && isCount(o["modified"]) && typeof o["hash"] === "string" && /^[0-9a-f]{32}$/.test(o["hash"]);
};

/** Throws unless `args` is exactly the arguments the channel declares. */
export function checkArgs(channel: string, args: readonly unknown[]): void {
  const types = CHANNELS[channel];
  if (!types) throw new TypeError(`${channel}: not a method of the port`);
  if (args.length !== types.length) throw new TypeError(`${channel}: expected ${types.length} arguments`);
  types.forEach((type, i) => {
    const v = args[i];
    if (type === "string") {
      if (typeof v !== "string") throw new TypeError(`${channel}: argument ${i + 1} must be a string`);
      if (v.length > MAX_STRING) throw new TypeError(`${channel}: argument ${i + 1} is too long`);
    } else if (v !== "absent" && !isStat(v)) {
      throw new TypeError(`${channel}: argument ${i + 1} must be "absent" or a file version`);
    }
  });
}
