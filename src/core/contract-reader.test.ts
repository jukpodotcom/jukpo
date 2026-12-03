/**
 * The request and the reply's reader must agree: for each task whose reply is read by code, a reply built from what the
 * task's contract asks for (its shape) is accepted by the reader, and a reply that breaks one limit the contract states
 * is refused, or trimmed, as the reader documents. Each limit names the words of the contract that state it, so a
 * change to the contract's number fails here until the reader and this table are looked at together. No model is
 * called: the replies are written by hand.
 */
import { describe, expect, it } from "vitest";
import { iconShortlist } from "./look/style";
import { TASKS } from "./tasks";
import type { TaskId } from "./models/tasks";
import { tid } from "./testing/testkit";
import { readSpaceReply } from "./drafting/space";
import { finishIdeas, readIdeasDraft, screenIdeas, screenReplacements } from "./drafting/ideas";
import { screenIdea } from "./drafting/idea";
import { readOverview } from "./drafting/overview";
import { readBridgeDrafts } from "./drafting/bridges";
import { readAreaSplit, readIdeaSplit, readSpaceSplit } from "./drafting/splits";
import { readLesson, type LessonInput } from "./teaching/lesson";
import { Refusal } from "./models/models";
import { readCheck } from "./teaching/check";
import { readBank, readRefill, readWhole, type BankInput, type RefillInput, type WholeInput } from "./teaching/bank";
import type { Slot } from "./learning/bank";
import { readGrades, type GradeAsk } from "./grading/grade";
import {
  CONTEXTS,
  bankReply,
  cardText,
  firstBankReply,
  lessonReply,
  question,
  refillReply,
  sentenceOf,
  transfer,
  whole,
} from "./teaching/fixtures";
import type { IdeaRef } from "./drafting/shortlist";

const icons = await iconShortlist();

const json = JSON.stringify;
const words = (n: number, word = "word") => Array.from({ length: n }, () => word).join(" ");

/**
 * What a reader does with a reply that breaks a limit: refuses it (a sentence), or gives this (a function that checks
 * it).
 */
type Becomes = "refused" | ((got: never) => void);
interface Limit {
  /** The words of the contract that state the limit. */
  readonly says: string;
  readonly reply: string;
  readonly becomes: Becomes;
}
interface Row {
  readonly task: TaskId;
  readonly read: (reply: string) => unknown;
  /** A reply built from the contract: what it asks for and nothing it forbids. */
  readonly ok: string;
  readonly okIs: (got: never) => void;
  readonly limits: readonly Limit[];
}

// ---- drafting ----------------------------------------------------------------------------------------------------

const contexts = (n: number) => Array.from({ length: n }, (_, i) => `a setting ${i + 1}`);
const plan = (over: Record<string, unknown> = {}) =>
  json({
    title: "Photosynthesis",
    hue: 130,
    areas: [{ title: "Light reactions", afterThis: "Explain how light becomes chemical energy." }],
    contexts: contexts(6),
    ...over,
  });
const ask = (choices: string[]) => json({ ask: { question: "Which part first?", choices } });
const planOf = (got: { kind: string; draft: unknown }) =>
  got.draft as { areas: unknown[]; contexts: unknown[]; hue: number | null; icon?: string | null };

const idea = (title: string, over: Record<string, unknown> = {}) => ({
  title,
  kind: "concept",
  afterThis: "Explain how it works.",
  sampleQuestion: "How does it work?",
  keyPoints: ["one", "two", "three"],
  buildsOn: [],
  ...over,
});
const ideas = (...items: unknown[]) => json({ ideas: items });

const ref = (n: number): IdeaRef => ({
  id: tid("i", n),
  title: `Idea ${n}`,
  area: "A",
  areaId: "unsorted",
  space: tid("s", n),
  spaceTitle: `Space ${n}`,
  afterThis: "",
  keyPoints: [],
});
const offered = [1, 2, 3, 4, 5, 6].map((n) => ({ a: ref(n), b: ref(n + 10), score: 1 }));
const bridge = (n: number) => ({ pair: `p${n}`, sentence: `Idea ${n} and idea ${n + 10} work by the same rule.` });

const splitIdea = {
  title: "T",
  kind: "concept" as const,
  afterThis: "Say it.",
  points: ["a", "b", "c", "d"],
  why: "points" as const,
};
const part = (extra: Record<string, unknown>) => ({ title: "T", ...extra });
const splitOf = (key: string, label: string, groups: number[][]) =>
  json({
    [key]: groups.map((g) =>
      part({
        afterThis: "Say it.",
        kind: "fact",
        [label]: g.map((n) => `${label === "points" ? "P" : label === "ideas" ? "I" : "A"}${n}`),
      }),
    ),
  });
const areaIn = { space: "S", title: "A", ideas: ["a", "b", "c", "d"] };
const spaceIn = { title: "S", areas: ["a", "b", "c", "d"].map((title) => ({ title, ideas: [] })) };

// ---- teaching ----------------------------------------------------------------------------------------------------

