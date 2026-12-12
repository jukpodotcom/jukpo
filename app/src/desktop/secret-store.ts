// Electron SecretStore backed by OS keychain encryption (safeStorage) with 0o600 atomic writes.
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { decodeBase64 } from "@jukpo/core";
import type { SecretStore } from "../client/ports";

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export type DesktopSecretStoreOptions = {
  /** Only opt in on headless CI/test environments where no OS keychain daemon is available. */
  allowPlaintextFallback?: boolean;
};

type Envelope = {
  format: "safe-storage" | "plain";
  data: string;
};

export function createDesktopSecretStore(
  filePath: string,
  storage: SafeStorageLike,
  options: DesktopSecretStoreOptions = {},
): SecretStore {
  const allowPlaintextFallback = options.allowPlaintextFallback ?? false;

  return {
    async read(): Promise<string | undefined> {
      let raw: string;
      try {
        raw = await readFile(filePath, "utf8");
      } catch (error: unknown) {
        if (isNodeError(error, "ENOENT")) return undefined;
        throw error;
      }
      if (raw.trim() === "") return undefined;
      const envelope = parseEnvelope(raw);
      if (envelope === undefined) {
        throw new Error("Saved session vault is corrupted and could not be read.");
      }
      if (envelope.format === "plain") {
        if (!allowPlaintextFallback) {
          throw new Error("Refusing to read unencrypted session vault.");
        }
        return envelope.data;
      }
      if (!storage.isEncryptionAvailable()) {
        throw new Error("System keychain is unavailable; cannot unlock saved sessions.");
      }
      const encrypted = decodeBase64(envelope.data);
      if (encrypted === undefined) {
        throw new Error("Saved session vault is corrupted and could not be read.");
      }
      return storage.decryptString(Buffer.from(encrypted));
    },

    async write(value: string): Promise<void> {
      let envelope: Envelope;
      if (storage.isEncryptionAvailable()) {
        envelope = { format: "safe-storage", data: storage.encryptString(value).toString("base64") };
      } else if (allowPlaintextFallback) {
        envelope = { format: "plain", data: value };
      } else {
        throw new Error("System keychain is unavailable; refusing to save sessions unencrypted.");
      }
      await mkdir(path.dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
      try {
        await writeFile(tempPath, JSON.stringify(envelope), { encoding: "utf8", mode: 0o600, flag: "wx" });
        await chmod(tempPath, 0o600);
        await rename(tempPath, filePath);
      } catch (error: unknown) {
        await unlink(tempPath).catch(() => undefined);
        throw error;
      }
    },
  };
}

function parseEnvelope(raw: string): Envelope | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const format = Reflect.get(parsed, "format");
  const data = Reflect.get(parsed, "data");
  if ((format !== "safe-storage" && format !== "plain") || typeof data !== "string") return undefined;
  return { format, data };
}

function isNodeError(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && Reflect.get(error, "code") === code;
}
