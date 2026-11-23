/**
 * Where the two folders are, and how the learner changes where the record is.
 * This is the desktop adapter's job, done before the core starts, because it
 * needs absolute paths, which the core never sees.
 *
 * - The device folder is Electron's per-user data folder (`userData`): this
 *   device's own files, never synced.
 * - The record is, first match wins:
 *   1. `JUKPO_HOME/record` when JUKPO_HOME is set and non-empty (the device
 *      folder is then JUKPO_HOME itself); `settings.json` is ignored. Tests
 *      and Playwright's scratch home use this.
 *   2. the folder the learner chose, saved in the device folder's
 *      `settings.json` as `record.path`;
 *   3. on Linux, `$XDG_DATA_HOME/Jukpo/record`, else `~/.local/share/Jukpo/record`
 *      (the record is data, and `userData` is a configuration folder there);
 *      on macOS and Windows, `record/` inside `userData`, already the data folder.
 *   Never `userData` itself: that holds Chromium's own files.
 *
 * Never silently a fresh record. If the learner chose a folder and it is now
 * missing (an unplugged drive) or no longer holds a record, or `settings.json`
 * does not parse, `resolvePlaces` reports a `problem` and the app refuses to
 * open the record (every record call fails with the problem's code), rather
 * than starting an empty one somewhere else. Only the default place, which
 * the learner never chose, may be created fresh.
 *
 * Moving the record happens at the NEXT START, before the core opens anything,
 * so no writer is running while files are copied. `requestRecordFolder` only
 * saves the request (`record.next`). At start, `resolvePlaces` carries it out:
 * a folder holding a record is used as it is (how a second device joins a
 * synced record); an empty or missing one receives a copy of the current
 * record, made in a hidden sibling, checked file by file against the original,
 * then renamed into place; any other folder gets a `Jukpo/` folder inside it,
 * treated the same way. The old record is kept, nothing is merged or deleted.
 * If the move fails (or there is no record yet to move) the current record
 * stays in use and `notice` says why.
 * Hidden `.<name>.copy-*` siblings left by a crashed move are removed at start.
 * `settings.json` is rewritten whole with every field it had kept.
 */
import { cp, mkdir, readdir, readFile, rename, rm, rmdir, stat } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createDeviceFiles } from "./files";

export const RECORD_MARKER = "jukpo-record.json";
const SETTINGS = "settings.json";

export interface Problem {
  readonly code: "SETTINGS_DAMAGED" | "RECORD_MISSING" | "NOT_A_RECORD";
  /** Safe to show the renderer: no absolute path. */
  readonly message: string;
}

export interface Places {
  readonly device: string;
  readonly record: string;
  /** Set when the record must not be opened (see above). */
  readonly problem: Problem | null;
  /** Something the learner should be told that is not fatal, such as a move that failed and was left undone. */
  readonly notice: string | null;
}

export interface Environment {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: string;
  readonly home: string;
  readonly userData: string;
}

type Settings = Record<string, unknown>;
type SettingsRead = { state: "ok"; settings: Settings } | { state: "damaged" };

async function readSettings(device: string): Promise<SettingsRead> {
  let text: string;
  try {
    text = await readFile(join(device, SETTINGS), "utf8");
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT" || (e as { code?: string }).code === "ENOTDIR") return { state: "ok", settings: {} };
    throw e;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? { state: "ok", settings: parsed as Settings } : { state: "damaged" };
  } catch {
    return { state: "damaged" };
  }
}

const DAMAGED: Problem = { code: "SETTINGS_DAMAGED", message: "settings.json does not parse, or says something unusable about where the record is, so Jukpo does not know where it is; it was left alone. Repair or remove that file in Jukpo's settings folder, then start again" };

