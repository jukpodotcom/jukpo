import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { createModels } from "../models/models";
import type { CallProgress } from "../models/activity";
import { TASKS } from "../tasks";
import { tid } from "../testing/testkit";
import { readable } from "../study/draft";
import type { LessonState } from "../study/lessons";
import { createTeaching, type LessonPreview } from ".";
import { lessonReply } from "./fixtures";

const points = [1, 2, 3].map((n) => ({ id: tid("k", n), text: `Key point ${n}` }));
const input = {
  space: { title: "S", kind: "knowledge" as const },
  idea: { title: "Idea", kind: "concept" as const, afterThis: "Do it." },
  points,
};
/** A reply in pieces of `size` characters, as a model streams it. */
const pieces = (text: string, size: number): string[] =>
  Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size));
const writing = (preview: LessonPreview): LessonState => ({
  phase: "writing",
  step: "lesson",
  preview,
  status: null,
  checking: false,
  error: null,
});
const key = (p: CallProgress | null) => (p === null ? "none" : `${p.done} of ${p.of}`);

async function world() {
  const port = fakePort();
  await port.models.setTier("standard", { provider: "claude", model: "sonnet" });
  const models = createModels(port.models, TASKS);
  // Every progress the feed shows for each task's running call, in order, once per change.
  const seen = new Map<string, string[]>();
  models.work.activity.subscribe(() => {
    for (const call of models.work.activity.view().running) {
      const list = seen.get(call.task) ?? [];
      if (list.at(-1) !== key(call.progress)) list.push(key(call.progress));
      seen.set(call.task, list);
    }
  });
  return { port, models, teaching: createTeaching(models.asking), seen };
}

describe("a lesson call's progress in the model work feed", () => {
  it("follows the draft: the cards the page shows as whole, of about as many as the page says", async () => {
    const w = await world();
    w.port.models.script = () => pieces(lessonReply(), 24);
    // What the page says at each preview: the draft's count.
    const page: string[] = [];
    const made = w.teaching.lesson(input, (preview) => {
      const r = readable(writing(preview), "problem", points.length);
      const said = key({ done: r.cards.length, of: r.of });
      if (page.at(-1) !== said) page.push(said);
    });
    await made.result;
    expect(w.seen.get("idea.lesson")).toEqual(["none", ...page]);
    // The guess before the count is known is about one card per key point; the last card is never whole while it
    // streams.
    expect(page).toEqual(["0 of 3", "1 of 3", "2 of 3"]);
    expect(w.models.work.activity.view().running).toEqual([]);
  });

  it("is null for every other task", async () => {
    const w = await world();
    w.port.models.script = () => pieces('{"ok": true}', 3);
    await w.teaching.check(
      {
        idea: { title: "Idea", kind: "concept" },
        points: points.map((p) => ({ id: p.id, text: p.text })),
        lesson: "A lesson.",
      },
      { provider: "claude-code", model: "sonnet" },
    ).result;
    expect(w.seen.get("idea.check")).toEqual(["none"]);
  });
});
