/**
 * This computer's identity for the core's clone check: a salted SHA-256 of the operating system's machine id, the same
 * on one computer and different on another. The raw id never leaves this file. With no system id the host and user
 * names stand in.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { hostname, userInfo } from "node:os";
import { promisify } from "node:util";

const run = promisify(execFile);

async function rawMachineId(platform: string): Promise<string | null> {
  try {
    if (platform === "linux") {
      for (const file of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
        const text = await readFile(file, "utf8").catch(() => "");
        if (text.trim()) return text.trim();
      }
    } else if (platform === "darwin") {
      const { stdout } = await run("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"]);
      return /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(stdout)?.[1] ?? null;
    } else if (platform === "win32") {
      const { stdout } = await run("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"]);
      return /MachineGuid\s+REG_SZ\s+(\S+)/.exec(stdout)?.[1] ?? null;
    }
  } catch {
    // fall through to the names
  }
  return null;
}

export const hashMachine = (raw: string): string =>
  createHash("sha256").update(`jukpo-machine:${raw}`).digest("hex").slice(0, 32);

export async function machine(platform: string = process.platform): Promise<string> {
  return hashMachine((await rawMachineId(platform)) ?? `${hostname()}:${userInfo().username}`);
}
