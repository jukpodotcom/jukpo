/**
 * Test support: replies a model would give for an idea of three key points,
 * built so a test can break one rule at a time. Not used by the app.
 */
import type { KeyPointId } from "../ids";

export const CONTEXTS = ["a kitchen", "a bus ride", "a garden", "an office", "a hospital", "a school"];

/** The sentence card n (1 to 3) is taught by. */
const SENTENCES = [
  "Chlorophyll absorbs red and blue light best.",
  "Water molecules are split to replace lost electrons.",
  "Protons flow back through the enzyme to make ATP.",
];

export const sentenceOf = (n: number): string => SENTENCES[n - 1] ?? "";

export interface Changes {
  [path: string]: unknown;
}

const choose = (n: number, prompt = `Which is true of key point ${n}?`) => ({
  shape: "choose",
  prompt,
  options: [
    { text: `Right answer ${n}`, right: true },
    { text: `Wrong one ${n}a`, wrong: `P${n}.W1` },
    { text: `Wrong one ${n}b`, wrong: `P${n}.W2` },
  ],
  taughtBy: sentenceOf(n),
});

/** A card's text as a model writes it: a heading, then the paragraph that teaches `sentenceOf(n)`. */
export const cardText = (n: number): string => `### Key point ${n}\n\nCard ${n} begins. ${sentenceOf(n)} It ends.`;

/** A lesson reply for an idea of kind `concept` with 3 key points, one card each. */
export function lessonReply(
  over: { opener?: unknown; cards?: unknown; points?: unknown; extra?: Record<string, unknown> } = {},
): string {
  const cards = [1, 2, 3].map((n) => ({
    text: cardText(n),
    points: [`P${n}`],
    check: { ...choose(n), type: "recall" },
  }));
  const points = Object.fromEntries(
    [1, 2, 3].map((n) => [
      `P${n}`,
      {
        mustHaves: [`must ${n}a`, `must ${n}b`],
        wrongs: [
          { text: `wrong ${n}a`, why: `because ${n}a` },
          { text: `wrong ${n}b`, why: `because ${n}b` },
        ],
      },
    ]),
  );
  return JSON.stringify({
    opener: { kind: "problem", text: "Suppose this happens. What would you do?" },
    cards,
    points,
    ...over.extra,
    ...(over.opener !== undefined ? { opener: over.opener } : {}),
    ...(over.cards !== undefined ? { cards: over.cards } : {}),
    ...(over.points !== undefined ? { points: over.points } : {}),
  });
}

/** One question of a bank reply. */
export function question(n: number, i: number, over: Record<string, unknown> = {}) {
  const types = ["recall", "apply", "tellApart", "spotError", "recall", "apply"];
  const type = types[i % types.length] ?? "recall";
  const base = { points: [`P${n}`], type, context: CONTEXTS[i % CONTEXTS.length], taughtBy: sentenceOf(n) };
  return i % 2 === 0
    ? { ...base, form: "tap", ...choose(n, `Practice ${n}.${i}: which is true?`), ...over }
    : { ...base, form: "typed", prompt: `Practice ${n}.${i}: explain it.`, reference: `Because of ${n}.`, ...over };
}

export const transfer = (n: number, over: Record<string, unknown> = {}) => ({
  points: [`P${n}`],
  type: "transfer",
  context: `a space station ${n}`,
  form: "typed",
  prompt: `Transfer ${n}: use it somewhere new.`,
  reference: `Use ${n}.`,
  taughtBy: sentenceOf(n),
  ...over,
});

export const whole = (over: Record<string, unknown> = {}) => ({
  points: ["P1", "P2", "P3"],
  type: "apply",
  form: "typed",
  prompt: "Whole: use all three together.",
  reference: "All three.",
  taughtBy: sentenceOf(1),
  ...over,
});

/**
 * A full bank reply, more than a first bank asks for (a model may write more): 6 practice and a transfer per key point,
 * and one whole-idea question.
 */
export function bankReply(
  over: {
    questions?: Record<string, unknown>[];
    drop?: (q: Record<string, unknown>) => boolean;
    request?: string;
  } = {},
): string {
  const { drop } = over;
  const questions: Record<string, unknown>[] = over.questions ?? [
    ...[1, 2, 3].flatMap((n) => [...Array.from({ length: 6 }, (_, i) => question(n, i)), transfer(n)]),
    whole(),
  ];
  return JSON.stringify({
    questions: [...(drop ? questions.filter((q) => !drop(q)) : questions), ...fairVersions(over.request ?? "")],
  });
}

/**
 * A fair version of each missed question a bank `request` labels (M1, …), on the first key point, as a model answers
 * it.
 */
const fairVersions = (request: string) =>
  [...request.matchAll(/^- (M\d+): /gm)].map((m, i) =>
    question(1, 8 + i, { prompt: `Fair ${m[1]}: which is true?`, replaces: m[1] }),
  );

/**
 * A first bank reply, as the prompt asks for one: `practice` per key point (a tap and a typed, of different types), no
 * transfer
 * case, and the whole-idea question; with the `request` it answers, a fair version of each missed question it labels.
 */
export function firstBankReply(practice = 2, request = ""): string {
  return JSON.stringify({
    questions: [
      ...[1, 2, 3].flatMap((n) => Array.from({ length: practice }, (_, i) => question(n, i))),
      whole(),
      ...fairVersions(request),
    ],
  });
}

/** A refill reply; `tag` makes each reply's questions its own, as a model's would be. */
export const refillReply = (n: number, practice: number, withTransfer: boolean, tag = ""): string =>
  JSON.stringify({
    questions: [
      ...Array.from({ length: practice }, (_, i) =>
        question(n, i + 14, { prompt: `Refill ${n}.${i}${tag}: which is true?` }),
      ),
      ...(withTransfer
        ? [transfer(n, { context: `the moon ${n}${tag}`, prompt: `Transfer ${n}${tag}: somewhere new.` })]
        : []),
    ],
  });

/**
 * A refill reply with what a refill request's text asks for each key point it labels (P1, P2, …), as a model would
 * answer it.
 */
export function refillAnswer(request: string, tag = ""): string {
  const asked = [...request.matchAll(/P(\d+) needs (\d+) practice questions?( and one transfer question)?/g)];
  return JSON.stringify({
    questions: asked.flatMap((m) => {
      const reply: { questions: unknown[] } = JSON.parse(
        refillReply(Number(m[1]), Number(m[2]), m[3] !== undefined, tag),
      );
      return reply.questions;
    }),
  });
}

export const points = (ids: KeyPointId[]) => ids.map((id, i) => ({ id, text: `Key point ${i + 1}` }));