/** `record`, if there is one, is an object whose `path` and `next`, if there are any, are absolute paths: anything else is not a quiet fall back to the default place. */
function wellFormed(settings: Settings): boolean {
  const record = settings["record"];
  if (record === undefined) return true;
  if (typeof record !== "object" || record === null || Array.isArray(record)) return false;
  return (["path", "next"] as const).every((key) => (record as Settings)[key] === undefined || absolutePath((record as Settings)[key]) !== null);
}

const recordOf = (s: Settings): Settings => (typeof s["record"] === "object" && s["record"] !== null ? (s["record"] as Settings) : {});
const withoutNext = (r: Settings): Settings => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "next"));
const absolutePath = (x: unknown): string | null => (typeof x === "string" && isAbsolute(x) ? x : null);

async function writeSettings(device: string, settings: Settings): Promise<void> {
  await createDeviceFiles(device).writeText(SETTINGS, `${JSON.stringify({ format: 1, ...settings }, null, 2)}\n`);
}

function defaultRecord({ env, platform, home, userData }: Environment): string {
  if (platform !== "linux") return join(userData, "record");
  const xdg = env["XDG_DATA_HOME"];
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, ".local", "share"), "Jukpo", "record");
}

export async function resolvePlaces(where: Environment): Promise<Places> {
  const fromEnv = where.env["JUKPO_HOME"];
  if (fromEnv) return { device: fromEnv, record: join(fromEnv, "record"), problem: null, notice: null };

  const device = where.userData;
  const fallback = defaultRecord(where);
  const read = await readSettings(device);
  if (read.state === "damaged") {
    return { device, record: fallback, notice: null, problem: DAMAGED };
  }
  let { settings } = read;
  if (!wellFormed(settings)) return { device, record: fallback, notice: null, problem: DAMAGED };
  let saved = absolutePath(recordOf(settings)["path"]);
  let current = saved ?? fallback;
  let notice: string | null = null;

  const next = absolutePath(recordOf(settings)["next"]);
  if (next) {
    await removeStaleCopies(next);
    await removeStaleCopies(join(next, "Jukpo"));
    try {
      const target = await moveRecord(current, next);
      settings = { ...settings, record: { ...withoutNext(recordOf(settings)), path: target } };
      await writeSettings(device, settings);
      saved = target;
      current = target;
    } catch (e) {
      settings = { ...settings, record: withoutNext(recordOf(settings)) };
      await writeSettings(device, settings);
      notice = `The record was not moved, and is still where it was: ${(e as Error).message}`;
    }
  }
  await removeStaleCopies(current);

  if (saved) {
    if (!(await exists(saved))) return { device, record: saved, notice, problem: { code: "RECORD_MISSING", message: "the folder chosen for the record is missing (is its drive connected?). Nothing was made in its place; connect it and start again" } };
    if (!(await isRecord(saved))) return { device, record: saved, notice, problem: { code: "NOT_A_RECORD", message: "the folder chosen for the record holds no jukpo-record.json (is it the right folder, and has it finished syncing?). Nothing was changed; fix that and start again" } };
  }
  return { device, record: current, problem: null, notice };
}

/** Saves the learner's choice of folder; it takes effect, and is carried out, at the next start. */
export async function requestRecordFolder(device: string, chosen: string): Promise<void> {
  if (!isAbsolute(chosen)) throw new Error("EINVAL: the record folder must be an absolute path");
  const read = await readSettings(device);
  if (read.state === "damaged") throw new Error(`EDAMAGED: ${SETTINGS} does not parse and is left alone`);
  await writeSettings(device, { ...read.settings, record: { ...recordOf(read.settings), next: resolve(chosen) } });
}

const exists = (p: string) => stat(p).then(() => true, () => false);
const isRecord = (p: string) => exists(join(p, RECORD_MARKER));
async function isEmptyOrMissing(p: string): Promise<boolean> {
  try {
    return (await readdir(p)).length === 0;
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return true;
    throw e;
  }
}
const inside = (outer: string, p: string) => {
  const rel = relative(outer, p);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
};

