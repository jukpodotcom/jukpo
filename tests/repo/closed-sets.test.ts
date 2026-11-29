/**
 * Proves each closed set of words the app decides once is spelled out only by the module that owns it: the Unsorted area's
 * id, the Space notebook's key and title, and the lesson opener kinds. Anywhere else in src a copy is a second place one change
 * would have to edit, so it imports the owner's constant instead. Test files may spell a value out to pin it, and are not read.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every source file under `dir`, test files left out. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

const OPENER = `["'](?:hook|problem|worked|take)["']`;

const SETS: readonly { what: string; owner: string; patterns: readonly RegExp[]; left?: readonly string[] }[] = [
  {
    what: "the Unsorted area's id",
    owner: "src/core/record/replay.ts",
    patterns: [/["'`]unsorted["'`]/],
    // Not yet moved to `UNSORTED`: these modules are another change's to edit.
    left: ["src/core/record/record.ts", "src/core/record/space.ts"],
  },
  {
    what: "the Space notebook's key",
    owner: "src/core/notes/notes.ts",
    patterns: [/\b(?:note|current|key|ref)\s*[!=]==\s*["']space["']/, /\b(?:key|ref|note|current):\s*["']space["']/, /\b(?:get|show|open|row|noteIn|notePath|readNote|startNote)\((?:[^()]*,\s*)?["']space["']\s*[,)]/],
    left: ["src/core/record/record.ts", "src/core/record/space.ts"],
  },
  { what: "the Space notebook's title", owner: "src/core/notes/notes.ts", patterns: [/["'`>]\s*Space notebook\s*["'`<]/] },
  {
    what: "the lesson opener kinds",
    owner: "src/core/types.ts",
    // A list or union of them, or a chain of comparisons that spells them out one by one.
    patterns: [new RegExp(`(?:${OPENER}\\s*[,|]\\s*){3}${OPENER}`), new RegExp(`!==\\s*${OPENER}\\s*&&[^\\n]*!==\\s*${OPENER}`)],
  },
];

const files = sources("src").map((path) => ({ path: path.split("\\").join("/"), text: readFileSync(path, "utf8") }));

describe("a closed set is spelled out only by its owner", () => {
  it.each(SETS)("$what", ({ owner, patterns, left = [] }) => {
    const copies = files
      .filter((f) => f.path !== owner && !left.includes(f.path))
      .flatMap((f) => f.text.split("\n").flatMap((line, i) => (patterns.some((p) => p.test(line)) ? [`${f.path}:${i + 1}: ${line.trim()}`] : [])));
    expect(copies).toEqual([]);
  });

  it("reads the owners it names", () => {
    for (const { owner, left = [] } of SETS) for (const path of [owner, ...left]) expect(files.some((f) => f.path === path), path).toBe(true);
  });
});
