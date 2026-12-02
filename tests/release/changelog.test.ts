import { describe, expect, it } from "vitest";
import { insertSection, lastRelease, mergedSince, parseVersion, section } from "../../scripts/changelog.mts";

const pr = (number: number, title: string, mergedAt: string) => ({ number, title, mergedAt });

describe("the version", () => {
  it("is x.y.z with an optional pre-release, with or without a v", () => {
    expect(parseVersion("1.2.3")).toBe("1.2.3");
    expect(parseVersion("v1.2.3-beta.1")).toBe("1.2.3-beta.1");
    for (const bad of ["", "1.2", "v", "1.2.3.4", "latest", "1.2.3 ", "../1.0.0"])
      expect(() => parseVersion(bad)).toThrow(/not a version/);
  });
});

describe("what goes in a section", () => {
  const prs = [
    pr(5, "fix: b", "2026-02-02T00:00:00Z"),
    pr(3, "feat: a", "2026-01-02T00:00:00Z"),
    pr(1, "old", "2025-12-31T00:00:00Z"),
  ];
  it("is the pull requests merged after the last tag, oldest first", () => {
    expect(mergedSince(prs, "2026-01-01T00:00:00Z").map((p) => p.number)).toEqual([3, 5]);
    expect(mergedSince(prs, null).map((p) => p.number)).toEqual([1, 3, 5]);
  });
  it("is a heading and one line each, or a plain line when there are none", () => {
    expect(section("1.0.0", "2026-03-01", mergedSince(prs, "2026-01-01T00:00:00Z"))).toBe(
      "## 1.0.0 - 2026-03-01\n\n- feat: a (#3)\n- fix: b (#5)\n",
    );
    expect(section("1.0.0", "2026-03-01", [])).toContain("No merged pull requests");
  });
});

describe("the file", () => {
  it("is made with a header when there is none, and the newest section comes first", () => {
    const first = insertSection(
      null,
      "1.0.0",
      section("1.0.0", "2026-03-01", [pr(1, "feat: a", "2026-01-01T00:00:00Z")]),
    );
    expect(first.startsWith("# Changelog")).toBe(true);
    const second = insertSection(
      first,
      "1.1.0",
      section("1.1.0", "2026-04-01", [pr(2, "fix: b", "2026-03-05T00:00:00Z")]),
    );
    expect(second.indexOf("## 1.1.0")).toBeGreaterThan(second.indexOf("# Changelog"));
    expect(second.indexOf("## 1.1.0")).toBeLessThan(second.indexOf("## 1.0.0"));
    expect(second).toContain("- feat: a (#1)");
  });
  it("running it again for one version replaces that section and keeps the others", () => {
    const once = insertSection(
      null,
      "1.0.0",
      section("1.0.0", "2026-03-01", [pr(1, "feat: a", "2026-01-01T00:00:00Z")]),
    );
    const twice = insertSection(
      once,
      "1.0.0",
      section("1.0.0", "2026-03-02", [
        pr(1, "feat: a", "2026-01-01T00:00:00Z"),
        pr(2, "fix: b", "2026-01-02T00:00:00Z"),
      ]),
    );
    expect(twice.match(/^## 1\.0\.0/gm)).toHaveLength(1);
    expect(twice).toContain("2026-03-02");
    expect(twice).toContain("fix: b (#2)");
    expect(
      insertSection(
        twice,
        "1.0.0",
        section("1.0.0", "2026-03-02", [
          pr(1, "feat: a", "2026-01-01T00:00:00Z"),
          pr(2, "fix: b", "2026-01-02T00:00:00Z"),
        ]),
      ),
    ).toBe(twice);
  });
});

describe("the last release", () => {
  it("is the highest release tag by number, ignoring pre-releases and other tags", () => {
    expect(lastRelease(["v0.9.0", "v0.10.0", "v0.2.0", "v1.0.0-beta.1", "vnext", "", "nightly"])).toBe("v0.10.0");
    expect(lastRelease(["v1.0.0-rc.1"])).toBeNull();
    expect(lastRelease([""])).toBeNull();
  });
});
