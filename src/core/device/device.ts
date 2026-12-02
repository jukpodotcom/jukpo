/**
 * This device's identity: the id its events are written under, and the check that no other device writes under it.
 * Hides `device.json` and how a copy is noticed. Callers may rely on: `id` is stable on one machine; a cloned folder
 * makes a new id before its next write, and events already written stay valid; `lastWritten` is saved before the line
 * is appended, so `floor` is never behind what this device wrote; an unparseable `device.json` goes to `damaged/`,
 * never overwritten.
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
  /** This device has appended to a record at some time (kept across a new id). */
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
  /** The clock of the last event this device wrote under this id: the next must be after it. Null under a new id. */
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
   * Before appending lines whose last clock is `h`: saves `lastWritten`. False if a clone was saving its own: the id is
   * replaced and the caller makes its events again.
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
