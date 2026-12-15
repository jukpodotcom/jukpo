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

  it("parses admin-invite with one http(s) URL; rejects missing, extra, or non-http(s) arguments (S10, S11)", () => {
    expect(parseCli(["admin-invite", "https://jukpo.example/path"])).toEqual({
      kind: "admin-invite",
      origin: "https://jukpo.example",
    });
    expect(parseCli(["admin-invite"])).toEqual({ kind: "invalid", message: "Usage: admin-invite <http(s)-url>" });
    expect(parseCli(["admin-invite", "https://a", "extra"])).toEqual({
      kind: "invalid",
      message: "Usage: admin-invite <http(s)-url>",
    });
    expect(parseCli(["admin-invite", "ftp://example.com"])).toEqual({
      kind: "invalid",
      message: '"ftp://example.com" is not an http or https address. Give the address Apps use to reach this Server.',
    });
  });

  it("rejects unknown subcommands instead of starting the server", () => {
    expect(parseCli(["unknown"])).toEqual({ kind: "invalid", message: "Unknown command: unknown" });
    expect(parseCli(["--bad-flag", "1"])).toEqual({ kind: "invalid", message: "Unknown command: --bad-flag 1" });
  });

  it("exits non-zero on unknown commands and bad admin-invite URLs without connecting to Postgres (S11)", async () => {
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
          js:
            "import { createRequire as bundleCreateRequire } from 'node:module'; " +
            "const require = bundleCreateRequire(import.meta.url);",
        },
      });
      const env = { ...process.env, PGHOST: "127.0.0.1", PGPORT: "1" };

      const bogus = await runFile(process.execPath, [outfile, "bogus-command"], { env }).catch(
        (error: { code?: number; stderr?: string }) => error,
      );
      expect("code" in bogus ? bogus.code : 0).toBe(1);
      expect("stderr" in bogus ? bogus.stderr : "").toContain("Unknown command: bogus-command");

      const badUrl = await runFile(process.execPath, [outfile, "admin-invite", "ftp://example.com"], { env }).catch(
        (error: { code?: number; stderr?: string }) => error,
      );
      expect("code" in badUrl ? badUrl.code : 0).toBe(1);
      expect("stderr" in badUrl ? badUrl.stderr : "").toContain("not an http or https address");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
