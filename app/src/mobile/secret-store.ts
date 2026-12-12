// Capacitor SecretStore adapter for iOS and Android.
import { Preferences } from "@capacitor/preferences";
import type { SecretStore } from "../client/ports";

export interface PreferencesLike {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
}

const STORAGE_KEY = "jukpo.sessions";

export function createMobileSecretStore(storage: PreferencesLike = Preferences): SecretStore {
  return {
    async read(): Promise<string | undefined> {
      const { value } = await storage.get({ key: STORAGE_KEY });
      return value ?? undefined;
    },

    async write(value: string): Promise<void> {
      await storage.set({ key: STORAGE_KEY, value });
    },
  };
}
