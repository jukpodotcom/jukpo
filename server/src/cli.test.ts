import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { parseCli } from "./cli";

const runFile = promisify(execFile);

describe("parseCli", () => {
  it("starts the server when given no arguments", () => {
    expect(parseCli([])).toEqual({ kind: "serve" });
  });

  it("parses admin-invite with one address argument and rejects missing or extra arguments (S10)", () => {
    expect(parseCli(["admin-invite", "https://jukpo.example"])).toEqual({
      kind: "admin-invite",
      address: "https://jukpo.example",
    });
    expect(parseCli(["admin-invite"])).toEqual({ kind: "invalid", message: "Usage: admin-invite <http(s)-url>" });
    expect(parseCli(["admin-invite", "https://a", "extra"])).toEqual({
      kind: "invalid",
      message: "Usage: admin-invite <http(s)-url>",
    });
  });

  it("rejects unknown subcommands instead of starting the server", () => {
    expect(parseCli(["unknown"])).toEqual({ kind: "invalid", message: "Unknown command: unknown" });
    expect(parseCli(["--bad-flag", "1"])).toEqual({ kind: "invalid", message: "Unknown command: --bad-flag 1" });
  });

  it("exits non-zero on unknown subcommands without connecting to Postgres (S11)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "jukpo-server-cli-"));
    try {
      const outfile = path.join(dir, "index.js");
      await build({
        entryPoints: [path.resolve(import.meta.dirname, "index.ts")],
        bundle: true,
        platform: "node",
        format: "esm",
        outfile,
        banner: {
          js: "import { createRequire as bundleCreateRequire } from 'node:module'; const require = bundleCreateRequire(import.meta.url);",
        },
      });
      const result = await runFile(process.execPath, [outfile, "bogus-command"], {
        env: { ...process.env, PGHOST: "127.0.0.1", PGPORT: "1" },
      }).catch((error: { code?: number; stderr?: string }) => error);
      expect("code" in result ? result.code : 0).toBe(1);
      expect("stderr" in result ? result.stderr : "").toContain("Unknown command: bogus-command");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
