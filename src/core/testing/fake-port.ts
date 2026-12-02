/**
 * An in-memory port for tests of the core, which the app never uses (with testkit and simulator in this folder).
 *
 * Hides that it keeps the port's promises as a real adapter does (no way to overwrite or remove; a conditional write
 * checks its expectation), so a test cannot pass on a fake that behaves better than a disk. Callers may rely on:
 * `calls` logs every change so a test can prove what was and was not written; `hold` pauses a change at its start so
 * two things meet in a known order; time and randomness are the test's (`time.now`, `seed`).
 */
import { byteLength, hashText } from "../record/sha256";
import { eraseSpaceWith, markerPath, writeGuard } from "../record/erase";
import type {
  AppInfo,
  CompleteRequest,
  Completion,
  DeviceFiles,
  DirEntry,
  Expect,
  ModelChoice,
  ModelsPort,
  ModelStatus,
  Platform,
  Port,
  ProviderPatch,
  ProviderStatus,
  RecordFiles,
  ShellPort,
  StorageInfo,
  WindowPort,
  MenuPort,
  Stat,
  Tier,
  Tiers,
  UpdateStatus,
  UpdatesPort,
  ProviderUsage,
} from "../port";

const byName = (a: DirEntry, b: DirEntry) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

type Change = "appendText" | "writeText" | "remove";
interface Held {
  readonly op: Change;
  readonly match: (path: string) => boolean;
  readonly open: Promise<void>;
  readonly arrived: () => void;
}

class FakeFiles {
  readonly store = new Map<string, { text: string; modified: number }>();
  protected readonly held: Held[] = [];
  constructor(private readonly now: () => number = () => 0) {}

  /** Holds every `op` on a path `match` accepts until `release`; `reached` resolves when the first is held. */
  hold(op: Change, match: (path: string) => boolean = () => true): { reached: Promise<void>; release(): void } {
    let open!: () => void;
    let arrived!: () => void;
    const held: Held = { op, match, open: new Promise<void>((r) => (open = r)), arrived: () => arrived() };
    const reached = new Promise<void>((r) => (arrived = r));
    this.held.push(held);
    return {
      reached,
      release: () => {
        const i = this.held.indexOf(held);
        if (i !== -1) this.held.splice(i, 1);
        open();
      },
    };
  }
  protected async gate(op: Change, path: string): Promise<void> {
    for (const h of [...this.held]) {
      if (h.op !== op || !h.match(path)) continue;
      h.arrived();
      await h.open;
    }
  }

  /** The clock's at the write, as a real file's is, so two changes with the clock not moved share a time. */
  protected touch(): number {
    return this.now();
  }
  private prefix(p: string) {
    return p === "" ? "" : `${p.replace(/\/$/, "")}/`;
  }
  async readText(path: string) {
    return this.store.get(path)?.text ?? null;
  }
  async appendText(path: string, text: string) {
    if (this.held.length > 0) await this.gate("appendText", path);
    const old = this.store.get(path)?.text ?? "";
    const lead = old === "" || old.endsWith("\n") ? "" : "\n";
    this.store.set(path, { text: old + lead + text, modified: this.touch() });
  }
  async stat(path: string): Promise<Stat | null> {
    const file = this.store.get(path);
    if (file) return { kind: "file", size: byteLength(file.text), modified: file.modified };
    const pre = this.prefix(path);
    const inside = [...this.store.entries()].filter(([k]) => k.startsWith(pre));
    if (inside.length === 0) return null;
    return { kind: "dir", size: 0, modified: Math.max(...inside.map(([, f]) => f.modified)) };
  }
  async list(path: string) {
    const pre = this.prefix(path);
    const seen = new Map<string, DirEntry>();
    for (const [key, file] of this.store) {
      if (!key.startsWith(pre)) continue;
      const rest = key.slice(pre.length);
      const slash = rest.indexOf("/");
      const name = slash === -1 ? rest : rest.slice(0, slash);
      const old = seen.get(name);
      const modified = Math.max(old?.modified ?? 0, file.modified);
      seen.set(
        name,
        slash === -1
          ? { name, kind: "file", size: byteLength(file.text), modified }
          : { name, kind: "dir", size: 0, modified },
      );
    }
    return [...seen.values()].sort(byName);
  }
  text(path: string): string | null {
    return this.store.get(path)?.text ?? null;
  }
  paths(): string[] {
    return [...this.store.keys()].sort();
  }
}

export type RecordCall =
  | { op: "append"; path: string }
  | { op: "write"; path: string; expect: Expect; written: boolean }
  | { op: "erase"; space: string };

