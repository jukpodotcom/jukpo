/** A Space with one idea whose lesson and bank are already in the record, for the idea page's tests and screens. */
import { expect, type Page } from "@playwright/test";
import type { KeyPointId } from "../../src/core";
import type { TeachingQuestion } from "../../src/core/record/space-teaching";
import type { Seeder } from "./seed";
import { patiently, windowUp } from "./ui";

export const DAY = 86_400_000;
export const MODEL = { provider: "openai", model: "m" } as const;

/**
 * One idea ("Ring") with one key point, a three-card lesson with a tap after the first two cards, five practice taps
 * and a whole typed question.
 */
export async function ring(
  s: Seeder,
  options: {
    readCardsAt?: number;
    /** Cold tap successes, this many days back each. */ successesAt?: number[];
    /** How long ago the Space was made (days). */ ageDays?: number;
    /**
     * The opener's text and the first card's, as stored (a lesson kept before steps were set on their own lines), and
     * the other two cards' if given.
     */
    text?: {
      opener: string;
      card: string;
      more?: readonly [string, string];
    };
    /**
     * Questions of the bank in place of the usual taps and typed ones (for a test of one kind of question).
     */
    questions?: (kp: KeyPointId) => TeachingQuestion[];
  } = {},
) {
  const now = Date.now();
  const id = await s.space("Hashing", { Partitioning: ["Ring"] }, now - (options.ageDays ?? 10) * DAY);
  const handle = s.record.space(id as never);
  const idea = (await handle.state()).areas[0]!.ideas[0]!;
  const kp = idea.keyPoints[0]!.id;
  const tap = (n: number, card?: number) => ({
    keyPoints: [kp],
    asks: "recall" as const,
    form: "tap" as const,
    shape: "choose" as const,
    taughtBy: { sentence: "Taught." },
    ...(card === undefined ? { target: 0 } : { card }),
    prompt: `Which moves when a node joins (${n})?`,
    options: [{ text: `Right ${n}` }, { text: `Wrong ${n}`, feedback: "Not that." }],
    key: [0],
  });
  await handle.teaching.setTeaching(idea.id, {
    lesson: {
      opener: { kind: "problem", text: options.text?.opener ?? "Suppose a node joins. What moves?" },
      cards: [
        { text: options.text?.card ?? "Card one says **keys** move.", keyPoints: [kp] },
        { text: options.text?.more?.[0] ?? "Card two says few move.", keyPoints: [kp] },
        { text: options.text?.more?.[1] ?? "Card three says the rest stay.", keyPoints: [kp] },
      ],
      by: MODEL,
    },
    criteria: [
      {
        keyPoint: kp,
        mustHaves: ["only nearby keys"],
        wrongs: [{ text: "all keys", why: "That is mod N." }],
        targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "Taught." } }],
      },
    ],
    checklist: [],
    questions: [
      {
        questions: options.questions
          ? options.questions(kp)
          : [
              tap(1, 0),
              tap(2, 1),
              tap(3),
              tap(4),
              tap(5),
              {
                keyPoints: [kp],
                asks: "explain",
                target: 0,
                form: "typed",
                taughtBy: { sentence: "Taught." },
                prompt: "Explain the ring.",
                reference: "Only nearby keys move.",
              },
              {
                keyPoints: [kp],
                asks: "transfer",
                form: "typed",
                taughtBy: { sentence: "Taught." },
                prompt: "A new case: what moves?",
                reference: "Only nearby keys move.",
              },
            ],
        by: MODEL,
      },
    ],
  });
  if (options.readCardsAt !== undefined) {
    s.clock.now = options.readCardsAt;
    await handle.outline.set(idea.id, { opened: true });
    const lesson = (await handle.teaching.lesson(idea.id))!;
    for (const c of lesson.cards) await handle.outline.set(idea.id, { progress: { lesson: lesson.id, card: c.card } });
  }
  const bank = (await handle.state()).areas[0]!.ideas[0]!.keyPoints[0]!.bank.filter(
    (q) => q.form === "tap" && q.card === undefined,
  );
  for (const [n, daysAgo] of (options.successesAt ?? []).entries()) {
    s.clock.now = Date.now() - daysAgo * 86_400_000;
    await handle.evidence.recordAttempt({
      idea: idea.id,
      keyPoints: [kp],
      question: bank[n]!.id,
      prompt: "p",
      form: "tap",
      answer: { options: [] },
      counts: "cold",
      via: "free",
      grades: [{ by: { kind: "code" }, points: { [kp]: { mark: "gotIt" } } }],
    });
  }
}

export async function open(win: Page, idea = "Ring") {
  // A step that hangs fails at once rather than at the test's end; a loaded CI runner may leave the window without a
  // frame for seconds just after it is up, so there it has longer.
  win.setDefaultTimeout(patiently(5000));
  await windowUp(win);
  await win.locator('[data-recent="Hashing"]').click();
  await win.locator("[data-area]").first().waitFor();
  const toggle = win.getByRole("button", { name: "Show the ideas of Partitioning" });
  if (await toggle.isVisible()) await toggle.click();
  await win.getByRole("button", { name: idea, exact: true }).click();
  await expect(win.getByTestId("idea-head")).toBeVisible();
}

/**
 * An idea with three key points and no lesson (the fake model writes it): P1 to P3 are what its canned replies speak
 * of.
 */
export async function bare(s: Seeder) {
  // The third idea: the next New idea is written ahead in the background, so this one is written when the learner
  // starts it.
  const id = await s.space("Hashing", { Partitioning: ["Arcs", "Spread", "Vnodes"] }, Date.now() - 10 * DAY);
  const handle = s.record.space(id as never);
  const idea = (await handle.state()).areas[0]!.ideas[2]!;
  await handle.outline.addKeyPoint(idea.id, "Second point");
  await handle.outline.addKeyPoint(idea.id, "Third point");
}
