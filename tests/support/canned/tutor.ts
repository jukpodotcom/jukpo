/** The fake model's tutor: a fixed reply to "Explain it simpler" and another to "Ask anything". */
import { ASK_MARKER, COMPARE_MARKER, EXPLAIN_MARKER } from "../../../src/core";

export const TUTOR_EXPLAIN = "Think of a ring of lockers. A new key goes in the nearest free one.";
export const TUTOR_COMPARE = "You had the right part: one node moved. The lesson adds that only its neighbours give up keys.";
export const TUTOR_ASK = "Because only the neighbours of a new node have to give up keys.";

export const TUTOR_REPLIES = () => [
  { when: EXPLAIN_MARKER, reply: ["Think of a ring ", "of lockers. ", "A new key goes in the nearest free one."] },
  { when: COMPARE_MARKER, reply: ["You had the right part: one node moved. ", "The lesson adds that only its neighbours give up keys."] },
  { when: ASK_MARKER, reply: [TUTOR_ASK] },
];
