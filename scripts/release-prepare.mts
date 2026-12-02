/**
 * `npm run release:prepare <version>`: makes the files for a release and stops.
 * It sets package.json's version (the one source; package-lock.json follows)
 * and writes a section of CHANGELOG.md from the titles of the pull requests
 * merged into main since the last `v*` tag. It reads GitHub through the `gh`
 * CLI (read-only: `gh pr list`), never creates a tag, a release or a commit,
 * and never pushes: the owner reviews the diff and does those (CONTRIBUTING.md,
 * "Releasing"). Rules are in changelog.mts.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { insertSection, lastRelease, mergedSince, parseVersion, section, type MergedPr } from "./changelog.mts";

const run = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

/**
 * Tags are fetched first: a clone that lacks them would take every pull request as new. Fails if they cannot be
 * fetched.
 */
function lastTag(): { name: string; time: string } | null {
  try {
    run("git", ["fetch", "--tags", "--quiet", "origin"]);
  } catch {
    throw new Error("could not fetch the tags from origin; without them the changelog would list every pull request");
  }
  const name = lastRelease(run("git", ["tag", "--list", "v*"]).split("\n"));
  return name === null ? null : { name, time: run("git", ["log", "-1", "--format=%cI", name]) };
}

function setVersion(file: string, version: string): void {
  const json: { version?: string; packages?: Record<string, { version?: string }> } = JSON.parse(
    readFileSync(file, "utf8"),
  );
  json.version = version;
  if (json.packages?.[""]) json.packages[""].version = version;
  writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
}

function main(): void {
  const version = parseVersion(process.argv[2] ?? "");
  const tag = lastTag();
  const prs: MergedPr[] = JSON.parse(
    run("gh", [
      "pr",
      "list",
      "--state",
      "merged",
      "--base",
      "main",
      "--limit",
      "500",
      "--json",
      "number,title,mergedAt",
    ]),
  );
  const merged = mergedSince(prs, tag?.time ?? null);

  setVersion("package.json", version);
  setVersion("package-lock.json", version);
  let old: string | null = null;
  try {
    old = readFileSync("CHANGELOG.md", "utf8");
  } catch {
    // no changelog yet
  }
  writeFileSync(
    "CHANGELOG.md",
    insertSection(old, version, section(version, new Date().toISOString().slice(0, 10), merged)),
  );

  console.log(
    `Version ${version}; ${merged.length} merged pull request` +
      `${merged.length === 1 ? "" : "s"} since ${tag?.name ?? "the beginning"}.`,
  );
  console.log(
    "Review CHANGELOG.md, commit the two changes, merge, then tag (see " +
      "CONTRIBUTING.md, Releasing). Nothing was tagged or pushed.",
  );
}

try {
  main();
} catch (error) {
  console.error(`release:prepare: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
