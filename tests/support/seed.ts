/**
 * Puts Spaces in a record before the app starts, as another device would have
 * written them: the core on real files (the desktop adapter's), under a device
 * folder of its own and a clock the test sets, so a Space can have been made and
 * answered on dates the test chooses.
 */
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeModels, FakeShell, FakeUpdates, FakeWindow } from "../../src/core/testing/fake-port";
import type { Port } from "../../src/core/port";
import { openRecord, type LearningRecord } from "../../src/core/record/record";
import { createDeviceFiles, createRecordFiles } from "../../src/desktop/files/files";

const noQuestion = { question: "q_000000000001", prompt: "p", form: "typed", answer: { text: "t" }, counts: "cold", via: "sitting", grades: [] } as const;

export interface Seeder {
  record: LearningRecord;
  clock: { now: number };
  /** A Space with areas and ideas: `{ "Area": ["Idea", …] }`. */
  space(title: string, areas?: Record<string, string[]>, at?: number): Promise<string>;
  /** Someone answered a question in the Space's first idea at `at`. */
  answer(space: string, at: number): Promise<void>;
}

export async function seed(home: string, build: (s: Seeder) => Promise<void>): Promise<void> {
  let counter = 12345;
  const clock = { now: Date.parse("2026-01-01T00:00:00Z") };
  const device = await mkdtemp(join(tmpdir(), "jukpo-seed-"));
  const port: Port = {
    record: createRecordFiles(join(home, "record")),
    device: createDeviceFiles(device),
    // This machine's own offset, so a day in the seed is the day the window shows.
    clock: { now: () => clock.now, utcOffset: () => -new Date(clock.now).getTimezoneOffset() },
    // The same ids on every run (a fixed sequence), so a layout, which is seeded by ids, is the same on every run.
    random: { bytes: (n) => { const out = new Uint8Array(n); for (let i = 0; i < n; i++) { counter = (Math.imul(counter, 1664525) + 1013904223) >>> 0; out[i] = counter >>> 24; } return out; } },
    machine: async () => "seed-machine",
    models: new FakeModels(),
    shell: new FakeShell(),
    updates: new FakeUpdates(),
    window: new FakeWindow(),
  };
  const record = await openRecord(port);
  const seeder: Seeder = {
    record,
    clock,
    async space(title, areas = {}, at) {
      if (at !== undefined) clock.now = at;
      const id = await record.createSpace({ title });
      const handle = record.space(id);
      for (const [area, ideas] of Object.entries(areas)) {
        const a = await handle.addArea({ title: area });
        for (const idea of ideas) {
          const i = await handle.addIdea(a, { title: idea, kind: "concept" });
          await handle.addKeyPoint(i, `${idea} in a sentence`);
        }
      }
      return id;
    },
    async answer(space, at) {
      clock.now = at;
      const handle = record.space(space as never);
      const state = await handle.state();
      const idea = state.areas.flatMap((a) => a.ideas)[0]!;
      await handle.recordAttempt({ idea: idea.id, keyPoints: [idea.keyPoints[0]!.id], ...noQuestion } as never);
    },
  };
  await build(seeder);
}
