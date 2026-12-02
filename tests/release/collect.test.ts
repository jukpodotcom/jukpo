import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { releaseFiles } from "../../scripts/collect-release.mts";

let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "jukpo-collect-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (...paths: string[]) =>
  paths.forEach((p) => (mkdirSync(join(root, p, ".."), { recursive: true }), writeFileSync(join(root, p), "x")));
const ALL = [
  "J-linux.AppImage",
  "J-linux.deb",
  "J-mac.dmg",
  "J-mac.zip",
  "J-win.exe",
  "J-win.exe.blockmap",
  "latest.yml",
  "latest-mac.yml",
  "latest-linux.yml",
];

it("takes installers, blockmaps and update metadata, wherever the download put them, and leaves the rest", () => {
  put(...ALL.map((f) => `a/${f}`), "a/builder-debug.yml", "shots/packaged.png", "b/notes.txt");
  expect(releaseFiles(root).map((f) => basename(f))).toEqual([...ALL].sort());
});

it("fails when a system's update metadata is missing", () => {
  put(...ALL.filter((f) => f !== "latest-mac.yml"));
  expect(() => releaseFiles(root)).toThrow(/latest-mac/);
});

it("fails when an installer kind is missing, and when two files share a name", () => {
  put(...ALL.filter((f) => !f.endsWith(".deb")));
  expect(() => releaseFiles(root)).toThrow(/deb/);
  put("x/J-linux.deb", "y/J-linux.deb");
  expect(() => releaseFiles(root)).toThrow(/both called J-linux.deb/);
});