const K = [tid("k", 1), tid("k", 2), tid("k", 3)];
const points = K.map((id, i) => ({ id, text: `Key point ${i + 1}` }));
const lessonIn = (kind: LessonInput["idea"]["kind"] = "concept"): LessonInput => ({
  space: { title: "S", kind: "knowledge" },
  idea: { title: "Idea", kind, afterThis: "Do it." },
  points,
});
const lessonParts = () =>
  JSON.parse(lessonReply()) as {
    cards: { text: string; points: string[]; check?: Record<string, unknown>; checks?: Record<string, unknown>[] }[];
    points: Record<string, { mustHaves: string[]; wrongs: unknown[] }>;
  };
const lessonWith = (change: (r: ReturnType<typeof lessonParts>) => void) => {
  const r = lessonParts();
  change(r);
  return json({ opener: { kind: "problem", text: "Suppose this happens. What would you do?" }, ...r });
};
const lesson = { opener: "Opener.", cards: [1, 2, 3].map(cardText) };
const bankPoints = K.map((id, i) => ({
  id,
  text: `Key point ${i + 1}`,
  mustHaves: ["m"],
  wrongs: [
    { text: "w1", why: "y1" },
    { text: "w2", why: "y2" },
  ],
  targets: [
    { kind: "distinction" as const, claim: "Tell it apart.", shows: [0], guards: 1 },
    { kind: "mechanism" as const, claim: "Say why.", shows: [0] },
  ],
}));
/** Each key point's slots: a choice on its first target, then a typed answer on its second, and on. */
const slotsOf = (n: number): Slot[] =>
  Array.from({ length: n }, (_, i) => ({ target: i % 2, asks: i % 2 === 0 ? "classify" : "explain" }));
/** A first bank's slots, as `firstSlots` asks them: both targets, and a spare on the first. */
const FIRST_SLOTS: Slot[] = [
  { target: 0, asks: "classify" },
  { target: 1, asks: "explain" },
  { target: 0, asks: "critique" },
];
/** The `i`-th question of key point `n` (from 1), for its slot in `bankIn`. */
const slotted = (n: number, i: number, over: Record<string, unknown> = {}) =>
  question(n, i, { slot: `S${3 * (n - 1) + i + 1}`, ...over });
const facts = {
  space: { title: "S", contexts: CONTEXTS },
  idea: { title: "Idea", kind: "concept" as const, afterThis: "Do it." },
  lesson,
};
const bankIn: BankInput = { ...facts, points: bankPoints.map((p) => ({ ...p, slots: FIRST_SLOTS })) };
const wholeIn: WholeInput = { ...facts, points: bankPoints, have: { prompts: [], cases: [] } };
const refillIn = (practice: number, transferToo: boolean): RefillInput => ({
  ...facts,
  points: [{ point: bankPoints[0]!, need: { slots: slotsOf(practice), transfer: transferToo }, have: { prompts: [] } }],
  others: ["Key point 2"],
  cases: [],
});
const questions = (...q: unknown[]) => json({ questions: q });
type Counted = { questions: { keyPoints: unknown[]; asks: string }[] };
const counts = (got: Counted) =>
  got.questions.map((q) => (q.asks === "transfer" ? "T" : q.keyPoints.length > 1 ? "W" : "p")).join("");

// ---- grading -----------------------------------------------------------------------------------------------------

const gradeAsk: GradeAsk = {
  attempt: tid("e", 1),
  question: "Q?",
  reference: "r",
  answer: "my words",
  points: [
    { id: K[0]!, text: "one", mustHaves: ["m"] },
    { id: K[1]!, text: "two", mustHaves: ["m"] },
  ],
};
const graded = (answers: unknown[]) => json({ answers });
const one = (points: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  answer: "A1",
  summary: "Mostly there.",
  points,
  ...extra,
});
const marks = {
  P1: { mark: "gotIt", quote: "my words" },
  P2: { mark: "notYet", missing: "Not mentioned", tip: "Look at the second point again." },
};

const fenced = (text: string) => `\`\`\`markdown\n${text}\n\`\`\``;

