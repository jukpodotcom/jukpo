// Capacitor SecretStore backed by iOS Keychain (device-only, no iCloud sync) and Android Keystore.
import { KeychainAccess, SecureStorage } from "@aparajita/capacitor-secure-storage";
import type { SecretStore } from "../client/ports";

export interface SecureStorageLike {
  setSynchronize(sync: boolean): Promise<void>;
  setDefaultKeychainAccess(access: KeychainAccess): Promise<void>;
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

const STORAGE_KEY = "jukpo.sessions";

export function createMobileSecretStore(storage: SecureStorageLike = SecureStorage): SecretStore {
  let configured: Promise<void> | undefined;

  function ensureConfigured(): Promise<void> {
    configured ??= Promise.all([
      storage.setSynchronize(false),
      storage.setDefaultKeychainAccess(KeychainAccess.whenUnlockedThisDeviceOnly),
    ])
      .then(() => undefined)
      .catch((error: unknown) => {
        configured = undefined;
        throw error;
      });
    return configured;
  }

  return {
    async read(): Promise<string | undefined> {
      await ensureConfigured();
      const value = await storage.getItem(STORAGE_KEY);
      return value ?? undefined;
    },

    async write(value: string): Promise<void> {
      await ensureConfigured();
      await storage.setItem(STORAGE_KEY, value);
    },
  };
}
