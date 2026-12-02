/**
 * What the window remembers on this device (the sidebar, the appearance), written to the device folder.
 *
 * Owns: the order of those writes. Hides: that they go one at a time, each after the one before it, so a later choice
 * is never overwritten by an earlier one still being written. A caller may rely on: `write` never throws; a write that
 * fails is a notice (`fail`), not a lost change on screen, and the writes after it still go. `settled` resolves once
 * every write asked so far is done (the window closing waits for it).
 */
import type { Port } from "../port";

export interface DeviceWrites {
  write(path: string, text: string): void;
  settled(): Promise<void>;
}

export function createDeviceWrites(
  device: Pick<Port["device"], "writeText">,
  fail: (e: unknown) => void,
): DeviceWrites {
  let writes: Promise<void> = Promise.resolve();
  return {
    write(path, text) {
      writes = writes.then(() => device.writeText(path, text)).catch(fail);
    },
    settled: () => writes,
  };
}
