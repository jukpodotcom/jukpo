/** Test support, not used by the app: model replies for an idea of three key points, one rule broken at a time. */
import type { KeyPointId } from "../ids";

export const CONTEXTS = ["a kitchen", "a bus ride", "a garden", "an office", "a hospital", "a school"];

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

export const cardText = (n: number): string => `### Key point ${n}\n\nCard ${n} begins. ${sentenceOf(n)} It ends.`;

export function lessonReply(
  over: { opener?: unknown; cards?: unknown; points?: unknown; extra?: Record<string, unknown> } = {},
): string {
  const cards = [1, 2, 3].map((n) => ({
    text: cardText(n),
    points: [`P${n}`],
    check: { ...choose(n), asks: "classify" },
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

/** A case of its own for each question, set in one of the Space's contexts. */
export const caseOf = (n: number, i: number, tag = ""): string =>
  `Case ${n}.${i}${tag}, in ${CONTEXTS[i % CONTEXTS.length] ?? "a kitchen"}`;

export function question(n: number, i: number, over: Record<string, unknown> = {}) {
  // A choice on even places and a typed answer on odd ones, each of a type that form carries.
  const types = ["classify", "explain", "classify", "diagnose", "classify", "decide"];
  const asks = types[i % types.length] ?? "classify";
  const base = { points: [`P${n}`], asks, case: caseOf(n, i), taughtBy: sentenceOf(n) };
  return i % 2 === 0
    ? { ...base, form: "tap", ...choose(n, `Practice ${n}.${i}: which is true?`), ...over }
    : { ...base, form: "typed", prompt: `Practice ${n}.${i}: explain it.`, reference: `Because of ${n}.`, ...over };
}

export const transfer = (n: number, over: Record<string, unknown> = {}) => ({
  points: [`P${n}`],
  asks: "transfer",
  case: `a space station ${n}`,
  form: "typed",
  prompt: `Transfer ${n}: use it somewhere new.`,
  reference: `Use ${n}.`,
  taughtBy: sentenceOf(n),
  ...over,
});

export const whole = (over: Record<string, unknown> = {}) => ({
  points: ["P1", "P2", "P3"],
  asks: "whole",
  form: "typed",
  prompt: "Whole: use all three together.",
  reference: "All three.",
  taughtBy: sentenceOf(1),
  ...over,
});

/** More than a first bank asks for, as a model may write more. */
export function bankReply(
  over: {
    questions?: Record<string, unknown>[];
    drop?: (q: Record<string, unknown>) => boolean;
    request?: string;
  } = {},
): string {
  const { drop } = over;
  const questions: Record<string, unknown>[] = over.questions ?? [
    ...[1, 2, 3].flatMap((n) => [
      ...Array.from({ length: 6 }, (_, i) => asked(n, i, over.request ?? "")),
      transfer(n, { case: `a space station ${n}${again(over.request ?? "")}` }),
    ]),
    whole(),
  ];
  return JSON.stringify({
    questions: [...(drop ? questions.filter((q) => !drop(q)) : questions), ...fairVersions(over.request ?? "")],
  });
}

/** A fair version of each missed question a bank `request` labels (M1, …). */
const fairVersions = (request: string) =>
  [...request.matchAll(/^- (M\d+): /gm)].map((m, i) =>
    question(1, 8 + i, {
      prompt: `Fair ${m[1]}: which is true?`,
      replaces: m[1],
      case: caseOf(1, 8 + i, again(request)),
    }),
  );

/** A tag that keeps a bank's cases off those its `request` says the idea used, as a model would. */
const again = (request: string): string => {
  const used = [...request.matchAll(/^- "Case /gm)].length;
  return used > 0 ? ` again ${used}` : "";
};
const asked = (n: number, i: number, request: string) => question(n, i, { case: caseOf(n, i, again(request)) });

/** A first bank reply, as the prompt asks for one: no transfer case. */
export function firstBankReply(practice = 2, request = ""): string {
  return JSON.stringify({
    questions: [
      ...[1, 2, 3].flatMap((n) => Array.from({ length: practice }, (_, i) => asked(n, i, request))),
      whole(),
      ...fairVersions(request),
    ],
  });
}

/** `tag` makes each reply's questions its own, as a model's would be. */
export const refillReply = (n: number, practice: number, withTransfer: boolean, tag = ""): string =>
  JSON.stringify({
    questions: [
      ...Array.from({ length: practice }, (_, i) =>
        question(n, i + 14, { prompt: `Refill ${n}.${i}${tag}: which is true?`, case: caseOf(n, i + 14, tag) }),
      ),
      ...(withTransfer
        ? [transfer(n, { case: `the moon ${n}${tag}`, prompt: `Transfer ${n}${tag}: somewhere new.` })]
        : []),
    ],
  });

/** A refill reply with what the request's text asks for each key point it labels. */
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
