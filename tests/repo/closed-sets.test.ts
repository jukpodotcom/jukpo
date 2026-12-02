/**
 * Proves each closed set of words the app decides once is spelled out only by the module that owns it: the Unsorted
 * area's id, the Space notebook's key and title, the lesson opener kinds, the idea kinds, the question types, the
 * marks, the tap shapes and those that pair options, what an answer counts as, where it was given and why it is
 * practice, the device drafts folder and the event envelope's version. Anywhere else in src a copy is a second place
 * one change would have to edit, so it imports the owner's constant instead. Test files may spell a value out to pin
 * it, and are not read.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every source file under `dir`, test files and the test scaffolding in core/testing (which pins values too) left out.
 */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return path.split("\\").join("/") === "src/core/testing" ? [] : sources(path);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

const OPENER = `["'](?:hook|problem|worked|take)["']`;
const KIND = `["'](?:fact|concept|procedure|viewpoint)["']`;
const TYPE = `["'](?:recall|apply|tellApart|spotError|transfer)["']`;
const MARK = `["'](?:gotIt|mostly|partly|notYet)["']`;
const PAIRING = `["'](?:match|sort|label)["']`;
const SHAPE = `["'](?:choose|order|match|spot|sort|label)["']`;
const COUNTS = `["'](?:cold|practice)["']`;
const VIA = `["'](?:lesson|sitting|free|knowIt)["']`;
const WHY = `["'](?:notFirstToday|notReady|seenRecently|guessing|notesOpen|afterRefresher|reAsk|inLesson)["']`;
/** A list or union of `n` or more of one set's words. */
const run = (word: string, n: number) => new RegExp(`(?:${word}\\s*[,|]\\s*){${n - 1}}${word}`);

const SETS: readonly { what: string; owner: string; patterns: readonly RegExp[] }[] = [
  { what: "the Unsorted area's id", owner: "src/core/record/replay.ts", patterns: [/["'`]unsorted["'`]/] },
  {
    what: "the Space notebook's key",
    owner: "src/core/notes/notes.ts",
    patterns: [
      /\b(?:note|current|key|ref)\s*[!=]==\s*["']space["']/,
      /\b(?:key|ref|note|current):\s*["']space["']/,
      /\b(?:get|show|open|row|noteIn|notePath|readNote|startNote)\((?:[^()]*,\s*)?["']space["']\s*[,)]/,
    ],
  },
  {
    what: "the Space notebook's title",
    owner: "src/core/notes/notes.ts",
    patterns: [/["'`>]\s*Space notebook\s*["'`<]/],
  },
  {
    what: "the lesson opener kinds",
    owner: "src/core/types.ts",
    // A list or union of them, or a chain of comparisons that spells them out one by one.
    patterns: [
      new RegExp(`(?:${OPENER}\\s*[,|]\\s*){3}${OPENER}`),
      new RegExp(`!==\\s*${OPENER}\\s*&&[^\\n]*!==\\s*${OPENER}`),
    ],
  },
  // A list or union of them, prose that names all four as words (`"fact", "concept", "procedure" or "viewpoint"`, each
  // with or without a gloss), or a template of them.
  {
    what: "the idea kinds",
    owner: "src/core/types.ts",
    patterns: [
      run(KIND, 4),
      /^(?=.*["']fact["'])(?=.*["']concept["'])(?=.*["']procedure["'])(?=.*["']viewpoint["'])/,
      /\bfact\|concept\|procedure\|viewpoint\b/,
    ],
  },
  // All five, in their order: a narrower list (the lesson's checks leave out transfer) is a set of its own. A prompt's
  // pipe-separated list of them, inside one string, is a copy too.
  {
    what: "the question types",
    owner: "src/core/types.ts",
    patterns: [
      new RegExp(`(?:${TYPE}\\s*[,|]\\s*){4}["']transfer["']`),
      /\brecall\|apply\|tellApart\|spotError\|transfer\b/,
    ],
  },
  { what: "the marks", owner: "src/core/types.ts", patterns: [run(MARK, 4)] },
  // A list or union of all six: the types, the event check and the readers share one.
  { what: "the tap shapes", owner: "src/core/types.ts", patterns: [run(SHAPE, 6)] },
  // A list or union of the three, or a chain of comparisons that names them one by one.
  {
    what: "the tap shapes that pair options",
    owner: "src/core/learning/taps.ts",
    patterns: [run(PAIRING, 3), new RegExp(`===\\s*${PAIRING}[^\\n]*===\\s*${PAIRING}[^\\n]*===\\s*${PAIRING}`)],
  },
  // A path or folder name in code; comments may name it, and the notes file's own "drafts" field is another word.
  {
    what: "the device drafts folder",
    owner: "src/core/device/device-files.ts",
    patterns: [/^(?!\s*(?:\*|\/\/)).*(?<!\[)["'`]drafts[/"'`]/],
  },
  // A list or union of the whole set: the types, the event check and the readers share one. A narrower one (the reasons
  // only a device knows, the places an answer without a sitting is given) is a set of its own.
  { what: "what an answer counts as", owner: "src/core/types.ts", patterns: [run(COUNTS, 2)] },
  { what: "where an answer was given", owner: "src/core/types.ts", patterns: [run(VIA, 4)] },
  { what: "why an answer is practice", owner: "src/core/types.ts", patterns: [run(WHY, 8)] },
  { what: "the event envelope's version", owner: "src/core/record/events.ts", patterns: [/\bv:\s*\d/] },
];

const files = sources("src").map((path) => ({ path: path.split("\\").join("/"), text: readFileSync(path, "utf8") }));

describe("a closed set is spelled out only by its owner", () => {
  it.each(SETS)("$what", ({ owner, patterns }) => {
    const copies = files
      .filter((f) => f.path !== owner)
      .flatMap((f) =>
        f.text
          .split("\n")
          .flatMap((line, i) => (patterns.some((p) => p.test(line)) ? [`${f.path}:${i + 1}: ${line.trim()}`] : [])),
      );
    expect(copies).toEqual([]);
  });

  it("reads the owners it names", () => {
    for (const { owner } of SETS)
      expect(
        files.some((f) => f.path === owner),
        owner,
      ).toBe(true);
  });
});
