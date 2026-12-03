/**
 * Support for the lesson-form tests and screens: a lesson set out for reading (card headings, short
 * paragraphs, bold key terms, a diagram with its caption, key ideas), written by the fake model; and a
 * lesson kept before lessons were set out that way (every sentence its own paragraph), as stored.
 */
import { rm } from "node:fs/promises";
import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { lessonReply, sentenceOf } from "../../src/core/teaching/fixtures";
import { fakeSpacesModel } from "./fakes";
import { launch } from "./launch";
import { DAY, bare, open, ring } from "./ring";
import { seed } from "./seed";
import { THEMES } from "./screens";
import { scratchDir } from "./scratch";
import { toKeptCard } from "./slow";
import { patiently } from "./ui";

/** The three cards, each teaching `sentenceOf(n)` (the fixtures' key point n). */
export const READABLE = [
  [
    "### Which light a leaf uses",
    `A leaf is green because of **chlorophyll**, ` +
      `the pigment that catches light for the ` +
      `plant. ${sentenceOf(1)} ` +
      `Green light is mostly ` +
      `reflected, and that is the colour we see.`,
    "",
    "The energy caught this way drives everything that follows:",
    "",
    "```mermaid\nflowchart LR\n  " +
      "L[Sunlight] --> " +
      "C[Chlorophyll]\n" +
      "  C --> E[Excited electrons]\n" +
      "  E --> A[ATP and NADPH]\n```",
    "*Notice that light is only the start: its energy is passed on as excited electrons.*",
    "",
    "> **Key idea:** A leaf uses the red and blue parts of sunlight and wastes the green.",
  ].join("\n"),
  [
    "### Where the electrons come from",
    `Excited electrons leave chlorophyll, ` +
      `and the plant must replace them. ` +
      `${sentenceOf(2)} This is ` +
      `called **photolysis**, ` +
      `and it happens inside the chloroplast.`,
    "",
    "Splitting water leaves oxygen behind. The oxygen we breathe is a by-product of this step, not its purpose.",
    "",
    "> **Key idea:** Oxygen is what is left over when water is split for its electrons.",
  ].join("\n"),
  [
    "### How the cell makes ATP",
    `Splitting water leaves protons packed ` +
      `on one side of a membrane, and ` +
      `they can cross it only through an ` +
      `enzyme called **ATP synthase**. ` +
      `${sentenceOf(3)} The flow turns part ` +
      `of the enzyme like a small mill wheel.`,
    "",
    "The whole chain, in order:",
    "",
    "1. Light excites electrons in chlorophyll.",
    "2. Water is split to replace them.",
    "3. Protons flow back through ATP synthase.",
  ].join("\n"),
];

const OPENERS = {
  fact: { kind: "hook", text: "A leaf in full sun uses only part of the light that falls on it." },
  concept: {
    kind: "problem",
    text:
      "A leaf sits in full sun all day, yet " +
      "only some of that light is any use to " +
      "it. Which colours do " +
      "you think a plant " +
      "uses, and what happens to the rest?",
  },
  procedure: { kind: "worked", text: "1. Catch the light.\n2. Split the water.\n3. Make the ATP." },
  viewpoint: { kind: "take", text: "Is a leaf more like a solar panel or a factory?" },
} as const;

/** A lesson kept before lessons were set out for reading: the owner's example, every sentence its own paragraph. */
export const CHOPPED = {
  opener:
    "Imagine three servers that must " +
    "agree on one log.\n" +
    "\nAny of them may " +
    "crash at any moment.\n\nHow could " +
    "they still agree on what happened?",
  card: [
    "Under normal operation, exactly one node serves as the leader, while all others act as followers.",
    "Most nodes spend their lifetime as followers.",
    "Followers remain passive, responding only to requests from leaders and candidates.",
    "Key rules for a follower:",
    "- It never sends requests on its own.\n- It redirects clients to the leader.",
    "If a follower hears nothing for a while, it becomes a candidate.",
    "It then asks the others for their votes.",
  ].join("\n\n"),
  more: [
    "A candidate that wins a majority of votes " +
      "becomes the leader.\n\nThe others go " +
      "back to following.\n\nA candidate that " +
      "loses waits a random time and tries " +
      "again.\n\nThe random wait keeps two " +
      "candidates from splitting the vote forever.",
    "The leader sends heartbeats to every " +
      "follower.\n\nA heartbeat " +
      "says the leader " +
      "is still there.\n\nWhile heartbeats " +
      "arrive, no follower starts an election.",
  ] as const,
};

/** The fake model, writing `READABLE` for any idea's kind. */
async function model(scratch: string) {
  const fake = await fakeSpacesModel(scratch);
  const config = await fake.claude.config();
  const cards = READABLE.map((text, i) => {
    const n = i + 1;
    return {
      text,
      points: [`P${n}`],
      check: {
        shape: "choose",
        asks: "classify",
        prompt: `Which is true of key point ${n}?`,
        options: [
          { text: `Right answer ${n}`, right: true },
          { text: `Wrong one ${n}a`, wrong: `P${n}.W1` },
          { text: `Wrong one ${n}b`, wrong: `P${n}.W2` },
        ],
        taughtBy: sentenceOf(n),
      },
    };
  });
  const replies = (Object.keys(OPENERS) as (keyof typeof OPENERS)[]).map((kind) => ({
    when: `Kind: ${kind}`,
    reply: [
      lessonReply({
        opener: OPENERS[kind],
        cards,
        extra: kind === "procedure" ? { checklist: ["Do it once"] } : undefined,
      }),
    ],
  }));
  await fake.claude.configure({ ...config, replies: [...replies, ...(config.replies ?? [])] });
  return fake;
}

/** Runs `check` on the first card of the readable lesson, in Graphite and then Paper. */
export async function onCard(check: (win: Page, theme: string) => Promise<void>) {
  const scratch = await scratchDir("jukpo-e2e-reading-");
  const fake = await model(scratch);
  const { app, close } = await launch({
    env: fake.env,
    before: async (h) => (await fake.choose(h), await seed(h, bare)),
  });
  try {
    await themes(app, (win) => toKeptCard(win, patiently(20_000)), check);
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Runs `check` on "The lesson" read through, for a lesson kept as `text` (the readable one by default), in Graphite and
 * then Paper.
 */
export async function onReading(
  text: { opener: string; card: string; more: readonly [string, string] },
  check: (win: Page, theme: string) => Promise<void>,
) {
  const { app, close } = await launch({
    before: (home) => seed(home, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY, text })),
  });
  try {
    await themes(
      app,
      async (win) => {
        await open(win);
        await win.getByRole("button", { name: "Read the lesson" }).click();
        await expect(win.getByTestId("lesson-reading")).toBeVisible();
      },
      check,
    );
  } finally {
    await close();
  }
}

async function themes(
  app: ElectronApplication,
  first: (win: Page) => Promise<void>,
  check: (win: Page, theme: string) => Promise<void>,
) {
  for (const [scheme, theme] of THEMES) {
    const win = await app.firstWindow();
    await win.emulateMedia({ colorScheme: scheme });
    if (theme === "graphite") await first(win);
    await check(win, theme);
  }
}

/** The readable lesson as it is kept, for seeding the reading view. */
export const READABLE_KEPT = {
  opener: OPENERS.concept.text,
  card: READABLE[0]!,
  more: [READABLE[1]!, READABLE[2]!] as const,
};
