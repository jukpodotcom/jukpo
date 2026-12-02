/**
 * The shell port in the main process: the clipboard, the system browser and
 * file manager, the folder picker, and where the record is kept.
 *
 * Every operation is fixed. A link is chosen by provider id and looked up in
 * the core's table of guides (https only), never taken from the renderer; the
 * folder picker is opened here and its answer stays here: the renderer is told
 * what the choice will do, in words it can show, and nothing it could pass
 * back. Electron's own functions come in as `Platform` so the rules are tested
 * with real folders and no window.
 *
 * What a caller may rely on: a cancelled picker changes nothing; the record is
 * only ever moved at the next start (places.ts); the answer's folders are for
 * display (with the home folder written "~").
 */
import { mkdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import type { AppInfo, ExportFile, PlanId, Platform, ShellPort, StorageInfo } from "../core/port";
import type { MovePlan } from "./files/places";
import { exportProblem } from "../core/notes/export-names";
import { GUIDES, installCommand } from "../core/models/providers";
import {
  cancelRecordFolderRequest,
  pendingRecordFolder,
  planRecordMove,
  requestRecordFolder,
  type Problem,
} from "./files/places";

export interface ShellHost {
  version: string;
  platform: NodeJS.Platform;
  /** The device folder and the record folder in use, and why the record cannot be opened (if it cannot). */
  device: string;
  record: string;
  problem: Problem | null;
  /** A move that failed at the start, and was left undone. */
  notice?: string | null;
  /** Set when the record's place is fixed from outside, and cannot be chosen. */
  fixedBy?: "JUKPO_HOME" | null;
  home?: string;
  clipboardWrite(text: string): void;
  openExternal(url: string): Promise<void>;
  openPath(path: string): Promise<void>;
  /**
   * The system's folder picker, with a title saying what the folder is for: the folder chosen, or null if cancelled.
   */
  pickFolder(title: string): Promise<string | null>;
}

const SYSTEMS: Record<string, Platform> = { darwin: "macos", win32: "windows" };

/** A move's plan in the port's words. */
function howOf(plan: MovePlan): NonNullable<StorageInfo["next"]>["how"] {
  if (plan.kind === "use") return "uses-existing";
  if (plan.kind === "copy") return plan.intoJukpo ? "copies-into-jukpo" : "copies";
  return "refused";
}

/** A folder as a person reads it: the home folder is "~". */
export function display(path: string, home: string): string {
  return path === home ? "~" : path.startsWith(home + sep) ? join("~", path.slice(home.length + 1)) : path;
}

export function createShell(host: ShellHost): ShellPort {
  const home = host.home ?? homedir();
  const platform: Platform = SYSTEMS[host.platform] ?? "linux";

  async function storage(): Promise<StorageInfo> {
    const pending = await pendingRecordFolder(host.device);
    const next = pending ? await planRecordMove(host.device, host.record, pending) : null;
    return {
      inUse: display(host.record, home),
      next: next ? { where: display(next.where, home), how: howOf(next) } : null,
      problem: host.problem?.message ?? null,
      notice: host.notice ?? null,
      fixedBy: host.fixedBy ?? null,
    };
  }

  return {
    async about(): Promise<AppInfo> {
      return { version: host.version, platform };
    },
    async copyInstallCommand(provider: PlanId) {
      const install = GUIDES[provider]?.cli?.install;
      if (!install) throw new Error("EINVAL: that provider has no install command");
      host.clipboardWrite(installCommand(install, platform));
    },
    async openGuide(provider: PlanId) {
      const url = GUIDES[provider]?.cli?.guide;
      if (!url || !url.startsWith("https://")) throw new Error("EINVAL: that provider has no install guide");
      await host.openExternal(url);
    },
    storage,
    async chooseRecordFolder() {
      if (host.fixedBy)
        throw new Error(`EFIXED: the record's folder is set by ${host.fixedBy}, so it cannot be changed here`);
      const chosen = await host.pickFolder("Choose a folder for the record");
      if (chosen === null) return null;
      // A record that cannot be opened has nothing to copy: only a folder that already holds a record can take its
      // place.
      const plan = await planRecordMove(host.device, host.record, chosen);
      if (host.problem && plan.kind !== "use")
        throw new Error(
          "ENORECORD: that folder holds no record (jukpo-record.json). Choose a " +
            "folder that does, once it has finished syncing",
        );
      if (plan.kind === "refuse") throw new Error(`${plan.code}: ${plan.message}`);
      await requestRecordFolder(host.device, chosen);
      return storage();
    },
    async cancelRecordFolder() {
      await cancelRecordFolderRequest(host.device);
      return storage();
    },
    async openRecordFolder() {
      await host.openPath(host.record);
    },
    async exportNotes(folder: string, files: readonly ExportFile[]) {
      // Checked again here: this is the last place before the disk, whatever called it.
      const problem = exportProblem(folder, files);
      if (problem !== null) throw new Error(`EINVAL: ${problem}`);
      const chosen = await host.pickFolder("Choose where to put the exported notes");
      if (chosen === null) return null;
      // The folder is made by an exclusive mkdir, which fails on a name that is taken (the next is numbered), and every
      // file by an exclusive write: no look first that could be stale, so what was already there is never touched or
      // replaced. A failure half-way removes what this export wrote, file by file, and then the folders it made if they
      // are empty: another writer (a sync client) may have put a file there meanwhile, and that is never removed.
      let made: string | null = null;
      const written: string[] = [];
      const folders: string[] = [];
      let at = folder;
      try {
        for (let n = 1; made === null; n++) {
          const name = join(chosen, n === 1 ? folder : `${folder} ${n}`);
          made = await mkdir(name).then(
            () => (folders.push(name), name),
            (e: NodeJS.ErrnoException) => {
              if (e.code === "EEXIST") return null;
              throw e;
            },
          );
        }
        const inner = new Set<string>();
        for (const f of files) {
          at = `${folder}/${f.name}`;
          const parts = f.name.split("/");
          // One folder of the export at most (checked above), made once.
          const [top] = parts;
          if (parts.length === 2 && top !== undefined && !inner.has(top)) {
            await mkdir(join(made, top));
            folders.push(join(made, top));
            inner.add(top);
          }
          const file = join(made, ...parts);
          // Only EEXIST means the file is another's; any other failure is of a write this export began, and is its own.
          await writeFile(file, f.text, { flag: "wx" }).catch((e: NodeJS.ErrnoException) => {
            if (e.code !== "EEXIST") written.push(file);
            throw e;
          });
          written.push(file);
        }
        return display(made, home);
      } catch (e) {
        for (const file of written) await unlink(file).catch(() => undefined);
        for (const dir of folders.reverse()) await rmdir(dir).catch(() => undefined);
        // Only a code and a name relative to the export reach the screen, never a place on this computer.
        const code = typeof e === "object" && e !== null && "code" in e ? e.code : undefined;
        // The cause names a place on this computer, which must not cross.
        // eslint-disable-next-line preserve-caught-error
        throw new Error(`${typeof code === "string" && /^E[A-Z]+$/.test(code) ? code : "EIO"}: ${at}`);
      }
    },
  };
}