const ROWS: readonly Row[] = [
  {
    task: "space.create",
    read: (t) => readSpaceReply(t, icons, "plants", true),
    ok: plan(),
    okIs: (got: { kind: string; draft: unknown }) =>
      expect(planOf(got)).toMatchObject({ hue: 130, areas: [{ title: "Light reactions" }], contexts: contexts(6) }),
    limits: [
      { says: "at least one", reply: plan({ areas: [] }), becomes: "refused" },
      {
        says: "differs from the others and from the Space's",
        reply: plan({ areas: [{ title: "photosynthesis", afterThis: "Explain it." }] }),
        becomes: "refused",
      },
      { says: "6 to 10", reply: plan({ contexts: contexts(5) }), becomes: "refused" },
      {
        says: "6 to 10",
        reply: plan({ contexts: contexts(14) }),
        becomes: (got: { kind: string; draft: unknown }) => expect(planOf(got).contexts).toHaveLength(10),
      },
      {
        says: "Never invent a name",
        reply: plan({ icon: "no-such-icon" }),
        becomes: (got: { kind: string; draft: unknown }) => expect(planOf(got).icon ?? null).toBeNull(),
      },
      {
        says: "is ignored and the app picks a colour",
        reply: plan({ hue: 1000 }),
        becomes: (got: { kind: string; draft: unknown }) => expect(planOf(got).hue).toBeNull(),
      },
      { says: "2 to 4 choices", reply: ask(["Organic chemistry"]), becomes: "refused" },
      {
        says: "2 to 4 choices",
        reply: ask(["A", "B", "C", "D", "E", "F"]),
        becomes: (got: { kind: string; ask: { choices: string[] } }) =>
          expect(got.ask.choices).toEqual(["A", "B", "C", "D"]),
      },
      { says: "none the words they typed", reply: ask(["plants", "Botany"]), becomes: "refused" },
    ],
  },
  {
    task: "area.open",
    read: (t) => readIdeasDraft(t, ["Known idea"]),
    ok: ideas(idea("First idea"), idea("Second idea", { buildsOn: ["First idea", "Known idea"] })),
    okIs: (got: { ideas: { title: string; buildsOn: string[] }[] }) =>
      expect(got.ideas).toMatchObject([
        { title: "First idea" },
        { title: "Second idea", buildsOn: ["First idea", "Known idea"] },
      ]),
    limits: [
      { says: "2 to 4 key points", reply: ideas(idea("A", { keyPoints: ["only"] })), becomes: "refused" },
      {
        says: "2 to 4 key points",
        reply: ideas(idea("A", { keyPoints: ["1", "2", "3", "4", "5"] })),
        becomes: "refused",
      },
      {
        says: "exactly three",
        reply: ideas(idea("A", { kind: "viewpoint", keyPoints: ["1", "2", "3", "4"] })),
        becomes: "refused",
      },
      { says: "exactly one of", reply: ideas(idea("A", { kind: "topic" })), becomes: "refused" },
      {
        says: "Do not join two skills with",
        reply: ideas(idea("A", { afterThis: "Explain the rule and apply the rule to a case." })),
        becomes: "refused",
      },
      { says: '"sampleQuestion"', reply: ideas(idea("A", { sampleQuestion: "" })), becomes: "refused" },
      {
        says: "earlier ones in your list",
        reply: ideas(idea("A", { buildsOn: ["B"] }), idea("B")),
        becomes: (got: { ideas: { title: string; buildsOn: string[] }[] }) =>
          expect(got.ideas[0]!.buildsOn).toEqual([]),
      },
      {
        says: "at most 8",
        reply: json({
          ideas: Array.from({ length: 10 }, (_, n) => idea(`New ${n}`)),
          backlinks: Array.from({ length: 10 }, (_, n) => ({ from: `Old ${n}`, to: `New ${n}` })),
        }),
        becomes: (got: { backlinks: unknown[] }) => expect(got.backlinks.length).toBeLessThanOrEqual(8),
      },
      {
        says: "different from every idea the Space already has",
        reply: ideas(idea("known  IDEA"), idea("B")),
        becomes: (got: { ideas: { title: string }[] }) => expect(got.ideas.map((i) => i.title)).toEqual(["B"]),
      },
    ],
  },
  {
    task: "area.redraft",
    read: (t) => screenReplacements(t, ["Known idea"]),
    ok: ideas(idea("Half one"), idea("Half two")),
    okIs: (got: { item: { title: string }; reasons: string[] }[]) =>
      expect(got.map((r) => r.item.title)).toEqual(["Half one", "Half two"]),
    limits: [
      {
        says: "pass the size test",
        reply: ideas(idea("Half one"), idea("Too big", { keyPoints: ["1", "2", "3", "4", "5"] })),
        becomes: (got: { item: { title: string } }[]) => expect(got.map((r) => r.item.title)).toEqual(["Half one"]),
      },
      {
        says: 'no "backlinks"',
        reply: json({ ideas: [idea("Half one")], backlinks: [{ from: "Old", to: "Half one" }] }),
        becomes: (got: unknown[]) => expect(got).toHaveLength(1),
      },
      {
        says: "different from every idea the Space already has",
        reply: ideas(idea("Half one"), idea("Known idea")),
        becomes: (got: { item: { title: string } }[]) => expect(got.map((r) => r.item.title)).toEqual(["Half one"]),
      },
    ],
  },
  {
    task: "idea.draft",
    // A draft the size test refuses is a refusal (the caller asks once more, then fails).
    read: (t) => {
      const got = screenIdea(t, { title: "Named by the learner", known: ["Known idea"] });
      return got instanceof Refusal ? got : "refused" in got ? got.refused.join("; ") : got.draft;
    },
    ok: json({ idea: { ...idea("ignored"), buildsOn: ["Known idea"] } }),
    okIs: (got: { title: string; buildsOn: string[] }) =>
      expect(got).toMatchObject({ title: "Named by the learner", buildsOn: ["Known idea"] }),
    limits: [
      { says: "2 to 4 key points", reply: json({ idea: idea("A", { keyPoints: ["only"] }) }), becomes: "refused" },
      {
        says: "2 to 4 key points",
        reply: json({ idea: idea("A", { keyPoints: ["1", "2", "3", "4", "5"] }) }),
        becomes: "refused",
      },
      {
        says: "exactly three",
        reply: json({ idea: idea("A", { kind: "viewpoint", keyPoints: ["1", "2", "3", "4"] }) }),
        becomes: "refused",
      },
      { says: "exactly one of", reply: json({ idea: idea("A", { kind: "topic" }) }), becomes: "refused" },
      {
        says: "Do not join two skills with",
        reply: json({ idea: idea("A", { afterThis: "Explain the rule and apply the rule to a case." }) }),
        becomes: "refused",
      },
      { says: '"sampleQuestion"', reply: json({ idea: idea("A", { sampleQuestion: "" }) }), becomes: "refused" },
      {
        says: "never reworded",
        reply: json({ idea: idea("A", { name: "A new name" }) }),
        becomes: (got: { title: string }) => expect(got.title).toBe("Named by the learner"),
      },
      {
        says: "spelling, capitals and spacing fixed",
        reply: json({ idea: idea("A", { name: "Named by the lerner" }) }),
        becomes: (got: { title: string }) => expect(got.title).toBe("Named by the lerner"),
      },
      {
        says: "the Space already has",
        reply: json({ idea: idea("A", { buildsOn: ["Unknown", "Named by the learner"] }) }),
        becomes: (got: { buildsOn: string[] }) => expect(got.buildsOn).toEqual([]),
      },
    ],
  },
  {
    task: "space.overview",
    read: readOverview,
    ok: words(300),
    okIs: (got: { markdown: string }) => expect(got.markdown).toBe(words(300)),
    limits: [
      {
        says: "aim for 250 to 400 words",
        reply: words(300),
        becomes: (got: { markdown: string }) => expect(got.markdown).toBe(words(300)),
      },
      { says: "accepts 150 to 500 words", reply: words(149), becomes: "refused" },
      { says: "accepts 150 to 500 words", reply: words(501), becomes: "refused" },
      {
        says: "accepts 150 to 500 words",
        reply: words(150),
        becomes: (got: { markdown: string }) => expect(got.markdown).toBe(words(150)),
      },
      {
        says: "accepts 150 to 500 words",
        reply: words(500),
        becomes: (got: { markdown: string }) => expect(got.markdown).toBe(words(500)),
      },
      {
        says: "Do not wrap the whole reply in a code fence",
        reply: fenced(words(300)),
        becomes: (got: { markdown: string }) => expect(got.markdown).toBe(words(300)),
      },
    ],
  },
  {
    task: "bridge.suggest",
    read: (t) => readBridgeDrafts(t, offered),
    ok: json({ bridges: [bridge(2), bridge(1)] }),
    okIs: (got: { sentence: string }[]) => expect(got).toHaveLength(2),
    limits: [
      {
        says: 'Use {"bridges": []} when none is connected',
        reply: json({ bridges: [] }),
        becomes: (got: unknown[]) => expect(got).toEqual([]),
      },
      {
        says: "Do not choose a pair that was not offered",
        reply: json({ bridges: [bridge(1), bridge(9)] }),
        becomes: (got: unknown[]) => expect(got).toHaveLength(1),
      },
      {
        says: "Choose at most four pairs",
        reply: json({ bridges: [6, 5, 4, 3, 2, 1].map(bridge) }),
        becomes: (got: { sentence: string }[]) =>
          expect(got.map((b) => b.sentence)).toEqual([1, 2, 3, 4].map((n) => bridge(n).sentence)),
      },
      {
        says: "Each pair has an id",
        reply: json({ bridges: [bridge(1), bridge(1)] }),
        becomes: (got: unknown[]) => expect(got).toHaveLength(1),
      },
    ],
  },
  {
    task: "idea.splitPlan",
    read: (t) => readIdeaSplit(t, splitIdea),
    ok: splitOf("ideas", "points", [
      [1, 2],
      [3, 4],
    ]),
    okIs: (got: { parts: { points: number[] }[] }) =>
      expect(got.parts.map((p) => p.points)).toEqual([
        [0, 1],
        [2, 3],
      ]),
    limits: [
      { says: "2 or 3 ideas", reply: splitOf("ideas", "points", [[1, 2, 3, 4]]), becomes: "refused" },
      { says: "2 or 3 ideas", reply: splitOf("ideas", "points", [[1], [2], [3], [4]]), becomes: "refused" },
      {
        says: "every key point in exactly one idea",
        reply: splitOf("ideas", "points", [
          [1, 2],
          [2, 3, 4],
        ]),
        becomes: "refused",
      },
      {
        says: "Do not rewrite, drop or add key points",
        reply: splitOf("ideas", "points", [[1, 2], [3]]),
        becomes: "refused",
      },
    ],
  },
  {
    task: "area.splitPlan",
    read: (t) => readAreaSplit(t, areaIn),
    ok: splitOf("areas", "ideas", [
      [1, 2],
      [3, 4],
    ]),
    okIs: (got: { parts: { ideas: number[] }[] }) =>
      expect(got.parts.map((p) => p.ideas)).toEqual([
        [0, 1],
        [2, 3],
      ]),
    limits: [
      { says: "at least 2 areas", reply: splitOf("areas", "ideas", [[1, 2, 3, 4]]), becomes: "refused" },
      {
        says: "exactly one area",
        reply: splitOf("areas", "ideas", [
          [1, 2],
          [2, 3, 4],
        ]),
        becomes: "refused",
      },
      {
        says: "Do not rename, drop or add ideas",
        reply: splitOf("areas", "ideas", [
          [1, 2],
          [3, 4, 5],
        ]),
        becomes: "refused",
      },
    ],
  },
  {
    task: "space.splitPlan",
    read: (t) => readSpaceSplit(t, spaceIn),
    ok: splitOf("spaces", "areas", [
      [1, 2],
      [3, 4],
    ]),
    okIs: (got: { parts: { areas: number[] }[] }) =>
      expect(got.parts.map((p) => p.areas)).toEqual([
        [0, 1],
        [2, 3],
      ]),
    limits: [
      { says: "at least 2 Spaces", reply: splitOf("spaces", "areas", [[1, 2, 3, 4]]), becomes: "refused" },
      {
        says: "exactly one Space",
        reply: splitOf("spaces", "areas", [
          [1, 2],
          [2, 3, 4],
        ]),
        becomes: "refused",
      },
      {
        says: "Do not rename, drop or add areas",
        reply: splitOf("spaces", "areas", [[1, 2], [3]]),
        becomes: "refused",
      },
    ],
  },
  {
    task: "idea.lesson",
    read: (t) => readLesson(t, lessonIn()),
    ok: lessonReply(),
    okIs: (got: { kind: string; cards: unknown[]; checks: unknown[] }) =>
      expect([got.kind, got.cards.length, got.checks.length]).toEqual(["lesson", 3, 3]),
    limits: [
      { says: "2 to 6 cards", reply: lessonWith((r) => (r.cards = r.cards.slice(0, 1))), becomes: "refused" },
      {
        says: "2 to 6 cards",
        reply: lessonWith((r) => (r.cards = [...r.cards, ...r.cards, ...r.cards])),
        becomes: "refused",
      },
      {
        says: "Every key point is taught on at least one card",
        reply: lessonWith((r) => (r.cards = r.cards.slice(0, 2))),
        becomes: "refused",
      },
      {
        says: 'begins with a "### " heading',
        reply: lessonWith((r) => (r.cards[0]!.text = "No heading. " + sentenceOf(1))),
        becomes: "refused",
      },
      {
        says: "Never give each sentence its own paragraph",
        reply: lessonWith((r) => {
          const sentences = ["One.", "Two.", "Three.", "Four.", sentenceOf(1)];
          r.cards[0]!.text = `### Key point 1\n\n${sentences.join("\n\n")}`;
        }),
        becomes: "refused",
      },
      {
        says: "Across the lesson every key point is checked at least once",
        reply: lessonWith((r) => delete (r.cards[0] as Partial<(typeof r.cards)[0]>).check),
        becomes: "refused",
      },
      {
        says: "0, 1 or 2 checks",
        reply: lessonWith(
          (r) =>
            (r.cards[0]!.checks = [
              r.cards[0]!.check!,
              { ...r.cards[0]!.check!, prompt: "Again?" },
              { ...r.cards[0]!.check!, prompt: "And again?" },
            ]),
        ),
        becomes: (got: { checks: { card: number }[] }) =>
          expect(got.checks.filter((c) => c.card === 0)).toHaveLength(2),
      },
      {
        says: "Aim for 40 to 120 words a card",
        reply: lessonWith((r) => (r.cards[0]!.text = `### Key point 1\n\n${sentenceOf(1)}`)),
        becomes: (got: { cards: { text: string }[] }) =>
          expect(got.cards[0]!.text.split(/\s+/).length).toBeLessThan(40),
      },
      {
        says: "the app keeps any card that is not empty",
        reply: lessonWith((r) => (r.cards[0]!.text = "")),
        becomes: "refused",
      },
      {
        says: "the app drops any beyond that",
        reply: lessonWith((r) => {
          r.points["P1"]!.mustHaves = ["only"];
          r.cards[0]!.checks = [r.cards[0]!.check!, { ...r.cards[0]!.check!, prompt: "A second one?" }];
          delete r.cards[0]!.check;
        }),
        becomes: (got: { checks: unknown[] }) => expect(got.checks).toHaveLength(3),
      },
      {
        says: "A check counts for all the key points of its card",
        reply: lessonWith((r) => (r.cards[0]!.check!["points"] = ["P3"])),
        becomes: "refused",
      },
      {
        says: "to count for fewer",
        reply: lessonWith((r) => {
          r.cards[0]!.points = ["P1", "P2"];
          r.cards[0]!.check!["points"] = ["P1"];
          r.cards[1]!.points = ["P2"];
        }),
        becomes: (got: { checks: { card: number; keyPoints: unknown[] }[] }) =>
          expect(got.checks.find((c) => c.card === 0)!.keyPoints).toHaveLength(1),
      },
      // A "way" is a named kind (a fill here); a plain choice is not one, so two plain choices on a card are both kept.
      {
        says: "Never check one key point twice in the same way",
        reply: lessonWith((r) => {
          r.cards[0]!.checks = [
            {
              form: "fill",
              asks: "recall",
              prompt: "Which pigment absorbs red and blue light best? [[1]]",
              gaps: [{ accepted: ["chlorophyll"] }],
              taughtBy: sentenceOf(1),
            },
            {
              ...{
                form: "fill",
                asks: "recall",
                prompt: "Which pigment absorbs red and blue light best? [[1]]",
                gaps: [{ accepted: ["chlorophyll"] }],
                taughtBy: sentenceOf(1),
              },
              prompt: "Which pigment absorbs red light? [[1]]",
            },
          ];
          delete r.cards[0]!.check;
          r.points["P1"]!.mustHaves = ["a", "b", "c"];
        }),
        becomes: (got: { checks: { card: number }[] }) =>
          expect(got.checks.filter((c) => c.card === 0)).toHaveLength(1),
      },
      {
        says: "1 to 5 for a key point",
        reply: lessonWith((r) => {
          const kinds = ["term", "distinction", "mechanism", "procedure", "tradeoff", "code", "term"];
          (r.points["P1"] as Record<string, unknown>)["targets"] = kinds.map((kind, i) => ({
            kind,
            claim: `Target ${i}.`,
            shows: [1],
            guards: `W${i}`,
            taughtBy: sentenceOf(1),
          }));
        }),
        becomes: (got: { criteria: { targets: unknown[] }[] }) => expect(got.criteria[0]!.targets).toHaveLength(5),
      },
      {
        // Card 0's check is P1's only one, so the lesson is left with a key point no check asks about.
        says: "A check whose form its type is not",
        reply: lessonWith((r) => (r.cards[0]!.check!["asks"] = "recall")),
        becomes: "refused",
      },
      {
        says: "copied exactly from that card's text",
        reply: lessonWith((r) => (r.cards[0]!.check!["taughtBy"] = "A sentence the card never says.")),
        becomes: "refused",
      },
      {
        says: "never a typed answer",
        reply: lessonWith(
          (r) => (r.cards[0]!.check = { form: "typed", prompt: "Explain.", reference: "r", taughtBy: sentenceOf(1) }),
        ),
        becomes: "refused",
      },
      {
        says: 'a concept opens with "problem"',
        reply: json({ ...lessonParts(), opener: { kind: "hook", text: "A hook." } }),
        becomes: "refused",
      },
      { says: "1 to 4 short phrases", reply: lessonWith((r) => (r.points["P1"]!.mustHaves = [])), becomes: "refused" },
      {
        says: "1 to 4 short phrases",
        reply: lessonWith((r) => (r.points["P1"]!.mustHaves = ["1", "2", "3", "4", "5", "6"])),
        becomes: (got: { criteria: { mustHaves: string[] }[] }) => expect(got.criteria[0]!.mustHaves).toHaveLength(4),
      },
      {
        says: "1 to 3 common wrong answers",
        reply: lessonWith((r) => (r.points["P1"]!.wrongs = [])),
        becomes: "refused",
      },
      {
        says: "1 to 3 common wrong answers",
        reply: lessonWith(
          (r) => (r.points["P1"]!.wrongs = [1, 2, 3, 4, 5].map((n) => ({ text: `w${n}`, why: `y${n}` }))),
        ),
        becomes: (got: { criteria: { wrongs: unknown[] }[] }) => expect(got.criteria[0]!.wrongs).toHaveLength(3),
      },
      {
        says: "2 or 3 ideas",
        reply: json({ several: [{ title: "A", kind: "fact", afterThis: "Say it.", points: ["P1", "P2", "P3"] }] }),
        becomes: "refused",
      },
      {
        says: "every key point in exactly one",
        reply: json({
          several: [
            { title: "A", points: ["P1", "P2"] },
            { title: "B", points: ["P2", "P3"] },
          ],
        }),
        becomes: "refused",
      },
    ],
  },
  {
    task: "idea.check",
    read: (t) => readCheck(t, { idea: { title: "I", kind: "concept" }, points, lesson: "L" }),
    ok: json({ ok: false, points: ["P2"], why: "P2 says the opposite of what is true." }),
    okIs: (got: { ok: boolean; keyPoints: string[] }) => expect([got.ok, got.keyPoints]).toEqual([false, [K[1]]]),
    limits: [
      {
        says: '{"ok": true} if it passes',
        reply: json({ ok: true }),
        becomes: (got: { ok: boolean }) => expect(got.ok).toBe(true),
      },
      {
        says: 'leave "points" empty if it is the lesson as a whole',
        reply: json({ ok: false, points: [], why: "The whole lesson is muddled." }),
        becomes: (got: { keyPoints: unknown[] }) => expect(got.keyPoints).toEqual([]),
      },
      { says: "the mistake, in a sentence", reply: json({ ok: false, points: ["P1"] }), becomes: "refused" },
      { says: "naming the key points", reply: json({ ok: false, points: ["P7"], why: "Wrong." }), becomes: "refused" },
    ],
  },
  {
    task: "idea.bank",
    read: (t) => readBank(t, bankIn),
    ok: firstBankReply(),
    okIs: (got: { questions: { keyPoints: unknown[]; asks: string }[] }) => expect(counts(got)).toBe("pppppppppW"),
    limits: [
      {
        says: "exactly one question for each slot the message lists",
        reply: bankReply(),
        becomes: (got: Counted) => expect(counts(got)).toBe("pppppppppW"),
      },
      {
        says: "Write no transfer question here",
        reply: questions(slotted(1, 0), slotted(1, 1), transfer(1)),
        becomes: (got: { questions: { keyPoints: unknown[]; asks: string }[] }) => expect(counts(got)).toBe("pp"),
      },
      {
        says: "copied exactly from the lesson",
        reply: questions(slotted(1, 0), slotted(1, 1, { taughtBy: "A sentence the lesson never says." })),
        becomes: (got: { questions: unknown[] }) => expect(got.questions).toHaveLength(1),
      },
      {
        says: 'whose "points" lists EVERY key point',
        reply: questions(slotted(1, 0), slotted(1, 1), whole({ points: ["P1", "P2"] })),
        becomes: (got: { questions: { keyPoints: unknown[] }[] }) =>
          expect(got.questions.every((q) => q.keyPoints.length === 1)).toBe(true),
      },
      {
        says: 'write 1 typed "whole-idea" question',
        reply: questions(
          slotted(1, 0),
          slotted(1, 1),
          whole(),
          whole({ prompt: "Whole again: use all three together." }),
        ),
        becomes: (got: { questions: { keyPoints: unknown[] }[] }) =>
          expect(got.questions.filter((q) => q.keyPoints.length > 1)).toHaveLength(1),
      },
      {
        says: '"reference"',
        reply: questions(slotted(1, 0), slotted(1, 1, { reference: "" })),
        becomes: (got: { questions: unknown[] }) => expect(got.questions).toHaveLength(1),
      },
      {
        says: "or for no slot, is thrown away",
        reply: questions(slotted(1, 0), question(1, 2), slotted(1, 1, { slot: "S99" })),
        becomes: (got: { questions: unknown[] }) => expect(got.questions).toHaveLength(1),
      },
      {
        says: "its form is one that type is carried by",
        reply: questions(slotted(1, 1), { ...question(1, 3), slot: "S1" }),
        becomes: (got: { questions: unknown[] }) => expect(got.questions).toHaveLength(1),
      },
      {
        says: "A case is new",
        reply: questions(slotted(1, 0), slotted(2, 0, { case: undefined })),
        becomes: (got: { questions: unknown[] }) => expect(got.questions).toHaveLength(1),
      },
      {
        says: "Nothing is copied",
        reply: questions(slotted(1, 0), slotted(2, 0, { prompt: `${sentenceOf(1)} Which case shows it?` })),
        becomes: (got: { questions: unknown[] }) => expect(got.questions).toHaveLength(1),
      },
      {
        says: "The prompt does not hold the answer",
        reply: questions(slotted(1, 0), slotted(2, 0, { prompt: "Which case shows m?" })),
        becomes: (got: { questions: unknown[] }) => expect(got.questions).toHaveLength(1),
      },
      {
        says: "A wrong option is a wrong answer",
        reply: questions(
          slotted(1, 0),
          slotted(2, 0, {
            options: [
              { text: "Right answer 2", right: true },
              { text: "Wrong one 2a", wrong: "P2.W1" },
              { text: "Wrong one 2c", wrong: "P2.W1" },
            ],
          }),
        ),
        becomes: (got: { questions: unknown[] }) => expect(got.questions).toHaveLength(1),
      },
      {
        says: "The options look alike",
        reply: questions(
          slotted(1, 0),
          slotted(2, 0, {
            options: [
              { text: "The right one, written out at far greater length than the others", right: true },
              { text: "Short a", wrong: "P2.W1" },
              { text: "Short b", wrong: "P2.W2" },
            ],
          }),
        ),
        becomes: (got: { questions: unknown[] }) => expect(got.questions).toHaveLength(1),
      },
    ],
  },
  {
    task: "bank.refill",
    read: (t) => readRefill(t, refillIn(2, true)),
    ok: refillReply(1, 2, true),
    okIs: (got: { questions: { keyPoints: unknown[]; asks: string }[] }) => expect(counts(got)).toBe("ppT"),
    limits: [
      {
        says: "Write exactly one question for each slot the message lists, and only those",
        reply: refillReply(1, 5, true),
        becomes: (got: { questions: { keyPoints: unknown[]; asks: string }[] }) => expect(counts(got)).toBe("ppT"),
      },
      { says: "never a question on two key points", reply: questions(whole()), becomes: "refused" },
      {
        says: "found nowhere in the lesson",
        reply: questions(transfer(1, { case: "Card 1 begins" })),
        becomes: "refused",
      },
      {
        says: "taught",
        reply: questions(question(1, 14, { slot: "S1", taughtBy: "A sentence the lesson never says." })),
        becomes: "refused",
      },
    ],
  },
  {
    task: "bank.whole",
    read: (t) => readWhole(t, wholeIn),
    ok: questions(whole()),
    okIs: (got: { questions: { keyPoints: unknown[] }[] }) =>
      expect(got.questions.map((q) => q.keyPoints.length)).toEqual([3]),
    limits: [
      { says: "lists EVERY key point", reply: questions(whole({ points: ["P1", "P2"] })), becomes: "refused" },
      {
        says: "typed question",
        reply: questions(
          whole({
            form: "tap",
            shape: "choose",
            options: [
              { text: "a", right: true },
              { text: "b", wrong: "P1.W1" },
              { text: "c", wrong: "P1.W2" },
            ],
          }),
        ),
        becomes: "refused",
      },
      { says: '"asks": "whole"', reply: questions(whole({ asks: "explain" })), becomes: "refused" },
    ],
  },
  {
    task: "answer.grade",
    read: (t) => readGrades(t, [gradeAsk]),
    ok: graded([one(marks)]),
    okIs: (got: { points: Record<string, { mark: string }>; summary?: string }[]) =>
      expect([got[0]!.points[K[0]!]!.mark, got[0]!.points[K[1]!]!.mark, got[0]!.summary]).toEqual([
        "gotIt",
        "notYet",
        "Mostly there.",
      ]),
    limits: [
      { says: "every key point exactly once", reply: graded([one({ P1: marks.P1 })]), becomes: "refused" },
      { says: "Include every answer", reply: graded([]), becomes: "refused" },
      { says: "exactly once, by its label", reply: graded([one(marks), one(marks)]), becomes: "refused" },
      { says: "by its label", reply: graded([one(marks, { answer: "A2" })]), becomes: "refused" },
      { says: '"untested"', reply: graded([one({ ...marks, P2: { mark: "fine" } })]), becomes: "refused" },
      {
        says: "for each key point listed with it",
        reply: graded([one({ ...marks, P3: { mark: "gotIt", quote: "x" } })]),
        becomes: "refused",
      },
      {
        says: "one short sentence",
        reply: graded([one(marks, { summary: words(200) })]),
        becomes: (got: { summary?: string }[]) => expect(got[0]!.summary!.length).toBeLessThanOrEqual(240),
      },
    ],
  },
];

