/**
 * All notes' scene, for its spec and its screens: two Spaces as another device left them.
 * - - "Hashing": Ring, its lesson read two days ago (so a key point is ready: its recall is due), a note and a
 *   highlight on
 *   its second card; Vnodes, a lesson not read (nothing due), a note, and two highlights; Spread, with no note; the
 *   notebook, with a line about quorums.
 * - "Stoicism": Dichotomy's note, written three days ago; Premeditation, with no note; an empty notebook.
 */
import { utimes } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import type { IdeaId } from "../../src/core";
import { DAY, MODEL, ring } from "./ring";
import { seed, type Seeder } from "./seed";
import { space, windowUp } from "./ui";

export interface Scene {
  hashing: string;
  stoicism: string;
  ring: IdeaId;
  vnodes: IdeaId;
  dichotomy: IdeaId;
}

/** A lesson of three cards on the idea's first key point, no questions asked of it: what a highlight is kept on. */
async function teach(s: Seeder, spaceId: string, idea: IdeaId, cards: [string, string, string]) {
  const handle = s.record.space(spaceId as never);
  const kp = (await handle.state()).areas.flatMap((a) => a.ideas).find((i) => i.id === idea)!.keyPoints[0]!.id;
  await handle.teaching.setTeaching(idea, {
    lesson: {
      opener: { kind: "problem", text: "Think first." },
      cards: cards.map((text) => ({ text, keyPoints: [kp] })),
      by: MODEL,
    },
    criteria: [
      {
        keyPoint: kp,
        mustHaves: ["it"],
        wrongs: [],
        targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
      },
    ],
    checklist: [],
    questions: [
      {
        questions: [
          {
            keyPoints: [kp],
            asks: "explain",
            target: 0,
            form: "typed",
            taughtBy: { sentence: "Taught." },
            prompt: "Say it.",
            reference: "It.",
          },
        ],
        by: MODEL,
      },
    ],
  });
  return handle.teaching.lesson(idea);
}

export async function notesScene(home: string): Promise<Scene> {
  const out = {} as Scene;
  await seed(home, async (s) => {
    await ring(s, { readCardsAt: Date.now() - 2 * DAY });
    const hashing = (await s.record.read()).spaces[0]!.id;
    const h = s.record.space(hashing as never);
    const part = (await h.state()).areas[0]!;
    const ringId = part.ideas[0]!.id;
    s.clock.now = Date.now();
    const vnodes = await h.outline.addIdea(part.id as never, { title: "Vnodes", kind: "concept" });
    await h.outline.addKeyPoint(vnodes, "Many points per node");
    await h.outline.addIdea(part.id as never, { title: "Spread", kind: "concept" });
    const ringLesson = (await h.teaching.lesson(ringId))!;
    await h.evidence.highlight({
      idea: ringId,
      lesson: ringLesson.id,
      card: ringLesson.cards[1]!.card,
      quote: "few move",
    });
    const vLesson = (await teach(s, hashing, vnodes, [
      "Each node owns many small arcs.",
      "A quorum of vnodes spreads the load evenly.",
      "Weights follow capacity.",
    ]))!;
    await h.evidence.highlight({
      idea: vnodes,
      lesson: vLesson.id,
      card: vLesson.cards[1]!.card,
      quote: "A quorum of vnodes spreads the load",
    });
    await h.evidence.highlight({
      idea: vnodes,
      lesson: vLesson.id,
      card: vLesson.cards[2]!.card,
      quote: "Weights follow capacity",
    });
    await h.notes.write({ idea: ringId }, "# Ring\n\nMy words about the ring.", await h.notes.read({ idea: ringId }));
    await h.notes.write(
      { idea: vnodes },
      "# Vnodes\n\nSmall arcs smooth the load.",
      await h.notes.read({ idea: vnodes }),
    );
    await h.notes.write("space", "# Hashing\n\nIs a quorum the same as a majority?", await h.notes.read("space"));

    const stoicism = await s.space("Stoicism", { Control: ["Dichotomy", "Premeditation"] }, Date.now() - 20 * DAY);
    const st = s.record.space(stoicism as never);
    const dichotomy = (await st.state()).areas[0]!.ideas[0]!.id;
    await st.notes.write(
      { idea: dichotomy },
      "# Dichotomy\n\nSome things are up to us.",
      await st.notes.read({ idea: dichotomy }),
    );
    // Written three days ago: Recent has it under Last 7 days.
    const when = new Date(Date.now() - 3 * DAY);
    await utimes(join(home, "record", "spaces", stoicism, "notes", "ideas", `${dichotomy}.md`), when, when);
    Object.assign(out, { hashing, stoicism, ring: ringId, vnodes, dichotomy });
  });
  return out;
}

/** All notes, from the sidebar, once its notes are read. */
export async function openAllNotes(win: Page) {
  await windowUp(win);
  await win.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name: "All notes" }).click();
  await expect(win.getByTestId("notes-page-title")).toHaveText("All notes");
  await expect(win.getByTestId("note-row").first()).toBeVisible();
}

export const row = (win: Page, title: string) =>
  win.getByTestId("note-list").getByTestId("note-row").filter({ hasText: title });
export const pane = (win: Page) => win.getByTestId("note-pane");
export const noteEditor = (win: Page) => pane(win).getByTestId("note-text");
/** The Space's row in the sidebar, for a test that goes there. */
export const sidebarSpace = space;
