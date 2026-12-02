/**
 * The fake model's grading of typed answers: it agrees with every key point of every answer, quoting the first words
 * the learner typed.
 */
import { GRADE_MARKER } from "../../../src/core/grading";

/**
 * A reply for a batch of one answer on one key point (the idea page's e2e writes one answer at a time). The learner's
 * text starts with "Only the keys".
 */
export const GRADING_REPLIES = () => [
  {
    when: GRADE_MARKER,
    reply: [
      '{"answers":[{"answer":"A1","summary":"You ' +
        "said which keys " +
        'move.","points":{"P1":{"mark":"gotIt","quote":"Only ' +
        'the keys next to the new node move"}}}]}',
    ],
  },
];
