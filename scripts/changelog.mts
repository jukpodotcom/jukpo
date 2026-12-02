/**
 * The rules of `npm run release:prepare`, with no git, no gh and no files, so
 * a test can read every one: what a version may be, how the next changelog
 * section is written from merged pull requests, and where it goes in
 * CHANGELOG.md. Hides the changelog's shape: callers hand in titles and get
 * the whole new file text back.
 */

export interface MergedPr {
  number: number;
  title: string;
  /** ISO time the pull request was merged. */
  mergedAt: string;
}

const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** The version without a leading "v" (people type either); throws if it is not x.y.z[-pre]. */
export function parseVersion(input: string): string {
  const version = input.replace(/^v/, "");
  if (!VERSION.test(version)) throw new Error(`"${input}" is not a version like 1.2.3 or 1.2.3-beta.1`);
  return version;
}

/**
 * The newest release tag (v1.2.3) among `tags`; pre-releases (v1.2.3-beta.1) are not releases, so they never start a
 * changelog section. Null if none.
 */
export function lastRelease(tags: readonly string[]): string | null {
  const key = (t: string): [number, number, number] => {
    const [major = 0, minor = 0, patch = 0] = t.slice(1).split(".").map(Number);
    return [major, minor, patch];
  };
  const releases = tags.filter((t) => /^v\d+\.\d+\.\d+$/.test(t));
  releases.sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
  });
  return releases[0] ?? null;
}

/** Pull requests merged after `since` (an ISO time; null is all of them), oldest first. */
export function mergedSince(prs: readonly MergedPr[], since: string | null): MergedPr[] {
  return prs
    .filter((pr) => since === null || Date.parse(pr.mergedAt) > Date.parse(since))
    .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt) || a.number - b.number);
}

/** One changelog section: a heading and a line per pull request. `date` is yyyy-mm-dd. */
export function section(version: string, date: string, prs: readonly MergedPr[]): string {
  const lines =
    prs.length === 0
      ? ["- No merged pull requests since the last release."]
      : prs.map((pr) => `- ${pr.title.trim()} (#${pr.number})`);
  return [`## ${version} - ${date}`, "", ...lines, ""].join("\n");
}

const HEADER = "# Changelog\n\nWhat changed in each release, from the titles of the merged pull requests.\n";

/**
 * The file with `next` first among the sections. A section for the same version is replaced, so running it twice is the
 * same as once.
 */
export function insertSection(file: string | null, version: string, next: string): string {
  const body = file && file.trim() !== "" ? file : HEADER;
  const at = body.search(/^## /m);
  const head = (at === -1 ? body : body.slice(0, at)).trimEnd();
  const sections =
    at === -1
      ? []
      : body
          .slice(at)
          .split(/^(?=## )/m)
          .filter((s) => !s.startsWith(`## ${version} `));
  return `${head}\n\n${[next, ...sections].map((s) => s.trimEnd() + "\n").join("\n")}`;
}
