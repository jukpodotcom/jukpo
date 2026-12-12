// Parses Server CLI arguments before opening Postgres or running migrations (S10, S11).
import { parseServerOrigin } from "./wire";

export type CliCommand =
  { kind: "serve" } | { kind: "admin-invite"; origin: string } | { kind: "invalid"; message: string };

export function parseCli(argv: readonly string[]): CliCommand {
  if (argv.length === 0) return { kind: "serve" };
  if (argv[0] === "admin-invite") {
    const address = argv[1];
    if (argv.length !== 2 || !address) {
      return { kind: "invalid", message: "Usage: admin-invite <http(s)-url>" };
    }
    const parsed = parseServerOrigin(address);
    return "refusal" in parsed
      ? { kind: "invalid", message: parsed.refusal }
      : { kind: "admin-invite", origin: parsed.origin };
  }
  return { kind: "invalid", message: `Unknown command: ${argv.join(" ")}` };
}
