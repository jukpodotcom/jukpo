/**
 * The fake model's plans for splits: an idea of five key points as two, an area as two, a Space of sixteen areas as
 * two. Labelled, so the same replies fit any seeded Space.
 */
import { AREA_SPLIT_MARKER, IDEA_SPLIT_MARKER, SPACE_SPLIT_MARKER } from "../../../src/core/drafting";

export const IDEA_PLAN = JSON.stringify({
  ideas: [
    { title: "Ionic bonds", kind: "concept", afterThis: "Explain how ions hold together.", points: ["P1", "P2"] },
    {
      title: "Covalent bonds",
      kind: "concept",
      afterThis: "Explain how atoms share electrons.",
      points: ["P3", "P4", "P5"],
    },
  ],
});
const labels = (prefix: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);
export const AREA_PLAN = JSON.stringify({
  areas: [
    { title: "First half", afterThis: "Say the first half.", ideas: labels("I", 1, 5) },
    { title: "Second half", afterThis: "Say the second half.", ideas: labels("I", 6, 10) },
  ],
});
export const SPACE_PLAN = JSON.stringify({
  spaces: [
    { title: "Organic", areas: labels("A", 1, 8) },
    { title: "Inorganic", areas: labels("A", 9, 16) },
  ],
});

export const SPLIT_REPLIES = [
  { when: IDEA_SPLIT_MARKER, reply: [IDEA_PLAN] },
  { when: AREA_SPLIT_MARKER, reply: [AREA_PLAN] },
  { when: SPACE_SPLIT_MARKER, reply: [SPACE_PLAN] },
];
