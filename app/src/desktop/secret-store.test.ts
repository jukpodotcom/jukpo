import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDesktopSecretStore, type SafeStorageLike } from "./secret-store";

function createFakeSafeStorage(initialAvailable: boolean): {
  storage: SafeStorageLike;
  setAvailable: (available: boolean) => void;
} {
  let available = initialAvailable;
  return {
    setAvailable(next: boolean) {
      available = next;
    },
    storage: {
      isEncryptionAvailable: () => available,
      encryptString: (plainText: string) => Buffer.from(`enc:${plainText}`, "utf8"),
      decryptString: (encrypted: Buffer) => {
        const text = encrypted.toString("utf8");
        if (!text.startsWith("enc:")) throw new Error("bad ciphertext");
        return text.slice(4);
      },
    },
  };
}

describe("createDesktopSecretStore", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function tempFile(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "jukpo-secret-"));
    dirs.push(dir);
    return path.join(dir, "sessions.vault");
  }

  it("returns undefined when the vault file does not exist", async () => {
    const { storage } = createFakeSafeStorage(true);
    const store = createDesktopSecretStore(await tempFile(), storage);
    expect(await store.read()).toBeUndefined();
  });

  it("encrypts with safeStorage and sets 0o600 permissions when available", async () => {
    const file = await tempFile();
    const { storage } = createFakeSafeStorage(true);
    const store = createDesktopSecretStore(file, storage);

    await store.write('{"secret":"top-secret-token"}');
    const rawOnDisk = await readFile(file, "utf8");
    expect(rawOnDisk).not.toContain("top-secret-token");
    expect(JSON.parse(rawOnDisk)).toMatchObject({ format: "safe-storage" });

    const info = await stat(file);
    expect(info.mode & 0o777).toBe(0o600);
    expect(await store.read()).toBe('{"secret":"top-secret-token"}');
  });

  it("refuses to write or read plaintext when encryption is unavailable without explicit opt-in", async () => {
    const file = await tempFile();
    const { storage } = createFakeSafeStorage(false);
    const store = createDesktopSecretStore(file, storage);

    await expect(store.write("secret-payload")).rejects.toThrow(/refusing to save sessions unencrypted/i);

    await writeFile(file, JSON.stringify({ format: "plain", data: "injected-payload" }), "utf8");
    await expect(store.read()).rejects.toThrow(/refusing to read unencrypted/i);

    const enabledStore = createDesktopSecretStore(file, createFakeSafeStorage(true).storage);
    await expect(enabledStore.read()).rejects.toThrow(/refusing to read unencrypted/i);
  });

  it("refuses to silently drop encrypted sessions when the keychain becomes unavailable", async () => {
    const file = await tempFile();
    const { storage, setAvailable } = createFakeSafeStorage(true);
    const store = createDesktopSecretStore(file, storage);

    await store.write("saved-sessions");
    setAvailable(false);
    await expect(store.read()).rejects.toThrow(/keychain is unavailable/i);
  });

  it("throws on corrupt vault files and propagates decryption errors", async () => {
    const file = await tempFile();
    const { storage } = createFakeSafeStorage(true);
    const store = createDesktopSecretStore(file, storage);

    await writeFile(file, "{not-valid-json", "utf8");
    await expect(store.read()).rejects.toThrow(/corrupted/i);

    await writeFile(file, JSON.stringify({ format: "safe-storage", data: "not!base64" }));
    await expect(store.read()).rejects.toThrow(/corrupted/i);

    await writeFile(file, JSON.stringify({ format: "safe-storage", data: Buffer.from("tampered").toString("base64") }));
    await expect(store.read()).rejects.toThrow(/bad ciphertext/i);
  });

  it("supports explicit plaintext fallback and upgrades to safe-storage when available", async () => {
    const file = await tempFile();
    const { storage, setAvailable } = createFakeSafeStorage(false);
    const store = createDesktopSecretStore(file, storage, { allowPlaintextFallback: true });

    await store.write("plain-payload");
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ format: "plain", data: "plain-payload" });
    expect(await store.read()).toBe("plain-payload");

    setAvailable(true);
    await store.write("upgraded-payload");
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ format: "safe-storage" });
    expect(await store.read()).toBe("upgraded-payload");
  });
});
