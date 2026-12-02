/**
 * Test support, not used by the app: several devices sharing one record by a sync tool. Each has its own copy of the
 * record, device folder and clock. Nothing moves between copies until `deliver` says so, and a delivery can be whole
 * files or a prefix (a torn last line included), in any order, late or twice, as a sync tool's can.
 */
import { FakeDeviceFiles, FakeRecordFiles, fakePort, type FakePort } from "./fake-port";
import { parseLine, type Parsed } from "../record/events";
import { isId, type SpaceId } from "../ids";
import { openRecord, type LearningRecord } from "../record/record";

const START = Date.UTC(2026, 10, 22, 9);

export class SimDevice {
  readonly record: FakeRecordFiles;
  readonly device: FakeDeviceFiles;
  readonly port: FakePort;
  skew = 0;
  private opened: Promise<LearningRecord> | null = null;
  private conflicts = 0;

  constructor(
    readonly sim: Simulation,
    readonly index: number,
    machine: string,
  ) {
    this.record = new FakeRecordFiles(() => sim.time);
    this.device = new FakeDeviceFiles(() => sim.time);
    this.port = fakePort(
      {},
      { record: this.record, device: this.device, seed: 1000 + index * 7919 + sim.seed, machine },
    );
    Object.defineProperty(this.port.time, "now", { get: () => sim.time + this.skew });
  }

  open(): Promise<LearningRecord> {
    return (this.opened ??= openRecord(this.port));
  }
  restart(): Promise<LearningRecord> {
    this.opened = null;
    return this.open();
  }

  /** Whole, or the first `prefix` (0 to 1) of a log. */
  receive(from: SimDevice, path: string, prefix = 1) {
    const theirs = from.record.text(path);
    if (theirs === null) return;
    const mine = this.record.text(path);
    if (path.includes("/log/") || path.startsWith("log/")) {
      const text = prefix >= 1 ? theirs : theirs.slice(0, Math.floor(theirs.length * prefix));
      if (mine === null || text.length > mine.length) this.record.put(path, text);
    } else if (mine === null) {
      this.record.put(path, theirs);
    } else if (mine !== theirs && path.includes("/notes/")) {
      this.record.put(path.replace(/\.md$/, `.sync-conflict-${++this.conflicts}-from${from.index}.md`), theirs);
    }
  }
}

export class Simulation {
  time = START;
  readonly devices: SimDevice[];
  constructor(
    count: number,
    readonly seed = 1,
  ) {
    this.devices = Array.from({ length: count }, (_, i) => new SimDevice(this, i, `machine-${i}`));
  }

  advance(ms: number) {
    this.time += ms;
  }

  paths(): string[] {
    return [...new Set(this.devices.flatMap((d) => d.record.paths()))].sort();
  }

  deliver(from: SimDevice, to: SimDevice, path?: string, prefix = 1) {
    if (from === to) return;
    for (const p of path === undefined ? from.record.paths() : [path]) to.receive(from, p, prefix);
  }

  syncAll() {
    for (let round = 0; round < 3; round++)
      for (const a of this.devices) for (const b of this.devices) this.deliver(a, b);
  }

  /** Every event line in every copy, parsed, with repeats left in, grouped by the Space whose log holds it. */
  eventsBySpace(): Map<SpaceId, Parsed[]> {
    const out = new Map<SpaceId, Parsed[]>();
    for (const d of this.devices) {
      for (const path of d.record.paths()) {
        const found = /^spaces\/(s_[0-9a-z]{12})\/log\//.exec(path)?.[1];
        if (!isId("s", found)) continue;
        const space = found;
        const list = out.get(space) ?? [];
        for (const line of (d.record.text(path) ?? "").split("\n")) {
          if (line.trim() === "") continue;
          const parsed = parseLine(line);
          list.push(parsed.kind === "event" ? { ...parsed, log: space } : parsed);
        }
        out.set(space, list);
      }
    }
    return out;
  }
}
