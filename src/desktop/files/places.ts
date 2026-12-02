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
 * The record is never the device folder nor a folder holding it, judged by real places (links followed): the
 * record's adapter would otherwise reach the device folder's hidden files, which its own adapter keeps from the
 * renderer. The record inside the device folder is fine. Such a folder is refused when chosen and at start.
 *
 * Never silently a fresh record. If the learner chose a folder and it is now
 * missing (an unplugged drive) or no longer holds a record, or `settings.json`
 * does not parse or cannot be read, `preparePlaces` reports a `problem` (not
 * a rejection, so the window still opens to say it) and the app refuses to
 * open the record (every record call fails with the problem's code), rather
 * than starting an empty one somewhere else. Only the default place, which
 * the learner never chose, may be created fresh.
 *
 * Moving the record happens at the NEXT START, before the core opens anything,
 * so no writer is running while files are copied. `requestRecordFolder` only
 * saves the request (`record.next`). At start, `preparePlaces` carries it out
 * by `planRecordMove`, the same read-only plan the preview shows:
 * a folder holding a record is used as it is (how a second device joins a
 * synced record); an empty or missing one receives a copy of the current
 * record, made in a hidden sibling, checked file by file against the original,
 * then renamed into place; any other folder gets a `Jukpo/` folder inside it,
 * treated the same way, refused if that `Jukpo/` holds other files. The old record is kept, nothing is merged or
 * deleted. If the move fails (or there is no record yet to move) the current record
 * stays in use and `notice` says why, by a code and fixed words, never a place
 * on this computer (the raw error goes to the main process's log); a request
 * that cannot be forgotten (settings.json cannot be written) stays saved for the next start.
 * The hidden sibling a copy is made in is saved in `settings.json` (`record.staging`: its place and a random id)
 * before it is made, and holds a file naming that id, so one left by a crashed move is removed at the next start
 * only once it proves to be that copy: the setting alone is never proof, as it may be stale or mistaken. One that
 * does not prove it is left alone, and forgotten. (An older version saved the place alone: that is removed only when
 * it is named as a copy and sits where the saved move would have made one.) One that cannot be removed stays saved
 * and is tried again at each start, which opens as usual meanwhile; no move is made until it is gone.
 * `settings.json` is changed only under its `record` key, through the file's
 * one writer (settings.ts), which keeps every other key.
 */
import { cp, lstat, mkdir, readdir, readFile, realpath, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { clearTemp, createRecordFiles, isReserved } from "./files";
import { changeSettings, readSettings, type Settings } from "./settings";
import { parseMarker, RECORD_MARKER } from "../../core/record/record-marker";
import { isObject } from "../../core/record/schema";

const SETTINGS = "settings.json";

export interface Problem {
  readonly code: "SETTINGS_DAMAGED" | "SETTINGS_UNREADABLE" | "RECORD_MISSING" | "NOT_A_RECORD" | "RECORD_HOLDS_DEVICE";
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

/**
 * An error whose message is a code and words safe to show the renderer: no absolute path. Any other error is told by
 * its code alone.
 */
class Safe extends Error {}

/** A filesystem error's code ("EACCES"), or EIO when it has none. */
const codeOf = (e: unknown): string => {
  const code = typeof e === "object" && e !== null && "code" in e ? e.code : undefined;
  return typeof code === "string" && /^E[A-Z]+$/.test(code) ? code : "EIO";
};

const DAMAGED: Problem = {
  code: "SETTINGS_DAMAGED",
  message:
    "settings.json does not parse, or says something unusable about where the " +
    "record is, so Jukpo does not know where it is; it was left alone. Repair " +
    "or remove that file in Jukpo's settings folder, then start again",
};

/**
 * `record`, if there is one, is an object whose `path` and `next`, if there are any, are absolute paths, and whose
 * `staging`, if there is one, is a `Staging`: anything else is not a quiet fall back to the default place.
 */
function wellFormed(settings: Settings): boolean {
  const record = settings["record"];
  if (record === undefined) return true;
  if (!isObject(record)) return false;
  return (
    (["path", "next"] as const).every((key) => record[key] === undefined || absolutePath(record[key]) !== null) &&
    (record["staging"] === undefined || stagingOf(record["staging"]) !== null)
  );
}

const recordOf = (s: Settings): Settings => (isObject(s["record"]) ? s["record"] : {});
/** `r` without `key`; `r` itself when it has none, so a change that removes nothing writes nothing. */
const without =
  (key: string) =>
  (r: Settings): Settings =>
    r[key] === undefined ? r : Object.fromEntries(Object.entries(r).filter(([k]) => k !== key));
const absolutePath = (x: unknown): string | null => (typeof x === "string" && isAbsolute(x) ? x : null);

/** The file in a copy's hidden sibling that names its id: proof that Jukpo made that folder. */
const OWNER = ".jukpo-copy-owner";
const COPY_ID = /^[0-9a-f]{16}$/;
/** The hidden sibling a copy is made in, as saved: its place and id, or (saved by an older version) its place alone. */
type Staging = { readonly path: string; readonly id: string | null };
function stagingOf(x: unknown): Staging | null {
  const bare = absolutePath(x);
  if (bare) return { path: bare, id: null };
  if (!isObject(x)) return null;
  const path = absolutePath(x["path"]);
  const id = x["id"];
  return path && typeof id === "string" && COPY_ID.test(id) ? { path, id } : null;
}

/**
 * Changes the `record` key of settings.json and nothing else; a change that returns the record it was given writes
 * nothing.
 */
async function changeRecord(device: string, change: (record: Settings) => Settings): Promise<void> {
  const changed = await changeSettings(device, (settings) => {
    const before = recordOf(settings);
    const after = change(before);
    return after === before ? settings : { ...settings, record: after };
  });
  if (!changed) throw new Safe(`EDAMAGED: ${SETTINGS} does not parse and is left alone`);
}

function defaultRecord({ env, platform, home, userData }: Environment): string {
  if (platform !== "linux") return join(userData, "record");
  const xdg = env["XDG_DATA_HOME"];
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, ".local", "share"), "Jukpo", "record");
}

/**
 * The folders for this start, with the start's recovery done: a pending move carried out (or left, and said why), and
 * what a crash left in each folder's `.tmp` removed. Never rejects: what recovery cannot do is a `problem` or a
 * `notice`, so the window always opens to say it. Leftovers that cannot be removed stay (each write uses a fresh name
 * there).
 */
export async function preparePlaces(where: Environment): Promise<Places> {
  const places = await locate(where);
  const notices = [places.notice];
  // A record that must not be opened is not touched.
  const cleared = places.problem ? [places.device] : [places.record, places.device];
  for (const root of cleared) {
    await clearTemp(root).catch((e: unknown) => {
      console.warn("Files a crash left could not be removed:", e);
      notices.push(
        `${codeOf(e)}: files an earlier crash left in ` +
          `${root === places.device ? "Jukpo's settings folder" : "the record"} could ` +
          `not be removed; they are left as they are, and the next start tries again`,
      );
    });
  }
  return { ...places, notice: notices.filter((n) => n !== null).join(". ") || null };
}

async function locate(where: Environment): Promise<Places> {
  const fromEnv = where.env["JUKPO_HOME"];
  if (fromEnv) return { device: fromEnv, record: join(fromEnv, "record"), problem: null, notice: null };

  const device = where.userData;
  const fallback = defaultRecord(where);
  let settings: Settings | "damaged";
  try {
    settings = await readSettings(device);
  } catch (e) {
    console.warn("settings.json could not be read:", e);
    return {
      device,
      record: fallback,
      notice: null,
      problem: {
        code: "SETTINGS_UNREADABLE",
        message:
          `${codeOf(e)}: settings.json cannot be read, so Jukpo does not know where ` +
          `the record is; nothing was opened or changed. Let Jukpo read that file in ` +
          `its settings folder, or remove it, then start again`,
      },
    };
  }
  if (settings === "damaged" || !wellFormed(settings))
    return { device, record: fallback, notice: null, problem: DAMAGED };
  let saved = absolutePath(recordOf(settings)["path"]);
  let current = saved ?? fallback;
  let notice: string | null = null;

  // A crashed move's copy that cannot be removed must not stop the start: it stays saved, for the next start to try
  // again, and no move is made meanwhile (a new copy would replace the one place it is saved).
  const next = absolutePath(recordOf(settings)["next"]);
  const staging = stagingOf(recordOf(settings)["staging"]);
  const stuck =
    staging &&
    (await removeStaging(device, staging, next).then(
      () => null,
      (e: unknown) => e,
    ));
  if (stuck) console.warn("A crashed move's copy could not be removed:", stuck);
  if (next && stuck) {
    notice =
      `The record was not moved yet, and is still where it was: ${codeOf(stuck)}: ` +
      `the copy an earlier move left could not be removed. The next start tries ` +
      `again`;
  } else if (next) {
    try {
      const target = await moveRecord(device, current, next);
      await changeRecord(device, (record) => ({ ...without("next")(record), path: target }));
      saved = target;
      current = target;
    } catch (e) {
      // The raw error names places on this computer: it stays in the main process's log.
      console.warn("The record was not moved:", e);
      // Forgetting the request is a write that can fail too: the request then stays, for the next start to carry out.
      const kept = await changeRecord(device, without("next")).then(
        () => false,
        () => true,
      );
      notice =
        `The record was not moved, and is still where it was: ` +
        `${e instanceof Safe ? e.message : `${codeOf(e)}: a file could not be copied`}` +
        `${kept ? ". The next start tries again" : ""}`;
    }
  }

  // A place that cannot be judged (an unreadable parent) is left to the checks below and to the record's own refusal.
  if (await holdsDevice(device, current).catch(() => false))
    return {
      device,
      record: current,
      notice,
      problem: {
        code: "RECORD_HOLDS_DEVICE",
        message:
          "the folder chosen for the record is, or holds, Jukpo's settings folder, so " +
          "it was not opened. Nothing was changed; choose the record's folder again " +
          "in settings.json, or remove that file, then start again",
      },
    };
  if (saved) {
    if (!(await exists(saved)))
      return {
        device,
        record: saved,
        notice,
        problem: {
          code: "RECORD_MISSING",
          message:
            "the folder chosen for the record is missing (is its drive connected?). " +
            "Nothing was made in its place; connect it and start again",
        },
      };
    // A marker that is there but does not parse is the record's to refuse ("damaged"), in its own words.
    if (!(await exists(join(saved, RECORD_MARKER))))
      return {
        device,
        record: saved,
        notice,
        problem: {
          code: "NOT_A_RECORD",
          message:
            `the folder chosen for the record holds no ${RECORD_MARKER} (is it the ` +
            `right folder, and has it finished syncing?). Nothing was changed; fix that ` +
            `and start again`,
        },
      };
  }
  return { device, record: current, problem: null, notice };
}

/** Saves the learner's choice of folder; it takes effect, and is carried out, at the next start. */
export async function requestRecordFolder(device: string, chosen: string): Promise<void> {
  if (!isAbsolute(chosen)) throw new Safe("EINVAL: the record folder must be an absolute path");
  await changeRecord(device, (record) => ({ ...record, next: resolve(chosen) }));
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );
/**
 * What `dir`'s marker says, read through the record's own port so it is judged as the record will judge it: a record
 * the core opens (`parseMarker`), a marker that does not parse, or none; any other failure to read it (a marker that
 * is a link: ESCAPE) throws.
 */
async function markerOf(dir: string): Promise<"record" | "damaged" | "none"> {
  const text = await createRecordFiles(dir).readText(RECORD_MARKER);
  if (text === null) return "none";
  return parseMarker(text) ? "record" : "damaged";
}
async function isEmptyOrMissing(p: string): Promise<boolean> {
  try {
    return (await readdir(p)).length === 0;
  } catch (e) {
    if (codeOf(e) === "ENOENT") return true;
    throw e;
  }
}
const inside = (outer: string, p: string) => {
  const rel = relative(outer, p);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
};
/**
 * `p`'s real place, links followed; for a place not there yet, its nearest existing folder's real place with the rest
 * added.
 */
async function canonical(p: string): Promise<string> {
  try {
    return await realpath(p);
  } catch (e) {
    const parent = dirname(p);
    if (codeOf(e) !== "ENOENT" || parent === p) throw e;
    return join(await canonical(parent), basename(p));
  }
}
/**
 * Whether `record` is `device` or holds it, by real places: then the record's adapter would reach the device folder's
 * hidden files.
 */
const holdsDevice = async (device: string, record: string) => inside(await canonical(record), await canonical(device));

/**
 * Every file under `dir` with a hash of its content, sorted, apart from the reserved ones (`isReserved`): to check a
 * copy against its original.
 */
async function signature(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (isReserved(relative(base, full))) continue;
    if (e.isDirectory()) out.push(`${relative(base, full)}/`, ...(await signature(full, base)));
    else
      out.push(
        `${relative(base, full)}:${createHash("sha256")
          .update(await readFile(full))
          .digest("hex")}`,
      );
  }
  return out.sort();
}

/**
 * Copies `from` to `to` (empty or missing) through a hidden sibling, checked against the original, so `to` is whole or
 * untouched. The sibling is saved as `record.staging` before it is made, made new (never a folder already there), and
 * given its `OWNER` file before anything is copied in; it is removed, with the key, however the copy ends. A crash in
 * between leaves it for the next start to remove once it proves to be this copy.
 */
async function copyInto(device: string, from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  const id = randomBytes(8).toString("hex");
  const staging: Staging = { path: join(dirname(to), `.${basename(to)}.copy-${id}`), id };
  await changeRecord(device, (record) => ({ ...record, staging }));
  try {
    await mkdir(staging.path);
    await writeFile(join(staging.path, OWNER), id, { flag: "wx" });
    await cp(from, staging.path, { recursive: true, filter: (src) => !isReserved(relative(from, src)) });
    const copied = (await signature(staging.path)).filter((entry) => !entry.startsWith(`${OWNER}:`));
    if (JSON.stringify(await signature(from)) !== JSON.stringify(copied))
      throw new Safe("EMISMATCH: the copy does not match the original");
    if (await exists(to)) await rmdir(to); // empty, so this cannot lose anything
    await rename(staging.path, to);
    await rm(join(to, OWNER), { force: true });
  } finally {
    await removeStaging(device, staging, null);
  }
}

/**
 * Removes the hidden sibling a copy was made in (already gone once renamed into place) if it proves to be one Jukpo
 * made, then forgets it. A folder that does not prove it is left as it is: a stale or mistaken setting never removes
 * anything. With an id, the proof is its name and the `OWNER` file in it naming that id; saved by an older version
 * (no id), its name and a place beside where the move to `next` would have made the record (`next` or `next/Jukpo`).
 */
async function removeStaging(device: string, staging: Staging, next: string | null): Promise<void> {
  if (await ownStaging(staging, next)) await rm(staging.path, { recursive: true, force: true });
  else
    console.warn("A folder saved as a crashed move's copy is not one Jukpo made, so it is left alone:", staging.path);
  await changeRecord(device, without("staging"));
}

async function ownStaging({ path, id }: Staging, next: string | null): Promise<boolean> {
  const name = basename(path);
  if (id === null) {
    const besideTarget = next !== null && [resolve(next), dirname(resolve(next))].includes(dirname(path));
    if (!besideTarget || !/^\..+\.copy-[0-9a-f]{8}$/.test(name)) return false;
  } else if (!name.startsWith(".") || !name.endsWith(`.copy-${id}`)) return false;
  const folder = await lstat(path).catch((e: unknown) => (codeOf(e) === "ENOENT" ? null : Promise.reject(e)));
  if (folder === null) return true; // nothing there to remove
  if (!folder.isDirectory()) return false;
  if (id === null) return true;
  const owner = join(path, OWNER);
  const proof = await lstat(owner).catch(() => null);
  return proof !== null && proof.isFile() && (await readFile(owner, "utf8")) === id;
}

/** Why a chosen folder cannot become the record; `message` is safe to show (no absolute path). */
export interface MoveRefusal {
  /**
   * EOCCUPIED, EDAMAGED, ENOTHING, ENESTED or EDEVICE; or the filesystem's code (EACCES, …) when a folder cannot be
   * read.
   */
  readonly code: string;
  readonly message: string;
}

/**
 * What the next start will do with a chosen folder: use the record it holds, copy the current record into it, or
 * refuse.
 */
export type MovePlan =
  | { readonly kind: "use"; readonly where: string }
  | { readonly kind: "copy"; readonly where: string; readonly intoJukpo: boolean }
  | ({ readonly kind: "refuse"; readonly where: string } & MoveRefusal);

/**
 * The one decision of what choosing `chosen` means, read-only, for the preview
 * and for the start that carries it out: a folder holding a record is used as
 * it is; an empty or missing one receives a copy of `current`; any other gets a
 * `Jukpo/` folder inside it, treated the same way (and that is the folder
 * named). A record is a marker the core opens (`parseMarker`): a folder whose
 * marker does not parse is refused, never used, so the switch saved at start
 * is never to a record that will not open. A copy is refused when `Jukpo/`
 * holds other files, when there is no sound record to copy, when the two
 * folders contain each other, when the folder is or holds `device` (EDEVICE), or when a folder cannot be read (by the
 * filesystem's code, or ESCAPE for a marker that is a link, which the record's
 * port would refuse; nothing thrown names a place).
 */
export async function planRecordMove(device: string, current: string, chosen: string): Promise<MovePlan> {
  try {
    return await plan(device, current, chosen);
  } catch (e) {
    console.warn("A record folder could not be read:", e);
    return { kind: "refuse", where: resolve(chosen), code: codeOf(e), message: "a folder could not be read" };
  }
}

async function plan(device: string, current: string, chosen: string): Promise<MovePlan> {
  const picked = resolve(chosen);
  const pickedMarker = await markerOf(picked);
  const intoJukpo = pickedMarker === "none" && !(await isEmptyOrMissing(picked));
  const where = intoJukpo ? join(picked, "Jukpo") : picked;
  const refuse = (code: string, message: string): MovePlan => ({ kind: "refuse", where, code, message });
  if (await holdsDevice(device, where)) return refuse("EDEVICE", "the folder is, or holds, Jukpo's settings folder");
  const marker = intoJukpo ? await markerOf(where) : pickedMarker;
  if (marker === "record") return { kind: "use", where };
  if (marker === "damaged")
    return refuse(
      "EDAMAGED",
      `the folder's ${RECORD_MARKER} does not parse (has it finished syncing?), so it cannot be used`,
    );
  if (!(await isEmptyOrMissing(where)))
    return refuse("EOCCUPIED", "the folder already has a Jukpo folder that is not a record");
  const from = resolve(current);
  const fromMarker = await markerOf(from);
  // Nothing to copy (an unplugged drive, or no record made yet) must not become a new, empty record somewhere else.
  if (fromMarker === "none") return refuse("ENOTHING", "there is no record to move yet");
  if (fromMarker === "damaged")
    return refuse("EDAMAGED", `the current record's ${RECORD_MARKER} does not parse, so it cannot be copied`);
  if (inside(from, where) || inside(where, from))
    return refuse("ENESTED", "the new record folder and the current one must not contain each other");
  return { kind: "copy", where, intoJukpo };
}

/** Makes `chosen` the record by `planRecordMove`, planned again now, just before writing. Returns the folder to use. */
async function moveRecord(device: string, current: string, chosen: string): Promise<string> {
  const planned = await planRecordMove(device, current, chosen);
  if (planned.kind === "refuse") throw new Safe(`${planned.code}: ${planned.message}`);
  if (planned.kind === "copy") await copyInto(device, resolve(current), planned.where);
  return planned.where;
}

/** Forgets a folder chosen for the next start. */
export async function cancelRecordFolderRequest(device: string): Promise<void> {
  await changeRecord(device, without("next"));
}

/**
 * The folder chosen to be used from the next start, as saved, or null; null too when settings.json cannot be read or
 * does not parse (the start's problem says so).
 */
export async function pendingRecordFolder(device: string): Promise<string | null> {
  const settings = await readSettings(device).catch(() => "damaged" as const);
  return settings === "damaged" ? null : absolutePath(recordOf(settings)["next"]);
}
