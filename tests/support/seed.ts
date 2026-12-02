/**
 * Puts Spaces in a record before the app starts, as another device would have
 * written them: the core on real files (the desktop adapter's), under a device
 * folder of its own and a clock the test sets, so a Space can have been made and
 * answered on dates the test chooses. And reads back what a run wrote, through the
 * core's own reader of the logs (`spacesEvents`), so no test knows their layout.
 */
import { join } from "node:path";
import { FakeModels, FakeShell, FakeUpdates, FakeWindow, FakeMenu } from "../../src/core/testing/fake-port";
import type { Port } from "../../src/core/port";
import { readEvents, SPACES_FOLDER, spaceHome } from "../../src/core/record/log";
import { openRecord, type LearningRecord } from "../../src/core/record/record";
import type { SpaceId } from "../../src/core/ids";
import { createDeviceFiles, createRecordFiles } from "../../src/desktop/files/files";
import { scratchDir } from "./scratch";

const noQuestion = {
  question: "q_000000000001",
  prompt: "p",
  form: "typed",
  answer: { text: "t" },
  counts: "cold",
  via: "sitting",
  grades: [],
} as const;

export interface Seeder {
  record: LearningRecord;
  clock: { now: number };
  /** A Space with areas and ideas: `{ "Area": ["Idea", …] }`. */
  space(title: string, areas?: Record<string, string[]>, at?: number): Promise<string>;
  /** Someone answered a question in the Space's first idea at `at`. */
  answer(space: string, at: number): Promise<void>;
}

/**
 * `ids`: where the fixed sequence of ids starts; a second seed into a record already seeded starts elsewhere, or its
 * ids are the first's.
 */
export async function seed(
  home: string,
  build: (s: Seeder) => Promise<void>,
  { ids = 12345 }: { ids?: number } = {},
): Promise<void> {
  let counter = ids;
  const clock = { now: Date.parse("2026-01-01T00:00:00Z") };
  const device = await scratchDir("jukpo-seed-");
  const port: Port = {
    record: createRecordFiles(join(home, "record")),
    device: createDeviceFiles(device),
    // This machine's own offset, so a day in the seed is the day the window shows.
    clock: { now: () => clock.now, utcOffset: () => -new Date(clock.now).getTimezoneOffset() },
    // The same ids on every run (a fixed sequence), so a layout, which is seeded by ids, is the same on every run.
    random: {
      bytes: (n) => {
        const out = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
          counter = (Math.imul(counter, 1664525) + 1013904223) >>> 0;
          out[i] = counter >>> 24;
        }
        return out;
      },
    },
    machine: async () => "seed-machine",
    models: new FakeModels(),
    shell: new FakeShell(),
    updates: new FakeUpdates(),
    window: new FakeWindow(),
    menu: new FakeMenu(),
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
        const a = await handle.outline.addArea({ title: area });
        for (const idea of ideas) {
          const i = await handle.outline.addIdea(a, { title: idea, kind: "concept" });
          await handle.outline.addKeyPoint(i, `${idea} in a sentence`);
        }
      }
      return id;
    },
    async answer(space, at) {
      clock.now = at;
      const handle = record.space(space as never);
      const state = await handle.state();
      const idea = state.areas.flatMap((a) => a.ideas)[0]!;
      await handle.evidence.recordAttempt({
        idea: idea.id,
        keyPoints: [idea.keyPoints[0]!.id],
        ...noQuestion,
      } as never);
    },
  };
  await build(seeder);
}

/** A recorded event, its body's fields read by name. */
export type Written = { kind: string; [k: string]: unknown };

/** Every Space's events in the record under `home`, one list per Space, each in the order of events. */
export async function spacesEvents(home: string): Promise<Written[][]> {
  const record = createRecordFiles(join(home, "record"));
  // The core's reader takes a port; it reads only the record's files.
  const port = { record } as Pick<Port, "record"> as Port;
  const out: Written[][] = [];
  for (const space of await record.list(SPACES_FOLDER))
    if (space.kind === "dir")
      out.push((await readEvents(port, [spaceHome(space.name as SpaceId)])) as unknown as Written[]);
  return out;
}
