import { describe, expect, it } from "vitest";
import type { Platform, ProviderId, ProviderStatus } from "../port";
import { GUIDES, openaiChange, providerRows } from "./providers";

const status = (over: Partial<ProviderStatus> = {}): ProviderStatus => ({
  id: "claude",
  name: "Claude",
  enabled: true,
  state: "available",
  models: [],
  detail: null,
  account: null,
  baseUrl: null,
  hasKey: null,
  ...over,
});
/** The row of one provider's `status`, on `platform`, with `asking` being asked again. */
const row = (over: Partial<ProviderStatus> = {}, platform: Platform = "linux", asking: ProviderId[] = []) =>
  providerRows([status(over)], new Set(asking), platform)[0]!;
const steps = (over: Partial<ProviderStatus>, platform: Platform = "linux") => row(over, platform).plan?.steps ?? [];
const models = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, name: `M${i}` }));

describe("a provider's status line", () => {
  it("Available · N models · email · plan", () => {
    expect(row({ models: models(3), account: "a@b.c · Max" }).line).toEqual({
      text: "Available · 3 models · a@b.c · Max",
      tone: "good",
      detail: null,
    });
    expect(row({ models: models(1) }).line.text).toBe("Available · 1 model");
    expect(row().line.text).toBe("Available · no models");
  });
  it("reads Not installed, Not signed in, Needs setup and Error, with the detail for the last two", () => {
    expect(row({ state: "not-installed" }).line).toMatchObject({ text: "Not installed", tone: "attention" });
    expect(row({ state: "signed-out" }).line.text).toBe("Not signed in");
    expect(row({ state: "needs-setup", detail: "no address" }).line).toEqual({
      text: "Needs setup",
      tone: "attention",
      detail: "no address",
    });
    expect(row({ state: "error", detail: "boom" }).line).toEqual({
      text: "Error",
      tone: "error",
      detail: "boom",
    });
  });
  it("a provider turned off reads Off whatever was last learned of it", () => {
    expect(row({ enabled: false, state: "available", models: models(2) }).line).toEqual({
      text: "Off",
      tone: "muted",
      detail: null,
    });
  });
});

describe("a provider being asked again", () => {
  it("reads Checking… while it is on, and Off while it is off", () => {
    expect(row({ state: "error", detail: "boom" }, "linux", ["claude"]).line).toEqual({
      text: "Checking…",
      tone: "muted",
      detail: null,
    });
    expect(row({ enabled: false }, "linux", ["claude"]).line.text).toBe("Off");
  });
  it("keeps the advice its state calls for", () =>
    expect(row({ state: "signed-out" }, "linux", ["claude"]).plan?.advice).toBe(
      "Claude Code is installed but not signed in. To sign in:",
    ));
});

describe("what to do next", () => {
  it(
    "not installed: open a terminal for this system, the vendor's command as text to copy, Check " + "again, the guide",
    () => {
      const mac = steps({ state: "not-installed" }, "macos");
      expect(mac.map((s) => s.text.split(":")[0])).toEqual([
        "Open Terminal",
        expect.stringContaining("Copy the line below"),
        "When it says it has finished, come back here and press Check again.",
        "If it did not work, read the install guide.",
      ]);
      expect(mac[1]!.command).toBe("curl -fsSL https://claude.ai/install.sh | bash");
      expect(mac[3]!.guide).toBe("code.claude.com/docs/en/setup");
    },
  );
  it("Windows gets PowerShell and the PowerShell command; Linux a terminal", () => {
    const win = steps({ id: "codex", state: "not-installed" }, "windows");
    expect(win[0]!.text).toContain("PowerShell");
    expect(win[1]!.command).toBe(GUIDES.codex.cli!.install.windows);
    expect(steps({ state: "not-installed" }, "linux")[0]!.text).toContain("Ctrl+Alt+T");
    expect(steps({ state: "not-installed" }, "linux")[1]!.command).toBe(GUIDES.claude.cli!.install.unix);
  });
  it("signed out: press the sign-in button, then sign in in the browser", () => {
    expect(row({ id: "antigravity", state: "signed-out" }).plan?.signIn).toBe("Sign in with Google");
    expect(steps({ id: "antigravity", state: "signed-out" }, "linux").map((s) => s.text)).toEqual([
      "Press Sign in with Google below. Your browser opens.",
      "Sign in there with the account that has your plan, then come back here.",
    ]);
  });
  it("no steps when there is nothing to do or it is off; the OpenAI-compatible server is no plan", () => {
    expect(steps({}, "linux")).toEqual([]);
    expect(steps({ enabled: false, state: "not-installed" }, "linux")).toEqual([]);
    expect(row({ id: "openai", state: "not-installed" }).plan).toBeNull();
  });
  it("the advice line follows the state", () => {
    expect(row({ state: "not-installed" }).plan?.advice).toBe("Claude Code is not on this computer yet. To add it:");
    expect(row({ state: "signed-out" }).plan?.advice).toBe("Claude Code is installed but not signed in. To sign in:");
    expect(row({ enabled: false }).plan?.advice).toBe("Turn it on to use it.");
  });
});

describe("the OpenAI-compatible server's two fields", () => {
  it("the address and a typed key are one change", () =>
    expect(openaiChange(" https://x/v1 ", " k ")).toEqual({ baseUrl: "https://x/v1", apiKey: "k" }));
  it("an empty key field leaves the stored key alone", () =>
    expect(openaiChange("https://x/v1", "  ")).toEqual({ baseUrl: "https://x/v1" }));
});
