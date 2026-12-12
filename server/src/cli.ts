// Parses Server CLI arguments before opening Postgres or running migrations.

export type CliCommand = { kind: "serve" } | { kind: "invalid"; message: string };

export function parseCli(argv: readonly string[]): CliCommand {
  if (argv.length === 0) return { kind: "serve" };
  return { kind: "invalid", message: `Unknown command: ${argv.join(" ")}` };
}
