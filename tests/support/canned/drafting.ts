/**
 * The fake model's replies for drafting by kind: an area of ten ideas, an area with one idea the size test refuses and
 * its redraft, the big picture, an area the learner adds ("Leaf structure") and an idea the learner adds (any name;
 * "Everything about leaves" is refused by the size test every time). A learner's name comes back as given ("Leaf
 * structure"), or tidied: the area typed "leaf strucure" comes back as "Leaf structure", the idea typed "why leafs are
 * grene" as "Why leaves are green".
 */
import { IDEA_MARKER, OVERVIEW_MARKER, REDRAFT_MARKER } from "../../../src/core/drafting";

const idea = (title: string, extra: Record<string, unknown> = {}) => ({
  title,
  kind: "concept",
  afterThis: `Explain ${title.toLowerCase()}.`,
  sampleQuestion: `Why ${title.toLowerCase()}?`,
  keyPoints: ["A first point", "A second point"],
  buildsOn: [],
  ...extra,
});

/** One area of ten ideas: an area has as many ideas as it has, and stays one area. */
export const BIG_AREA = JSON.stringify({
  ideas: [
    "Outer membrane",
    "Inner membrane",
    "Thylakoid membrane",
    "Lumen",
    "Stroma",
    "Light capture site",
    "Electron chain site",
    "ATP making site",
    "Carbon fixing site",
    "Sugar exit",
  ].map((title, i, all) =>
    idea(title, {
      kind: "fact",
      afterThis: `Name what ${title.toLowerCase()} holds.`,
      buildsOn: i > 0 && i < 5 ? [all[i - 1]] : [],
    }),
  ),
});

/** Three ideas, one of them with five key points: refused, then redrafted by `REFUSED_REDRAFT`. */
export const REFUSED_FIRST = JSON.stringify({
  ideas: [
    idea("Light intensity"),
    idea("Carbon dioxide level"),
    idea("Everything at once", { keyPoints: ["1", "2", "3", "4", "5"] }),
  ],
});
export const REFUSED_REDRAFT = JSON.stringify({ ideas: [idea("Temperature", { replaces: "Everything at once" })] });

/** The ideas of the area a learner adds in the tests. */
export const LEAF_AREA = JSON.stringify({
  name: "Leaf structure",
  ideas: [
    idea("Leaf layers", { keyPoints: ["The epidermis covers the leaf", "The mesophyll holds the chloroplasts"] }),
    idea("Stomata", {
      keyPoints: ["They let gases in and out", "Guard cells open and close them"],
      buildsOn: ["Leaf layers"],
    }),
  ],
});
/** The same ideas, for the area named with typos: its name comes back tidied. */
export const TYPO_AREA = { typed: "leaf strucure", tidied: "Leaf structure", reply: LEAF_AREA };
/** An idea a learner adds: its key points, drafted. */
export const ADDED_IDEA = JSON.stringify({
  idea: {
    kind: "concept",
    afterThis: "Explain why most leaves look green.",
    sampleQuestion: "Why do most leaves look green?",
    keyPoints: ["Chlorophyll absorbs red and blue light", "Green light is reflected, so we see it"],
    buildsOn: ["Photosystem II"],
  },
});
/** The idea named with typos: its name comes back tidied. */
export const TYPO_IDEA = {
  typed: "why leafs are grene",
  tidied: "Why leaves are green",
  reply: JSON.stringify({ idea: { ...JSON.parse(ADDED_IDEA).idea, name: "Why leaves are green" } }),
};
const TOO_BIG = JSON.stringify({
  idea: {
    kind: "concept",
    afterThis: "Explain leaves.",
    sampleQuestion: "What is a leaf?",
    keyPoints: ["1", "2", "3", "4", "5"],
    buildsOn: [],
  },
});

/** About 300 words. */
export const OVERVIEW = Array.from(
  { length: 15 },
  (_, i) => `Plants turn light into food, and part ${i + 1} of the map shows how the stages hand over to each other.`,
).join(" ");

/** `pieces` cuts a reply into a stream. The redraft is listed before the areas: its prompt also names the area. */
export const DRAFTING_REPLIES = (pieces: (text: string, n?: number) => string[], delay: number) => [
  { when: REDRAFT_MARKER, reply: [REFUSED_REDRAFT] },
  { when: 'Area to open: "Chloroplast structure"', reply: pieces(BIG_AREA, 8), pieceDelayMs: delay },
  { when: 'Area to open: "Limiting factors"', reply: [REFUSED_FIRST] },
  { when: OVERVIEW_MARKER, reply: [OVERVIEW] },
  { when: 'Area to open: "Leaf structure"', reply: pieces(LEAF_AREA, 6), pieceDelayMs: delay },
  { when: `Area to open: "${TYPO_AREA.typed}"`, reply: pieces(TYPO_AREA.reply, 6), pieceDelayMs: delay },
  { when: `The learner's name for the idea: "Everything about leaves"`, reply: [TOO_BIG] },
  {
    when: `The learner's name for the idea: "${TYPO_IDEA.typed}"`,
    reply: pieces(TYPO_IDEA.reply, 8),
    pieceDelayMs: delay,
  },
  { when: IDEA_MARKER, reply: pieces(ADDED_IDEA, 8), pieceDelayMs: delay },
];