export class FakeRecordFiles extends FakeFiles implements RecordFiles {
  readonly calls: RecordCall[] = [];
  reads = 0;
  readonly listed: string[] = [];
  override async list(path: string) {
    this.listed.push(path);
    return super.list(path);
  }
  override async readText(path: string) {
    this.reads++;
    return super.readText(path);
  }
  /** The erasure rule's refusals, as the desktop adapter makes them (erase.ts). */
  private async allowWrite(op: string, path: string) {
    const g = writeGuard(path);
    if (g?.kind === "marker") throw new Error(`DENIED: ${op} ${path}`);
    if (g?.kind === "unsafe") throw new Error(`UNSAFE: ${op} ${path}`);
    if (g?.kind === "space" && this.store.has(markerPath(g.space))) throw new Error(`ERASED: ${op} ${path}`);
  }
  override async appendText(path: string, text: string) {
    this.calls.push({ op: "append", path });
    await this.allowWrite("appendText", path);
    return super.appendText(path, text);
  }
  async eraseSpace(space: string): Promise<void> {
    this.calls.push({ op: "erase", space });
    await eraseSpaceWith(
      {
        readText: (path) => super.readText(path),
        list: (path) => super.list(path),
        writeAbsent: async (path, text) => {
          if (this.store.has(path)) return false;
          this.store.set(path, { text, modified: this.touch() });
          return true;
        },
        removeFolder: async (path) => {
          for (const key of [...this.store.keys()]) if (key.startsWith(`${path}/`)) this.store.delete(key);
        },
      },
      space,
    );
  }
  async writeText(path: string, text: string, expect: Expect): Promise<boolean> {
    if (this.held.length > 0) await this.gate("writeText", path);
    await this.allowWrite("writeText", path);
    const have = await this.stat(path);
    const ok =
      expect === "absent"
        ? have === null
        : have !== null &&
          have.kind === "file" &&
          have.size === expect.size &&
          have.modified === expect.modified &&
          hashText(this.store.get(path)?.text ?? "") === expect.hash;
    this.calls.push({ op: "write", path, expect, written: ok });
    if (ok) this.store.set(path, { text, modified: this.touch() });
    return ok;
  }
  /** Puts a file as a sync tool would: whole, replacing what is there, not a call of the core. */
  put(path: string, text: string) {
    this.store.set(path, { text, modified: this.touch() });
  }
  /** Deletes a file as a sync tool would (the core cannot): not a call of the core. */
  drop(path: string) {
    this.store.delete(path);
  }
}

export class FakeDeviceFiles extends FakeFiles implements DeviceFiles {
  async writeText(path: string, text: string) {
    if (this.held.length > 0) await this.gate("writeText", path);
    this.store.set(path, { text, modified: this.touch() });
  }
  async remove(path: string) {
    if (this.held.length > 0) await this.gate("remove", path);
    const pre = path === "" ? "" : `${path.replace(/\/$/, "")}/`;
    for (const key of [...this.store.keys()]) if (key === path || key.startsWith(pre)) this.store.delete(key);
  }
}

/** Replies are the pieces `script` returns for a request (default "ok"), one per turn so `stop()` can come between. */
export class FakeModels implements ModelsPort {
  readonly requests: CompleteRequest[] = [];
  readonly patches: { id: string; patch: ProviderPatch }[] = [];
  tierChoices: { -readonly [T in Tier]: ModelChoice | null } = { fast: null, standard: null, deep: null };
  statuses: ProviderStatus[] = [];
  script: (request: CompleteRequest) => readonly string[] | Error = () => ["ok"];
  /** Statuses each reply reports before its first piece, as a model that thinks first would. */
  thinking: readonly ModelStatus[] = [];
  async providers() {
    return this.statuses;
  }
  async checkProviders() {
    return this.statuses;
  }
  async setProvider(id: string, patch: ProviderPatch) {
    this.patches.push({ id, patch });
  }
  async signIn() {}
  thinkingShown = true;
  async showThinking() {
    return this.thinkingShown;
  }
  async setShowThinking(on: boolean) {
    this.thinkingShown = on;
  }
  async tiers(): Promise<Tiers> {
    return { ...this.tierChoices };
  }
  async setTier(tier: Tier, choice: ModelChoice | null) {
    this.tierChoices[tier] = choice;
  }
  usages: ProviderUsage[] = [];
  readonly refreshed: string[] = [];
  readonly usageAsked: (readonly string[])[] = [];
  async usage(inUse: readonly string[], refresh?: string) {
    this.usageAsked.push(inUse);
    if (refresh !== undefined) this.refreshed.push(refresh);
    return this.usages;
  }
  complete(
    request: CompleteRequest,
    onText: (text: string) => void,
    onStatus?: (status: ModelStatus) => void,
  ): Completion {
    this.requests.push(request);
    let stopped = false;
    const pieces = this.script(request);
    const result = (async () => {
      if (pieces instanceof Error) throw pieces;
      let text = "";
      for (const status of this.thinking) onStatus?.(status);
      for (const piece of pieces) {
        await Promise.resolve();
        if (stopped) throw new Error("STOPPED: Stopped.");
        text += piece;
        onText(piece);
      }
      return text;
    })();
    result.catch(() => undefined);
    return {
      result,
      stop: () => {
        stopped = true;
      },
    };
  }
}

