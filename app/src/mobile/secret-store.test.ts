import { KeychainAccess } from "@aparajita/capacitor-secure-storage";
import { describe, expect, it } from "vitest";
import { createMobileSecretStore, type SecureStorageLike } from "./secret-store";

describe("createMobileSecretStore", () => {
  it("configures device-only keychain access once and reads/writes through secure storage", async () => {
    const backing = new Map<string, string>();
    const syncCalls: boolean[] = [];
    const accessCalls: KeychainAccess[] = [];

    const fakeStorage: SecureStorageLike = {
      async setSynchronize(sync) {
        syncCalls.push(sync);
      },
      async setDefaultKeychainAccess(access) {
        accessCalls.push(access);
      },
      async getItem(key) {
        return backing.get(key) ?? null;
      },
      async setItem(key, value) {
        backing.set(key, value);
      },
    };

    const store = createMobileSecretStore(fakeStorage);
    expect(await store.read()).toBeUndefined();

    await store.write('{"version":1,"sessions":{}}');
    expect(await store.read()).toBe('{"version":1,"sessions":{}}');

    expect(syncCalls).toEqual([false]);
    expect(accessCalls).toEqual([KeychainAccess.whenUnlockedThisDeviceOnly]);
  });

  it("retries keychain configuration after a transient initialization failure", async () => {
    let failOnce = true;
    const fakeStorage: SecureStorageLike = {
      async setSynchronize() {
        if (failOnce) {
          failOnce = false;
          throw new Error("keychain locked");
        }
      },
      async setDefaultKeychainAccess() {},
      async getItem() {
        return "recovered";
      },
      async setItem() {},
    };

    const store = createMobileSecretStore(fakeStorage);
    await expect(store.read()).rejects.toThrow(/keychain locked/);
    expect(await store.read()).toBe("recovered");
  });
});
