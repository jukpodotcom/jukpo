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
        // Two targets: the first is asked as a choice (classify), the second typed (explain).
        targets: [
          {
            kind: "distinction",
            claim: `Tell key point ${n} from its neighbour.`,
            shows: [1],
            taughtBy: sentenceOf(n),
          },
          { kind: "mechanism", claim: `Say why key point ${n} holds.`, shows: [2], taughtBy: sentenceOf(n) },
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

/**
 * A question on key point `n`, the `i`-th written for it: a choice on even places and a typed answer on odd ones, of a
 * type that form carries. With no "slot" it is placed by nothing; tests add one.
 */
export function question(n: number, i: number, over: Record<string, unknown> = {}) {
  const types = ["classify", "explain", "classify", "diagnose", "classify", "decide"];
  const asks = types[i % types.length] ?? "classify";
  const base = { points: [`P${n}`], asks, case: caseOf(n, i), taughtBy: sentenceOf(n) };
  return i % 2 === 0
    ? { ...base, form: "tap", ...choose(n, `Practice ${n}.${i}: which is true?`), ...over }
    : { ...base, form: "typed", prompt: `Practice ${n}.${i}: explain it.`, reference: `Because of ${n}.`, ...over };
}

/** The forms each type is written in here: a choice for those a choice carries, else typed (or the form it needs). */
function formFor(asks: string, n: number, prompt: string): Record<string, unknown> {
  if (asks === "classify" || asks === "predict") return { form: "tap", ...choose(n, prompt) };
  if (asks === "perform")
    return { form: "tap", shape: "order", prompt, items: ["First step", "Second step", "Third step"] };
  if (asks === "write") return { form: "typed", language: "python", prompt, reference: `print(${n})` };
  return { form: "typed", prompt, reference: `Because of ${n}.` };
}

/** A slot as a request lists it: its label, its key point's number and its type. */
export interface Asked {
  readonly slot: string;
  readonly point: number;
  readonly asks: string;
}

/** The slots a bank or refill `request` lists. */
export const slotsIn = (request: string): Asked[] =>
  [...request.matchAll(/^(S\d+): P(\d+)\.T\d+ \(\w+\) (\w+)/gm)].map((m) => ({
    slot: m[1] ?? "",
    point: Number(m[2]),
    asks: m[3] ?? "",
  }));

/**
 * The first bank's slots for this file's lesson, as `firstSlots` names them: each key point's two targets, and a spare
 * on its first.
 */
export const FIRST: readonly Asked[] = [1, 2, 3].flatMap((n) => [
  { slot: `S${3 * n - 2}`, point: n, asks: "classify" },
  { slot: `S${3 * n - 1}`, point: n, asks: "explain" },
  { slot: `S${3 * n}`, point: n, asks: "critique" },
]);

/** One question for each slot, in the form its type is carried by; `tag` makes them this reply's own. */
export const forSlots = (slots: readonly Asked[], tag = ""): Record<string, unknown>[] =>
  slots.map((s, i) => ({
    slot: s.slot,
    case: caseOf(s.point, i, ` ${s.slot}${tag}`),
    taughtBy: sentenceOf(s.point),
    ...formFor(s.asks, s.point, `Practice ${s.slot}${tag}: which is true?`),
  }));

/**
 * Questions for slots S1 to S`count` without knowing which key point or type each is: for each, a choice naming each
 * key point's wrong answers and a typed answer, of which the reader keeps the first its slot's type and point allow.
 */
export const anySlots = (count: number, tag = ""): Record<string, unknown>[] =>
  Array.from({ length: count }, (_, k) => `S${k + 1}`).flatMap((slot) => [
    ...[1, 2, 3].map((n) => ({
      slot,
      case: `Case ${slot}${tag} for ${n}`,
      form: "tap",
      ...choose(n, `Practice ${slot}${tag} on ${n}: which is true?`),
    })),
    {
      slot,
      case: `Case ${slot}${tag} typed`,
      taughtBy: sentenceOf(1),
      form: "typed",
      prompt: `Practice ${slot}${tag}: explain it.`,
      reference: "Because of it.",
    },
  ]);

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

/** A tag that keeps a bank's cases off those its `request` says the idea used, as a model would. */
const again = (request: string): string => {
  const used = [...request.matchAll(/^- "Case /gm)].length;
  return used > 0 ? ` again ${used}` : "";
};

/** A fair version of each missed question a bank `request` labels (M1, …). */
const fairVersions = (request: string) =>
  [...request.matchAll(/^- (M\d+): /gm)].map((m, i) =>
    question(1, 8 + i, {
      prompt: `Fair ${m[1]}: which is true?`,
      replaces: m[1],
      case: caseOf(1, 8 + i, again(request)),
    }),
  );

/** The slots `request` lists, or this file's lesson's first slots when there is no request to read. */
const slotsOf = (request: string): readonly Asked[] => (request === "" ? FIRST : slotsIn(request));

/** More than a first bank asks for, as a model may write more: a transfer case for each key point too. */
export function bankReply(
  over: {
    questions?: Record<string, unknown>[];
    drop?: (q: Record<string, unknown>) => boolean;
    request?: string;
  } = {},
): string {
  const { drop } = over;
  const request = over.request ?? "";
  const questions: Record<string, unknown>[] = over.questions ?? [
    ...forSlots(slotsOf(request), again(request)),
    ...forSlots([{ slot: "S99", point: 1, asks: "explain" }], again(request)),
    ...[1, 2, 3].map((n) => transfer(n, { case: `a space station ${n}${again(request)}` })),
    whole(),
  ];
  return JSON.stringify({
    questions: [...(drop ? questions.filter((q) => !drop(q)) : questions), ...fairVersions(request)],
  });
}

/** A first bank reply, as the prompt asks for one: a question for each slot, no transfer case. */
export function firstBankReply(request = ""): string {
  return JSON.stringify({
    questions: [...forSlots(slotsOf(request), again(request)), whole(), ...fairVersions(request)],
  });
}

/** A refill for slots S1 to S`count` whatever they are, and key point `n`'s transfer case; `tag` makes it its own. */
export const refillReply = (n: number, count: number, withTransfer: boolean, tag = ""): string =>
  JSON.stringify({
    questions: [
      ...anySlots(count, tag),
      ...(withTransfer
        ? [transfer(n, { case: `the moon ${n}${tag}`, prompt: `Transfer ${n}${tag}: somewhere new.` })]
        : []),
    ],
  });

/** A refill reply with what the request's text asks: a question for each slot, and each transfer case asked for. */
export function refillAnswer(request: string, tag = ""): string {
  const transfers = [...request.matchAll(/^P(\d+): /gm)]
    .map((m) => Number(m[1]))
    .filter((n) => request.includes(`P${n} needs one transfer case.`));
  return JSON.stringify({
    questions: [
      ...forSlots(slotsIn(request), tag),
      ...transfers.map((n) =>
        transfer(n, { case: `the moon ${n}${tag}`, prompt: `Transfer ${n}${tag}: somewhere new.` }),
      ),
    ],
  });
}

export const points = (ids: KeyPointId[]) => ids.map((id, i) => ({ id, text: `Key point ${i + 1}` }));