describe("area.redraft: at most two for each refused idea", () => {
  const contract = TASKS.info("area.redraft").prompt.contract;
  it("is stated, and finishIdeas keeps no more than two replacements for each refused idea", () => {
    expect(contract).toContain("at most two for each refused idea");
    const big = (title: string) => idea(title, { keyPoints: ["1", "2", "3", "4", "5"] });
    const screened = screenIdeas(ideas(idea("Kept"), big("Too big")));
    expect(screened).not.toBeInstanceOf(Refusal);
    const replacements = screenReplacements(
      ideas(...[1, 2, 3, 4, 5].map((n) => idea(`Half ${n}`, { replaces: "Too big" }))),
    );
    expect(replacements).not.toBeInstanceOf(Refusal);
    const got = finishIdeas(screened as never, replacements as never);
    expect(got).not.toBeInstanceOf(Refusal);
    expect((got as unknown as { ideas: { title: string }[] }).ideas.map((i) => i.title)).toEqual([
      "Kept",
      "Half 1",
      "Half 2",
    ]);
  });
});

describe("area.redraft: each replacement names the refused idea it replaces", () => {
  it(
    "is stated, and finishIdeas puts each where the idea it names stood, using none that names no refused " + "idea",
    () => {
      expect(TASKS.info("area.redraft").prompt.contract).toContain(
        '"replaces": the title of the refused idea it replaces',
      );
      const big = (title: string) => idea(title, { keyPoints: ["1", "2", "3", "4", "5"] });
      const screened = screenIdeas(ideas(big("First"), idea("Kept"), big("Last")));
      const replacements = screenReplacements(
        ideas(idea("Last part", { replaces: "Last" }), idea("Nameless"), idea("First part", { replaces: "first" })),
      );
      const got = finishIdeas(screened as never, replacements as never);
      expect((got as unknown as { ideas: { title: string }[] }).ideas.map((i) => i.title)).toEqual([
        "First part",
        "Kept",
        "Last part",
      ]);
    },
  );
});

