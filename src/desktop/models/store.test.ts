import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkedBaseUrl, createStore, defaults, readModelSettings } from "./store";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jukpo-store-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("settings", () => {
  it("start as the plans on, the API off at OpenAI's address, no tier chosen", async () => {
    expect(await createStore(dir).settings()).toEqual({
      enabled: { antigravity: true, claude: true, codex: true, openai: false },
      baseUrl: "https://api.openai.com/v1",
      tiers: { fast: null, standard: null, deep: null },
      showThinking: true,
    });
  });

  it("are saved under `models` and every other key of settings.json is kept", async () => {
    await writeFile(join(dir, "settings.json"), JSON.stringify({ format: 1, record: { path: "/somewhere" } }));
    const store = createStore(dir);
    await store.change((s) => ({
      ...s,
      enabled: { ...s.enabled, claude: false },
      tiers: { ...s.tiers, fast: { provider: "claude", model: "haiku" } },
    }));
    const saved = JSON.parse(await readFile(join(dir, "settings.json"), "utf8")) as Record<string, unknown>;
    expect(saved["record"]).toEqual({ path: "/somewhere" });
    expect(saved["models"]).toEqual({
      providers: {
        antigravity: { enabled: true },
        claude: { enabled: false },
        codex: { enabled: true },
        openai: { enabled: false, baseUrl: "https://api.openai.com/v1" },
      },
      tiers: { fast: { provider: "claude", model: "haiku" } },
      showThinking: true,
    });
    expect((await createStore(dir).settings()).tiers.fast).toEqual({ provider: "claude", model: "haiku" });
  });

  it("keep whether the thinking may be shown: on unless a boolean says off", async () => {
    expect(readModelSettings({ showThinking: false }).showThinking).toBe(false);
    for (const odd of ["no", 0, null, undefined])
      expect(readModelSettings({ showThinking: odd }).showThinking).toBe(true);
    const store = createStore(dir);
    await store.change((s) => ({ ...s, showThinking: false }));
    expect((await createStore(dir).settings()).showThinking).toBe(false);
  });

  it("are repaired field by field when hand-edited or old", () => {
    const read = readModelSettings({
      providers: {
        claude: { enabled: "yes" },
        codex: { enabled: false },
        openai: { enabled: true, baseUrl: 5 },
        other: {},
      },
      tiers: { fast: { provider: "nope", model: "x" }, standard: { provider: "codex", model: " gpt@low " }, deep: "x" },
    });
    expect(read.enabled).toEqual({ antigravity: true, claude: true, codex: false, openai: true });
    expect(read.baseUrl).toBe(defaults().baseUrl);
    expect(read.tiers).toEqual({ fast: null, standard: { provider: "codex", model: "gpt@low" }, deep: null });
    expect(readModelSettings("junk")).toEqual(defaults());
  });

  it("a settings.json that does not parse is left alone: reading gives defaults, changing fails", async () => {
    await writeFile(join(dir, "settings.json"), "{ not json");
    const store = createStore(dir);
    expect(await store.settings()).toEqual(defaults());
    await expect(store.change((s) => s)).rejects.toThrow(/left alone/);
    expect(await readFile(join(dir, "settings.json"), "utf8")).toBe("{ not json");
  });

  it("changes made together are applied one after another, none lost", async () => {
    const store = createStore(dir);
    await Promise.all([
      store.change((s) => ({ ...s, enabled: { ...s.enabled, openai: true } })),
      store.change((s) => ({ ...s, baseUrl: "http://localhost:11434/v1" })),
      store.change((s) => ({ ...s, tiers: { ...s.tiers, deep: { provider: "openai", model: "m" } } })),
    ]);
    const s = await store.settings();
    expect([s.enabled.openai, s.baseUrl, s.tiers.deep?.model]).toEqual([true, "http://localhost:11434/v1", "m"]);
  });
});

