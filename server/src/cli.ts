// Parses Server CLI arguments before opening Postgres or running migrations (S10, S11).

export type CliCommand =
  { kind: "serve" } | { kind: "admin-invite"; address: string } | { kind: "invalid"; message: string };

export function parseCli(argv: readonly string[]): CliCommand {
  if (argv.length === 0) return { kind: "serve" };
  if (argv[0] === "admin-invite") {
    const address = argv[1];
    if (argv.length !== 2 || !address) {
      return { kind: "invalid", message: "Usage: admin-invite <http(s)-url>" };
    }
    return { kind: "admin-invite", address };
  }
  return { kind: "invalid", message: `Unknown command: ${argv.join(" ")}` };
}
