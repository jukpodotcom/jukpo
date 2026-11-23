/** The fake model's replies for drafting by kind: an area too big for one (ten ideas as two areas), an area with one idea the size test refuses and its redraft, and the big picture. */
import { OVERVIEW_MARKER, REDRAFT_MARKER } from "../../../src/core";

const idea = (title: string, extra: Record<string, unknown> = {}) => ({ title, kind: "concept", afterThis: `Explain ${title.toLowerCase()}.`, sampleQuestion: `Why ${title.toLowerCase()}?`, keyPoints: ["A first point", "A second point"], buildsOn: [], ...extra });

/** Two sibling areas of five ideas each. */
export const BIG_AREA = JSON.stringify({
  areas: [
    { title: "Membranes", afterThis: "Say what the membranes do.", ideas: ["Outer membrane", "Inner membrane", "Thylakoid membrane", "Lumen", "Stroma"].map((title, i) => idea(title, { kind: "fact", afterThis: `Name what ${title.toLowerCase()} holds.`, buildsOn: i > 0 ? [["Outer membrane", "Inner membrane", "Thylakoid membrane", "Lumen"][i - 1]] : [] })) },
    { title: "Stages", afterThis: "Say where each stage happens.", ideas: ["Light capture site", "Electron chain site", "ATP making site", "Carbon fixing site", "Sugar exit"].map((title) => idea(title)) },
  ],
});

/** Three ideas, one of them with five key points: refused, then redrafted by `REFUSED_REDRAFT`. */
export const REFUSED_FIRST = JSON.stringify({ ideas: [idea("Light intensity"), idea("Carbon dioxide level"), idea("Everything at once", { keyPoints: ["1", "2", "3", "4", "5"] })] });
export const REFUSED_REDRAFT = JSON.stringify({ ideas: [idea("Temperature")] });

/** About 300 words. */
export const OVERVIEW = Array.from({ length: 15 }, (_, i) => `Plants turn light into food, and part ${i + 1} of the map shows how the stages hand over to each other.`).join(" ");

/** `pieces` cuts a reply into a stream. The redraft is listed before the areas: its prompt also names the area. */
export const L2_REPLIES = (pieces: (text: string, n?: number) => string[], delay: number) => [
  { when: REDRAFT_MARKER, reply: [REFUSED_REDRAFT] },
  { when: 'Area to open: "Chloroplast structure"', reply: pieces(BIG_AREA, 8), pieceDelayMs: delay },
  { when: 'Area to open: "Limiting factors"', reply: [REFUSED_FIRST] },
  { when: OVERVIEW_MARKER, reply: [OVERVIEW] },
];