export class FakeShell implements ShellPort {
  readonly copied: string[] = [];
  readonly guides: string[] = [];
  opened = 0;
  platform: Platform = "linux";
  info: StorageInfo = { inUse: "/record", next: null, problem: null, notice: null, fixedBy: null };
  choice: StorageInfo | null = null;
  async about(): Promise<AppInfo> {
    return { version: "0.0.0", platform: this.platform };
  }
  async copyInstallCommand(provider: string) {
    this.copied.push(provider);
  }
  async openGuide(provider: string) {
    this.guides.push(provider);
  }
  async storage() {
    return this.info;
  }
  async chooseRecordFolder() {
    if (this.choice) this.info = this.choice;
    return this.choice;
  }
  async cancelRecordFolder() {
    this.info = { ...this.info, next: null };
    return this.info;
  }
  async openRecordFolder() {
    this.opened++;
  }
  readonly exported: { folder: string; files: readonly { name: string; text: string }[] }[] = [];
  exportTo: string | null = "~/exports";
  async exportNotes(folder: string, files: readonly { name: string; text: string }[]) {
    if (this.exportTo === null) return null;
    this.exported.push({ folder, files });
    return `${this.exportTo}/${folder}`;
  }
}

/** The updates port with nothing behind it: off, unless a test sets `status`. `check` answers `afterCheck` when set. */
export class FakeUpdates implements UpdatesPort {
  status_: UpdateStatus = { state: "off", why: "unpackaged" };
  afterCheck: UpdateStatus | null = null;
  checks = 0;
  restarts = 0;
  async status() {
    return this.status_;
  }
  async check() {
    this.checks++;
    if (this.status_.state !== "off" && this.afterCheck) this.status_ = this.afterCheck;
    return this.status_;
  }
  async restart() {
    this.restarts++;
  }
}

export class FakeWindow implements WindowPort {
  frame_: "system" | "own" = "system";
  maximized = false;
  minimizes = 0;
  closes = 0;
  private handlers = new Set<(maximized: boolean) => void>();
  private closers: (() => Promise<void>)[] = [];
  beforeClose(handler: () => Promise<void>) {
    this.closers.push(handler);
  }
  async closing() {
    await Promise.all(this.closers.map((run) => run()));
  }
  async frame() {
    return this.frame_;
  }
  async minimize() {
    this.minimizes++;
  }
  async toggleMaximize() {
    this.maximized = !this.maximized;
    this.handlers.forEach((h) => h(this.maximized));
  }
  async close() {
    this.closes++;
  }
  async isMaximized() {
    return this.maximized;
  }
  onMaximized(handler: (maximized: boolean) => void) {
    this.handlers.add(handler);
    return () => void this.handlers.delete(handler);
  }
}

/** The right-click menu with nothing behind it: what the page last said of its selection. */
export class FakeMenu implements MenuPort {
  askableNow = false;
  async askable(on: boolean) {
    this.askableNow = on;
  }
  onAboutSelection() {
    return () => undefined;
  }
}

export interface FakeOptions {
  record?: FakeRecordFiles;
  device?: FakeDeviceFiles;
  now?: number;
  seed?: number;
  utcOffset?: number;
  /** The machine this device runs on; give two devices different ones to look like two computers. */
  machine?: string;
  models?: FakeModels;
  shell?: FakeShell;
  updates?: FakeUpdates;
  window?: FakeWindow;
}

export interface FakePort extends Port {
  readonly models: FakeModels;
  readonly shell: FakeShell;
  readonly updates: FakeUpdates;
  readonly window: FakeWindow;
  readonly menu: FakeMenu;
  readonly record: FakeRecordFiles;
  readonly device: FakeDeviceFiles;
  readonly time: { now: number };
}

function seededBytes(seed: number): (count: number) => Uint8Array {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (count) => Uint8Array.from({ length: count }, () => Math.floor(next() * 256));
}

export function fakePort(files: Record<string, string> = {}, opts: FakeOptions = {}): FakePort {
  const time = { now: opts.now ?? 0 };
  const now = () => time.now;
  const record = opts.record ?? new FakeRecordFiles(now);
  const device = opts.device ?? new FakeDeviceFiles(now);
  for (const [path, text] of Object.entries(files)) record.put(path, text);
  const offset = opts.utcOffset ?? 0;
  const bytes = seededBytes(opts.seed ?? 1);
  const machine = opts.machine ?? "machine-1";
  return {
    record,
    device,
    models: opts.models ?? new FakeModels(),
    shell: opts.shell ?? new FakeShell(),
    updates: opts.updates ?? new FakeUpdates(),
    window: opts.window ?? new FakeWindow(),
    menu: new FakeMenu(),
    time,
    clock: { now, utcOffset: () => offset },
    random: { bytes },
    machine: async () => machine,
  };
}