describe("the key", () => {
  const OPENAI = "https://api.openai.com";
  it("is kept in secrets.json, readable by its owner only, and forgotten with an empty string", async () => {
    const store = createStore(dir);
    expect(await store.hasKey(OPENAI)).toBe(false);
    await store.setKey("  sk-secret ", OPENAI);
    expect(await store.key(OPENAI)).toBe("sk-secret");
    expect(await store.hasKey(OPENAI)).toBe(true);
    if (process.platform !== "win32") expect((await stat(join(dir, "secrets.json"))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(dir, "settings.json"), "utf8").catch(() => "")).not.toContain("sk-secret");
    await store.setKey("", OPENAI);
    expect(await store.hasKey(OPENAI)).toBe(false);
  });

  it("is given only to the origin it was saved for", async () => {
    const store = createStore(dir);
    await store.setKey("sk-secret", OPENAI);
    expect(await store.key("https://evil.example")).toBeNull();
    expect(await store.key("http://api.openai.com")).toBeNull();
    expect(await store.hasKey("https://evil.example")).toBe(false);
    expect(await store.key(OPENAI)).toBe("sk-secret");
  });

  it("OPENAI_API_KEY is used only for https://api.openai.com", async () => {
    const store = createStore(dir, { OPENAI_API_KEY: "from-env" });
    expect(await store.key(OPENAI)).toBe("from-env");
    expect(await store.key("https://openrouter.ai")).toBeNull();
    expect(await store.key("http://localhost:11434")).toBeNull();
    await store.setKey("stored", "https://openrouter.ai");
    expect(await store.key("https://openrouter.ai")).toBe("stored");
  });

  it("that cannot be saved fails by a code, naming secrets.json and no place on this computer", async () => {
    await mkdir(join(dir, "secrets.json"));
    const failure = await createStore(dir)
      .setKey("sk-secret", OPENAI)
      .then(
        () => null,
        (e: Error) => e.message,
      );
    expect(failure).toMatch(/^FAILED: secrets\.json could not be saved \(E[A-Z]+\)/);
    expect(failure).not.toContain(dir);
  });
});

describe("the API's address", () => {
  it("is an http(s) address without credentials, kept without a trailing slash, query or fragment", () => {
    expect(checkedBaseUrl(" https://api.openai.com/v1/ ")).toBe("https://api.openai.com/v1");
    expect(checkedBaseUrl("http://localhost:11434/v1?x=1#y")).toBe("http://localhost:11434/v1");
    for (const bad of [
      "",
      "api.openai.com",
      "file:///etc",
      "ftp://x/y",
      "javascript:alert(1)",
      "https://user:pw@host/v1",
      "http://",
    ])
      expect(checkedBaseUrl(bad)).toBeNull();
  });

  it("must be https unless it is this computer (localhost, 127.0.0.0/8, ::1)", () => {
    for (const ok of [
      "http://localhost:1234/v1",
      "http://127.0.0.1/v1",
      "http://127.9.8.7:80/v1",
      "http://[::1]:8080/v1",
      "https://example.com/v1",
    ])
      expect(checkedBaseUrl(ok), ok).not.toBeNull();
    for (const bad of [
      "http://example.com/v1",
      "http://192.168.1.5/v1",
      "http://127.0.0.1.evil.com/v1",
      "http://localhost.evil.com/v1",
      "http://0.0.0.0/v1",
    ])
      expect(checkedBaseUrl(bad), bad).toBeNull();
  });

  it("is checked when read: a tampered settings.json's address reads as the default, never used", async () => {
    for (const bad of ["http://example.com/v1", "file:///etc/passwd", "https://user:pw@host/v1"]) {
      await writeFile(
        join(dir, "settings.json"),
        JSON.stringify({ models: { providers: { openai: { enabled: true, baseUrl: bad } } } }),
      );
      expect((await createStore(dir).settings()).baseUrl, bad).toBe(defaults().baseUrl);
    }
  });

  it("is checked when saved: an address the check refuses is not written", async () => {
    await writeFile(join(dir, "settings.json"), "{}");
    const store = createStore(dir);
    await expect(store.change((s) => ({ ...s, baseUrl: "http://example.com/v1" }))).rejects.toThrow();
    expect(await readFile(join(dir, "settings.json"), "utf8")).toBe("{}");
  });
});
