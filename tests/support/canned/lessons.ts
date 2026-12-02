/**
 * The fake model's replies for lessons, banks and checks: one lesson for any idea seeded with three key points (P1 to
 * P3).
 */
import { BANK_MARKER, CHECK_MARKER, REFILL_MARKER, WHOLE_MARKER } from "../../../src/core/teaching";
import { bankReply, lessonReply, refillReply, whole } from "../../../src/core/teaching/fixtures";

const OPENERS = {
  fact: { kind: "hook", text: "A fact to wonder at." },
  concept: { kind: "problem", text: "Suppose this happens. What would you do?" },
  procedure: { kind: "worked", text: "Step one, step two." },
  viewpoint: { kind: "take", text: "What is your take?" },
} as const;

/**
 * Replies told apart by the markers in the prompts (and the kind in the lesson's message). `passes: false` makes the
 * check fail.
 */
export const LESSON_REPLIES = (options: { passes?: boolean } = {}) => [
  ...(Object.keys(OPENERS) as (keyof typeof OPENERS)[]).map((kind) => ({
    when: `Kind: ${kind}`,
    reply: [
      lessonReply({
        opener: OPENERS[kind],
        extra: kind === "procedure" ? { checklist: ["Do it once on your own", "Explain it to someone"] } : undefined,
      }),
    ],
  })),
  { when: BANK_MARKER, reply: [bankReply()] },
  { when: REFILL_MARKER, reply: [refillReply(1, 6, true)] },
  { when: WHOLE_MARKER, reply: [JSON.stringify({ questions: [whole({ prompt: "Use all three together." })] })] },
  {
    when: CHECK_MARKER,
    reply: [
      options.passes === false ? '{"ok": false, "points": ["P1"], "why": "A statement is wrong."}' : '{"ok": true}',
    ],
  },
];
