/**
 * Support for the objections' tests and screens: a Ring idea with more key points, opened with a fake model whose log
 * the test can read.
 */
import { rm } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { fakeSpacesModel } from "./fakes";
import { launch } from "./launch";
import { DAY, open, ring } from "./ring";
import { seed, type Seeder } from "./seed";
import { scratchDir } from "./scratch";

/**
 * The Ring idea with two more key points (four more with `five`) (so its lesson, written afresh, can name P1 to P3)
 * and, if asked, a neighbour.
 */
export async function ring3(s: Seeder, options: { neighbour?: boolean; unread?: boolean; five?: boolean } = {}) {
  await ring(s, options.unread ? {} : { readCardsAt: Date.now() - 2 * DAY });
  const handle = s.record.space((await s.record.read()).spaces[0]!.id as never);
  const state = await handle.state();
  const idea = state.areas[0]!.ideas[0]!;
  await handle.outline.addKeyPoint(idea.id, "Second point");
  await handle.outline.addKeyPoint(idea.id, "Third point");
  if (options.five) for (const text of ["Fourth point", "Fifth point"]) await handle.outline.addKeyPoint(idea.id, text);
  if (options.neighbour)
    await handle.outline.addKeyPoint(
      await handle.outline.addIdea(state.areas[0]!.id as never, { title: "Next", kind: "concept" }),
      "Next in a sentence",
    );
}

export async function withModel(
  before: (s: Seeder) => Promise<void>,
  run: (win: Page, asked: () => Promise<{ system: string; input: string }[]>) => Promise<void>,
) {
  const scratch = await scratchDir("jukpo-e2e-objections-");
  const model = await fakeSpacesModel(scratch);
  const { app, close } = await launch({
    env: model.env,
    before: async (h) => (await model.choose(h), await seed(h, before)),
  });
  try {
    const win = await app.firstWindow();
    await open(win);
    await run(win, async () =>
      (await model.claude.calls()).map((c) => ({ system: c.system ?? "", input: c.input ?? "" })),
    );
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
}
