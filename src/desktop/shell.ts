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
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import type { AppInfo, ExportFile, Platform, ProviderId, ShellPort, StorageInfo } from "../core/port";
import { isExportName, MAX_EXPORT_BYTES, MAX_EXPORT_FILES } from "./bridge";
import { GUIDES, installCommand } from "../core/providers";
import { cancelRecordFolderRequest, describeRecordFolder, pendingRecordFolder, requestRecordFolder, type Problem } from "./places";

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
  /** The system's folder picker, with a title saying what the folder is for: the folder chosen, or null if cancelled. */
  pickFolder(title: string): Promise<string | null>;
}

const SYSTEMS: Record<string, Platform> = { darwin: "macos", win32: "windows" };

/** A folder as a person reads it: the home folder is "~". */
export function display(path: string, home: string): string {
  return path === home ? "~" : path.startsWith(home + sep) ? join("~", path.slice(home.length + 1)) : path;
}

export function createShell(host: ShellHost): ShellPort {
  const home = host.home ?? homedir();
  const platform: Platform = SYSTEMS[host.platform] ?? "linux";

  async function storage(): Promise<StorageInfo> {
    const pending = await pendingRecordFolder(host.device);
    const next = pending ? await describeRecordFolder(pending) : null;
    return { inUse: display(host.record, home), next: next ? { where: display(next.where, home), how: next.how } : null, problem: host.problem?.message ?? null, notice: host.notice ?? null, fixedBy: host.fixedBy ?? null };
  }

  return {
    async about(): Promise<AppInfo> {
      return { version: host.version, platform };
    },
    async copyInstallCommand(provider: Exclude<ProviderId, "openai">) {
      const install = GUIDES[provider]?.cli?.install;
      if (!install) throw new Error("EINVAL: that provider has no install command");
      host.clipboardWrite(installCommand(install, platform));
    },
    async openGuide(provider: Exclude<ProviderId, "openai">) {
      const url = GUIDES[provider]?.cli?.guide;
      if (!url || !url.startsWith("https://")) throw new Error("EINVAL: that provider has no install guide");
      await host.openExternal(url);
    },
    storage,
    async chooseRecordFolder() {
      if (host.fixedBy) throw new Error(`EFIXED: the record's folder is set by ${host.fixedBy}, so it cannot be changed here`);
      const chosen = await host.pickFolder("Choose a folder for the record");
      if (chosen === null) return null;
      // A record that cannot be opened has nothing to copy: only a folder that already holds a record can take its place.
      if (host.problem && (await describeRecordFolder(chosen)).how !== "uses-existing") throw new Error("ENORECORD: that folder holds no record (jukpo-record.json). Choose a folder that does, once it has finished syncing");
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
      if (!isExportName(folder, 120) || files.length > MAX_EXPORT_FILES) throw new Error("EINVAL: not a folder name or too many files");
      const seen = new Set<string>();
      let bytes = 0;
      for (const f of files) {
        if (!isExportName(f.name, 200) || !f.name.endsWith(".md") || seen.has(f.name.toLowerCase())) throw new Error("EINVAL: not a Markdown file name, or repeated");
        seen.add(f.name.toLowerCase());
        bytes += f.text.length;
      }
      if (bytes > MAX_EXPORT_BYTES) throw new Error("EINVAL: too much text");
      const chosen = await host.pickFolder("Choose where to put the exported notes");
      if (chosen === null) return null;
      // A new folder, never an existing one: nothing already there is touched.
      let dir = join(chosen, folder);
      for (let n = 2; ; n++) {
        try {
          await mkdir(dir);
          break;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "EEXIST" || n > 999) throw e;
          dir = join(chosen, `${folder} ${n}`);
        }
      }
      for (const f of files) await writeFile(join(dir, f.name), f.text, { flag: "wx" });
      return display(dir, home);
    },
  };
}
