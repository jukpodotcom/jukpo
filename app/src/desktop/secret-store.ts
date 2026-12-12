// Electron SecretStore backed by OS keychain encryption (safeStorage) with 0o600 atomic writes.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SecretStore } from "../client/ports";

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

type Envelope = {
  format: "safe-storage" | "plain";
  data: string;
};

export function createDesktopSecretStore(filePath: string, storage: SafeStorageLike): SecretStore {
  return {
    async read(): Promise<string | undefined> {
      let raw: string;
      try {
        raw = await readFile(filePath, "utf8");
      } catch (error: unknown) {
        if (isNodeError(error, "ENOENT")) return undefined;
        throw error;
      }
      const envelope = parseEnvelope(raw);
      if (envelope === undefined) return undefined;
      if (envelope.format === "plain") return envelope.data;
      if (!storage.isEncryptionAvailable()) {
        throw new Error("System keychain is unavailable; cannot unlock saved sessions.");
      }
      return storage.decryptString(Buffer.from(envelope.data, "base64"));
    },

    async write(value: string): Promise<void> {
      const envelope: Envelope = storage.isEncryptionAvailable()
        ? { format: "safe-storage", data: storage.encryptString(value).toString("base64") }
        : { format: "plain", data: value };
      await mkdir(path.dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.tmp`;
      await writeFile(tempPath, JSON.stringify(envelope), { encoding: "utf8", mode: 0o600 });
      await rename(tempPath, filePath);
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
