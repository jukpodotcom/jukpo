/**
 * The device/ folder owns what this installation keeps about itself, never
 * synced: its identity (this module), the names of the files allowed in the
 * device folder (device-files), how the window looks (appearance) and what
 * About says about updating (updates). A device file about one subject (a
 * note's reads, a task's model) lives with that subject and is named here.
 *
 * This device's identity: the id its events are written under, and the check
 * that no other device is writing under it. One id must belong to one machine,
 * or two would write one log file and each overwrite the other's lines.
 *
 * Hides: `device.json` (`{ id, created, machine, lastWritten }`, in the device
 * folder, never synced) and how a copy is noticed. What a caller may rely on:
 * - `id` is stable across runs on one machine;
 * - at start, a `machine` that is not this machine's (the folder was restored
 *   or copied to another computer) makes a new id;
 * - while running, an event under this id that this device did not write (an
 *   id it has not issued, ordered after the `lastWritten` it started with), or
 *   a `lastWritten` on disk that is ahead of what this device wrote, means a
 *   clone is writing as it. The next write first makes a new id and writes
 *   under that from then on; events already written under the shared id stay
 *   valid, because the order (`h`, `dev`, `id`) is still total;
 * - `wrote` records that this device has ever written, so that a record that has gone
 *   missing is not mistaken for a first run;
 * - `lastWritten` is saved before the line is appended, so it is never behind
 *   anything this device has written; `floor` is it, and every event this
 *   device writes, in any Space, is ordered after it (log.ts), so what it
 *   wrote itself is never taken for a clone's after a restart;
 * - a `device.json` that does not parse is copied to `damaged/` and never
 *   overwritten in place; a new id is made.
 */
import { isId, newId, type DeviceId, type EventId } from "../ids";
import { isObject } from "../record/schema";
import { compareHlc, type Hlc } from "../record/events";
import type { Port } from "../port";
import { DAMAGED, DEVICE_FILES } from "./device-files";

const FILE = DEVICE_FILES.device;

interface DeviceFile {
  id: DeviceId;
  created: number;
  machine: string;
  lastWritten?: Hlc;
  /**
   * This device has appended to a record at some time (kept across a new id): a record that is gone is then not a first
   * run.
   */
  wrote?: true;
  [more: string]: unknown;
}

const isHlc = (x: unknown): x is Hlc =>
  Array.isArray(x) && x.length === 2 && x.every((n) => Number.isSafeInteger(n) && n >= 0);

function parse(text: string | null): DeviceFile | null {
  if (text === null) return null;
  try {
    const o: unknown = JSON.parse(text);
    if (!isObject(o)) return null;
    const { id, created, machine, lastWritten } = o;
    if (!isId("d", id) || typeof created !== "number" || typeof machine !== "string") return null;
    if (lastWritten !== undefined && !isHlc(lastWritten)) return null;
    return { ...o, id, created, machine };
  } catch {
    return null;
  }
}

export class Identity {
  private constructor(
    private readonly port: Port,
    private file: DeviceFile,
    /** `lastWritten` as this run found it: events under our id after this, that we did not issue, are another's. */
    private baseline: Hlc | null,
  ) {
    this.lastWritten = file.lastWritten ?? null;
  }
  private lastWritten: Hlc | null;
  private readonly issued = new Set<EventId>();
  private cloned = false;

  get id(): DeviceId {
    return this.file.id;
  }
  /** This device has written to a record before. */
  get hasWritten(): boolean {
    return this.file.wrote === true;
  }
  /**
   * The clock of the last event this device wrote, anywhere, under this id: the next must be after it. Null under a new
   * id.
   */
  get floor(): Hlc | null {
    return this.lastWritten;
  }
  /** Why the id changed since this run began, for the app to say; null if it did not. */
  changed: "machine" | "clone" | null = null;

  static async open(port: Port): Promise<Identity> {
    const machine = await port.machine();
    const text = await port.device.readText(FILE);
    const found = parse(text);
    const now = port.clock.now();
    if (found && found.machine === machine) return new Identity(port, found, found.lastWritten ?? null);
    if (text !== null && !found) await port.device.writeText(DAMAGED.device(now), text);
    const fresh: DeviceFile = { ...(found ?? {}), id: newId("d", port.random), created: now, machine };
    delete fresh.lastWritten;
    await port.device.writeText(FILE, `${JSON.stringify(fresh, null, 2)}\n`);
    const identity = new Identity(port, fresh, null);
    if (found) identity.changed = "machine";
    return identity;
  }

  /** Called for every event read: notes one under our id that we did not write. */
  see(event: { id: EventId; dev: DeviceId; h: Hlc }): void {
    if (event.dev !== this.file.id || this.issued.has(event.id)) return;
    if (this.baseline === null || compareHlc(event.h, this.baseline) > 0) this.cloned = true;
  }

  /** Before a write: makes a new id if a clone was seen. */
  async ensure(): Promise<void> {
    if (!this.cloned) return;
    const fresh: DeviceFile = { ...this.file, id: newId("d", this.port.random), created: this.port.clock.now() };
    delete fresh.lastWritten;
    await this.port.device.writeText(FILE, `${JSON.stringify(fresh, null, 2)}\n`);
    this.file = fresh;
    this.baseline = null;
    this.lastWritten = null;
    this.cloned = false;
    this.changed = "clone";
  }

  /**
   * Before appending lines whose last clock is `h`: saves `lastWritten`. False
   * if a clone has been saving its own (the id is replaced, nothing saved):
   * the caller makes its events again, under the new id.
   */
  async willWrite(h: Hlc, ids: readonly EventId[]): Promise<boolean> {
    const onDisk = parse(await this.port.device.readText(FILE));
    if (
      onDisk &&
      onDisk.id === this.file.id &&
      onDisk.lastWritten &&
      (this.lastWritten === null || compareHlc(onDisk.lastWritten, this.lastWritten) > 0)
    ) {
      this.cloned = true;
      await this.ensure();
      return false;
    }
    for (const id of ids) this.issued.add(id);
    this.lastWritten = h;
    this.file = { ...this.file, lastWritten: h, wrote: true };
    await this.port.device.writeText(FILE, `${JSON.stringify(this.file, null, 2)}\n`);
    return true;
  }
}
