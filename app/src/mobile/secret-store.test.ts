import { describe, expect, it } from "vitest";
import { createMobileSecretStore, type PreferencesLike } from "./secret-store";

describe("createMobileSecretStore", () => {
  it("reads and writes through the Capacitor Preferences port", async () => {
    const backing = new Map<string, string>();
    const fakePreferences: PreferencesLike = {
      async get({ key }) {
        return { value: backing.get(key) ?? null };
      },
      async set({ key, value }) {
        backing.set(key, value);
      },
    };

    const store = createMobileSecretStore(fakePreferences);
    expect(await store.read()).toBeUndefined();

    await store.write('{"version":1,"sessions":{}}');
    expect(await store.read()).toBe('{"version":1,"sessions":{}}');
  });
});
