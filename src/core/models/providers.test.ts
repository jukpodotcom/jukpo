import { describe, expect, it } from "vitest";
import type { ProviderStatus } from "../port";
import { connectSteps, GUIDES, openaiChange, planAdvice, statusLine } from "./providers";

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
const models = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, name: `M${i}` }));

describe("a provider's status line", () => {
  it("Available · N models · email · plan", () => {
    expect(statusLine(status({ models: models(3), account: "a@b.c · Max" }))).toEqual({
      text: "Available · 3 models · a@b.c · Max",
      tone: "good",
      detail: null,
    });
    expect(statusLine(status({ models: models(1) })).text).toBe("Available · 1 model");
    expect(statusLine(status()).text).toBe("Available · no models");
  });
  it("reads Not installed, Not signed in, Needs setup and Error, with the detail for the last two", () => {
    expect(statusLine(status({ state: "not-installed" }))).toMatchObject({ text: "Not installed", tone: "attention" });
    expect(statusLine(status({ state: "signed-out" })).text).toBe("Not signed in");
    expect(statusLine(status({ state: "needs-setup", detail: "no address" }))).toEqual({
      text: "Needs setup",
      tone: "attention",
      detail: "no address",
    });
    expect(statusLine(status({ state: "error", detail: "boom" }))).toEqual({
      text: "Error",
      tone: "error",
      detail: "boom",
    });
  });
  it("a provider turned off reads Off whatever was last learned of it", () => {
    expect(statusLine(status({ enabled: false, state: "available", models: models(2) }))).toEqual({
      text: "Off",
      tone: "muted",
      detail: null,
    });
  });
});

describe("what to do next", () => {
  it(
    "not installed: open a terminal for this system, the vendor's command as text to copy, Check " + "again, the guide",
    () => {
      const mac = connectSteps(status({ state: "not-installed" }), "macos");
      expect(mac.map((s) => s.text.split(":")[0])).toEqual([
        "Open Terminal",
        expect.stringContaining("Copy the line below"),
        "When it says it has finished, come back here and press Check again.",
        "If it did not work, read the install guide.",
      ]);
      expect(mac[1]!.command).toBe("curl -fsSL https://claude.ai/install.sh | bash");
      expect(mac[3]!.guide).toBe("https://code.claude.com/docs/en/setup");
    },
  );
  it("Windows gets PowerShell and the PowerShell command; Linux a terminal", () => {
    const win = connectSteps(status({ id: "codex", state: "not-installed" }), "windows");
    expect(win[0]!.text).toContain("PowerShell");
    expect(win[1]!.command).toBe(GUIDES.codex.cli!.install.windows);
    expect(connectSteps(status({ state: "not-installed" }), "linux")[0]!.text).toContain("Ctrl+Alt+T");
    expect(connectSteps(status({ state: "not-installed" }), "linux")[1]!.command).toBe(GUIDES.claude.cli!.install.unix);
  });
  it("signed out: press the sign-in button, then sign in in the browser", () => {
    expect(connectSteps(status({ id: "antigravity", state: "signed-out" }), "linux").map((s) => s.text)).toEqual([
      "Press Sign in with Google below. Your browser opens.",
      "Sign in there with the account that has your plan, then come back here.",
    ]);
  });
  it("no steps when there is nothing to do, when it is off, or for the OpenAI-compatible server", () => {
    expect(connectSteps(status(), "linux")).toEqual([]);
    expect(connectSteps(status({ enabled: false, state: "not-installed" }), "linux")).toEqual([]);
    expect(connectSteps(status({ id: "openai", state: "not-installed" }), "linux")).toEqual([]);
  });
  it("the advice line follows the state", () => {
    expect(planAdvice(status({ state: "not-installed" }))).toBe("Claude Code is not on this computer yet. To add it:");
    expect(planAdvice(status({ state: "signed-out" }))).toBe("Claude Code is installed but not signed in. To sign in:");
    expect(planAdvice(status({ enabled: false }))).toBe("Turn it on to use it.");
    expect(planAdvice(status({ id: "openai" }))).toBeNull();
  });
});

describe("the OpenAI-compatible server's two fields", () => {
  it("the address and a typed key are one change", () =>
    expect(openaiChange(" https://x/v1 ", " k ")).toEqual({ baseUrl: "https://x/v1", apiKey: "k" }));
  it("an empty key field leaves the stored key alone", () =>
    expect(openaiChange("https://x/v1", "  ")).toEqual({ baseUrl: "https://x/v1" }));
});