/** Every file under `dir` with its size, sorted, apart from the reserved `.tmp`: to check a copy against its original. */
async function signature(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (dir === base && e.name === ".tmp") continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(`${relative(base, full)}/`, ...(await signature(full, base)));
    else out.push(`${relative(base, full)}:${(await stat(full)).size}`);
  }
  return out.sort();
}

/** Copies `from` to `to` (empty or missing) through a hidden sibling, checked against the original, so `to` is whole or untouched. */
async function copyInto(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  const sibling = join(dirname(to), `.${basename(to)}.copy-${randomBytes(4).toString("hex")}`);
  try {
    await cp(from, sibling, { recursive: true, filter: (src) => basename(src) !== ".tmp" });
    if (JSON.stringify(await signature(from)) !== JSON.stringify(await signature(sibling))) throw new Error("the copy does not match the original");
    if (await exists(to)) await rmdir(to); // empty, so this cannot lose anything
    await rename(sibling, to);
  } catch (e) {
    await rm(sibling, { recursive: true, force: true });
    throw e;
  }
}

/** Makes `chosen` the record: the folder it is, or a copy of `current` in it. Returns the folder to use. */
async function moveRecord(current: string, chosen: string): Promise<string> {
  const picked = resolve(chosen);
  let target = picked;
  if (!(await isRecord(picked)) && !(await isEmptyOrMissing(picked))) target = join(picked, "Jukpo");
  if (await isRecord(target)) return target;
  if (!(await isEmptyOrMissing(target))) throw new Error("the folder already has a Jukpo folder that is not a record");
  const from = resolve(current);
  // Nothing to copy (an unplugged drive, or no record made yet) must not become a new, empty record somewhere else.
  if (!(await isRecord(from))) throw new Error("there is no record to move yet");
  if (inside(from, target) || inside(target, from)) throw new Error("the new record folder and the current one must not contain each other");
  await copyInto(from, target);
  return target;
}

/** A crashed move leaves `.<name>.copy-xxxxxxxx` beside the folder it was making; nothing else matches. */
async function removeStaleCopies(record: string): Promise<void> {
  const prefix = `.${basename(record)}.copy-`;
  try {
    for (const e of await readdir(dirname(record))) {
      if (e.startsWith(prefix) && /^[0-9a-f]{8}$/.test(e.slice(prefix.length))) await rm(join(dirname(record), e), { recursive: true, force: true });
    }
  } catch {
    // the parent does not exist yet: nothing to clean
  }
}

/** Forgets a folder chosen for the next start. */
export async function cancelRecordFolderRequest(device: string): Promise<void> {
  const read = await readSettings(device);
  if (read.state === "damaged") throw new Error(`EDAMAGED: ${SETTINGS} does not parse and is left alone`);
  if (recordOf(read.settings)["next"] === undefined) return;
  await writeSettings(device, { ...read.settings, record: withoutNext(recordOf(read.settings)) });
}

/** The folder chosen to be used from the next start, as saved, or null. */
export async function pendingRecordFolder(device: string): Promise<string | null> {
  const read = await readSettings(device);
  return read.state === "ok" ? absolutePath(recordOf(read.settings)["next"]) : null;
}

/**
 * What the next start will do with a chosen folder, by the rules `moveRecord`
 * follows: a folder holding a record is used as it is; an empty or missing one
 * receives a copy; any other gets a `Jukpo/` folder inside it (and that is the
 * folder named, since that is where the record will be).
 */
export async function describeRecordFolder(chosen: string): Promise<{ where: string; how: "uses-existing" | "copies" | "copies-into-jukpo" }> {
  const picked = resolve(chosen);
  if (await isRecord(picked)) return { where: picked, how: "uses-existing" };
  if (await isEmptyOrMissing(picked)) return { where: picked, how: "copies" };
  const inner = join(picked, "Jukpo");
  return { where: inner, how: (await isRecord(inner)) ? "uses-existing" : "copies-into-jukpo" };
}
