/**
 * What the window remembers on this device, written to the device folder one at a time in order, so a later choice is
 * never overwritten by an earlier write. `write` never throws: a failure is a notice (`fail`) and later writes still
 * go. `settled` resolves once every write asked so far is done.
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