describe("a task's contract and the reader of its reply", () => {
  it("covers every task whose reply is read by code, and only those", () => {
    const readByCode = TASKS.rows.map((t) => t.id).filter((id) => !id.startsWith("idea.explain") && id !== "idea.ask");
    expect(ROWS.map((r) => r.task).sort()).toEqual([...readByCode].sort());
  });

  for (const row of ROWS) {
    describe(row.task, () => {
      const contract = TASKS.info(row.task).prompt.contract;
      /** The reader's answer, with a refusal that has a reason as its sentence: refused either way. */
      const read = (reply: string) => {
        const got = row.read(reply);
        return got instanceof Refusal ? got.why : got;
      };
      it("accepts a reply built from what the contract asks for", () => {
        const got = read(row.ok);
        expect(typeof got === "string" ? got : "accepted", typeof got === "string" ? got : "").toBe("accepted");
        row.okIs(got as never);
      });
      it.each(row.limits.map((l) => [l.says, l] as const))(
        "states %s, and a reply that breaks it is refused or trimmed as the reader does",
        (_says, limit) => {
          expect(contract).toContain(limit.says);
          const got = read(limit.reply);
          if (limit.becomes === "refused") expect(typeof got, String(got)).toBe("string");
          else {
            expect(typeof got, String(got)).not.toBe("string");
            limit.becomes(got as never);
          }
        },
      );
    });
  }
});
