import { describe, expect, it } from "vitest";
import type { SecretStore } from "./ports";
import { createSessionVault, type StoredSession } from "./sessions";

function delayedSecrets(initial?: string): SecretStore {
  let value = initial;
  return {
    async read() {
      await Promise.resolve();
      return value;
    },
    async write(next) {
      await Promise.resolve();
      value = next;
    },
  };
}

function makeEntry(username: string, origin = "https://notes.example.com", token = `tok-${username}`): StoredSession {
  return {
    origin,
    serverName: "Studio",
    username,
    displayName: username,
    role: "user",
    token,
    userId: `id-${username}`,
    keys: "AAAA",
    salt: "BBBB",
    wrappedKeys: "CCCC",
  };
}

describe("createSessionVault", () => {
  it("serializes concurrent keep and take calls without losing writes", async () => {
    const vault = createSessionVault(delayedSecrets());
    await Promise.all([vault.keep(makeEntry("ada")), vault.keep(makeEntry("sam")), vault.keep(makeEntry("lin"))]);

    const accounts = await vault.list();
    expect(accounts.map((a) => a.username).sort()).toEqual(["ada", "lin", "sam"]);

    const [taken] = await Promise.all([
      vault.take("https://notes.example.com", "sam"),
      vault.rewrap("https://notes.example.com", "ada", { salt: "NEW", wrappedKeys: "WRAP" }),
    ]);
    expect(taken).toBe("tok-sam");
    expect((await vault.list()).map((a) => a.username).sort()).toEqual(["ada", "lin"]);
  });

  it("ignores prototype keys, re-keys entries canonically, and rejects insecure origins", async () => {
    const malicious =
      `{"version":1,"sessions":{` +
      `"__proto__":${JSON.stringify(makeEntry("ada"))},` +
      `"wrong-key":${JSON.stringify(makeEntry("sam"))},` +
      `"bad-user":${JSON.stringify(makeEntry("Bad User"))},` +
      `"evil https://ignored":${JSON.stringify(makeEntry("bad", "http://notes.example.com"))}` +
      `}}`;
    const vault = createSessionVault(delayedSecrets(malicious));
    const accounts = await vault.list();
    expect(accounts.map((a) => a.username).sort()).toEqual(["ada", "sam"]);
    expect(await vault.tokenOf("https://notes.example.com", "ada")).toBe("tok-ada");
    expect(await vault.tokenOf("https://notes.example.com", "sam")).toBe("tok-sam");
    expect(await vault.tokenOf("http://notes.example.com", "bad")).toBeUndefined();
  });

  it("updates Account metadata, the Server name for every Account on it, and says what changed", async () => {
    let writes = 0;
    const secrets = delayedSecrets();
    const counted: SecretStore = {
      read: () => secrets.read(),
      async write(next) {
        writes++;
        await secrets.write(next);
      },
    };
    const vault = createSessionVault(counted);
    await vault.keep(makeEntry("ada"));
    await vault.keep(makeEntry("sam"));
    await vault.keep(makeEntry("lin", "https://other.example.com"));
    writes = 0;

    const origin = "https://notes.example.com";
    expect(
      await vault.updateMetadata(origin, "ada", { serverName: "Workshop", displayName: "Ada L.", role: "admin" }),
    ).toBe(true);
    expect(await vault.list()).toEqual([
      { serverAddress: origin, serverName: "Workshop", username: "ada", displayName: "Ada L.", role: "admin" },
      { serverAddress: origin, serverName: "Workshop", username: "sam", displayName: "sam", role: "user" },
      {
        serverAddress: "https://other.example.com",
        serverName: "Studio",
        username: "lin",
        displayName: "lin",
        role: "user",
      },
    ]);
    expect(writes).toBe(1);

    expect(await vault.updateMetadata(origin, "ada", { serverName: "Workshop", role: "admin" })).toBe(false);
    expect(await vault.updateMetadata(origin, "nobody", { displayName: "Nobody" })).toBe(false);
    expect(await vault.updateMetadata("https://gone.example.com", "ada", { serverName: "Gone" })).toBe(false);
    expect(writes).toBe(1);
    expect(await vault.tokenOf(origin, "ada")).toBe("tok-ada");
  });

  it("syncServerDirectory updates every co-signed-in Account on that Server in one write", async () => {
    let writes = 0;
    const secrets = delayedSecrets();
    const counted: SecretStore = {
      read: () => secrets.read(),
      async write(next) {
        writes++;
        await secrets.write(next);
      },
    };
    const vault = createSessionVault(counted);
    await vault.keep({ ...makeEntry("ada"), role: "admin" });
    await vault.keep({ ...makeEntry("sam"), role: "admin" });
    await vault.keep(makeEntry("lin", "https://other.example.com"));
    writes = 0;

    const origin = "https://notes.example.com";
    const changes = await vault.syncServerDirectory(origin, "Atelier", [
      { username: "ada", displayName: "Ada L.", role: "admin" },
      { username: "sam", displayName: "Sam R.", role: "user" },
    ]);
    expect(changes).toEqual([
      { username: "ada", metadata: { serverName: "Atelier", displayName: "Ada L.", role: "admin" } },
      { username: "sam", metadata: { serverName: "Atelier", displayName: "Sam R.", role: "user" } },
    ]);
    expect(writes).toBe(1);
    expect(await vault.list()).toEqual([
      { serverAddress: origin, serverName: "Atelier", username: "ada", displayName: "Ada L.", role: "admin" },
      { serverAddress: origin, serverName: "Atelier", username: "sam", displayName: "Sam R.", role: "user" },
      {
        serverAddress: "https://other.example.com",
        serverName: "Studio",
        username: "lin",
        displayName: "lin",
        role: "user",
      },
    ]);

    expect(
      await vault.syncServerDirectory(origin, "Atelier", [
        { username: "ada", displayName: "Ada L.", role: "admin" },
        { username: "sam", displayName: "Sam R.", role: "user" },
      ]),
    ).toEqual([]);
    expect(writes).toBe(1);
  });

  it("throws instead of silently wiping when vault payload is corrupt or has an unsupported version", async () => {
    const corrupt = createSessionVault(delayedSecrets("not-json"));
    await expect(corrupt.list()).rejects.toThrow(/corrupted/i);

    const future = createSessionVault(delayedSecrets(JSON.stringify({ version: 2, sessions: {} })));
    await expect(future.list()).rejects.toThrow(/unsupported format/i);
  });
});
