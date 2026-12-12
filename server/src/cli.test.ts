import { describe, expect, it } from "vitest";
import { parseCli } from "./cli";

describe("parseCli", () => {
  it("starts the server when given no arguments", () => {
    expect(parseCli([])).toEqual({ kind: "serve" });
  });

  it("rejects unknown subcommands instead of starting the server", () => {
    expect(parseCli(["unknown"])).toEqual({ kind: "invalid", message: "Unknown command: unknown" });
    expect(parseCli(["--bad-flag", "1"])).toEqual({ kind: "invalid", message: "Unknown command: --bad-flag 1" });
  });
});
