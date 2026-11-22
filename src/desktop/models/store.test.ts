import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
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
    expect(await createStore(dir).settings()).toEqual({ enabled: { antigravity: true, claude: true, codex: true, openai: false }, baseUrl: "https://api.openai.com/v1", tiers: { fast: null, standard: null, deep: null } });
  });

  it("are saved under `models` and every other key of settings.json is kept", async () => {
    await writeFile(join(dir, "settings.json"), JSON.stringify({ format: 1, record: { path: "/somewhere" } }));
    const store = createStore(dir);
    await store.change((s) => ({ ...s, enabled: { ...s.enabled, claude: false }, tiers: { ...s.tiers, fast: { provider: "claude", model: "haiku" } } }));
    const saved = JSON.parse(await readFile(join(dir, "settings.json"), "utf8")) as Record<string, unknown>;
    expect(saved["record"]).toEqual({ path: "/somewhere" });
    expect(saved["models"]).toEqual({
      providers: { antigravity: { enabled: true }, claude: { enabled: false }, codex: { enabled: true }, openai: { enabled: false, baseUrl: "https://api.openai.com/v1" } },
      tiers: { fast: { provider: "claude", model: "haiku" } },
    });
    expect((await createStore(dir).settings()).tiers.fast).toEqual({ provider: "claude", model: "haiku" });
  });

  it("are repaired field by field when hand-edited or old", () => {
    const read = readModelSettings({ providers: { claude: { enabled: "yes" }, codex: { enabled: false }, openai: { enabled: true, baseUrl: 5 }, other: {} }, tiers: { fast: { provider: "nope", model: "x" }, standard: { provider: "codex", model: " gpt@low " }, deep: "x" } });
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
  it("is kept in secrets.json, readable by its owner only, and forgotten with an empty string", async () => {
    const store = createStore(dir);
    expect(await store.hasKey()).toBe(false);
    await store.setKey("  sk-secret ");
    expect(await store.key()).toBe("sk-secret");
    expect(await store.hasKey()).toBe(true);
    if (process.platform !== "win32") expect((await stat(join(dir, "secrets.json"))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(dir, "settings.json"), "utf8").catch(() => "")).not.toContain("sk-secret");
    await store.setKey("");
    expect(await store.hasKey()).toBe(false);
  });

  it("OPENAI_API_KEY, when set, is the key", async () => {
    const store = createStore(dir, { OPENAI_API_KEY: "from-env" });
    await store.setKey("stored");
    expect(await store.key()).toBe("from-env");
  });
});

describe("the API's address", () => {
  it("is an http(s) address without credentials, kept without a trailing slash, query or fragment", () => {
    expect(checkedBaseUrl(" https://api.openai.com/v1/ ")).toBe("https://api.openai.com/v1");
    expect(checkedBaseUrl("http://localhost:11434/v1?x=1#y")).toBe("http://localhost:11434/v1");
    for (const bad of ["", "api.openai.com", "file:///etc", "ftp://x/y", "javascript:alert(1)", "https://user:pw@host/v1", "http://"]) expect(checkedBaseUrl(bad)).toBeNull();
  });
});
