/**
 * The notebooks of the window: one per Space, made when first asked for and kept while the window and the Space live,
 * so the panel finds its drafts as they were. Hides how closing saves (typed text goes to the device folder first, as
 * a reload gives no time) and that a Space gone from the record takes its notebook with it while what was typed in it
 * is rescued.
 *
 * The rescue owns a gone Space's unsaved text: it goes to the device folder before anything can fail, and is removed
 * only once `rescue.keep` has kept it, so no failure loses the only copy. A draft is given to a rescue at most once a
 * session. A Space the learner erased here is not rescued (`discard`). `get` throws only when the record is not open.
 */
import type { SpaceId } from "../ids";
import type { LearningRecord } from "../record/record";
import { createNotebook, type Notebook, type Unsaved } from "./notebook";
import type { NotesDevice, Stash } from "./notes-device";
import type { NoteCard } from "./notes";

export interface Notebooks {
  /** A Space's notebook, made (and read) when first asked for. */
  get(space: SpaceId): Notebook;
  /**
   * Reads the notes again (another device may have changed the files): one Space's notebook if kept, else every one
   * kept.
   */
  refresh(space?: SpaceId): Promise<void>;
  /** Writes what was typed in these Spaces' notebooks; answers the notes still not written after. */
  saveAll(spaces: readonly SpaceId[]): Promise<Unsaved[]>;
  /**
   * Saves every note's unsaved text, and keeps in the device folder what could not be saved (the window is closing).
   */
  flush(): Promise<void>;
  /** Lets go of the notebooks of Spaces not in `live`, rescuing what was typed in them. */
  keepSpaces(live: ReadonlySet<SpaceId>): void;
  /**
   * Rescues the text this device keeps for these gone Spaces (a failed rescue's, or an earlier session's); never
   * rejects.
   */
  rescueStashes(gone: ReadonlySet<SpaceId>): Promise<void>;
  /** The learner erased these Spaces here: their notebooks and kept text go, unrescued. */
  discard(gone: ReadonlySet<SpaceId>): Promise<void>;
}

/** Where a gone Space's unsaved text goes. */
interface Rescue {
  /** Keeps the text where the learner will find it; rejects if it could not. */
  keep(space: SpaceId, drafts: Stash): Promise<void>;
  /** A Space's text was kept. */
  kept(space: SpaceId): void;
  /** Keeping it failed: it stays on this device, and is tried again at the next start. */
  notKept(space: SpaceId): void;
}

interface NotebooksDeps {
  record(): LearningRecord | null;
  /** A Space's notes as the window's reading of the record lists them, so the logs are not read again. */
  notes?(space: SpaceId): Promise<NoteCard[]>;
  device: NotesDevice;
  now(): number;
  /** A note was opened or closed, which may change what an answer counts for. */
  readsChanged(): void;
  rescue: Rescue;
}

export function createNotebooks(deps: NotebooksDeps): Notebooks {
  const kept = new Map<SpaceId, Notebook>();
  /** Each Space's rescue (or discard), one after another. */
  const rescuing = new Map<SpaceId, Promise<void>>();
  const inTurn = (space: SpaceId, run: () => Promise<void>): Promise<void> => {
    const next = (rescuing.get(space) ?? Promise.resolve()).then(run);
    rescuing.set(space, next);
    return next;
  };
  /** The drafts each Space's rescues were given this session, by note, text and base: none is given twice. */
  const given = new Map<SpaceId, Set<string>>();

  function rescue(space: SpaceId, typed: Stash): Promise<void> {
    return inTurn(space, async () => {
      const drafts = { ...(await deps.device.readStash(space)), ...typed };
      const done = given.get(space) ?? new Set<string>();
      given.set(space, done);
      const fresh = new Map<string, { readonly id: string; readonly draft: Stash[string] }>();
      for (const [key, d] of Object.entries(drafts)) {
        const id = JSON.stringify([key, d.text, d.base]);
        if (!done.has(id)) fresh.set(key, { id, draft: d });
      }
      if (fresh.size === 0) return;
      // On the device first, so a failure or a sweep cannot lose it.
      if (Object.keys(typed).length > 0) {
        deps.device.writeStash(space, drafts);
        await deps.device.flush();
      }
      for (const { id } of fresh.values()) done.add(id);
      try {
        await deps.rescue.keep(space, Object.fromEntries([...fresh].map(([key, f]) => [key, f.draft])));
      } catch {
        deps.rescue.notKept(space);
        return;
      }
      deps.rescue.kept(space);
      deps.device.writeStash(space, Object.fromEntries(Object.entries(drafts).filter(([key]) => !fresh.has(key))));
      await deps.device.flush();
    });
  }

  return {
    get(space) {
      let nb = kept.get(space);
      if (!nb) {
        const record = deps.record();
        if (!record) throw new Error("the record is not open");
        const notes = deps.notes;
        nb = createNotebook({
          space: record.space(space),
          spaceId: space,
          device: deps.device,
          now: deps.now,
          ...(notes ? { list: () => notes(space) } : {}),
        });
        kept.set(space, nb);
        let seen = deps.device.get().reads;
        nb.subscribe(() => {
          if (deps.device.get().reads === seen) return;
          seen = deps.device.get().reads;
          deps.readsChanged();
        });
        void nb.refresh();
      }
      return nb;
    },
    async refresh(space) {
      if (space === undefined) await Promise.all([...kept.values()].map((nb) => nb.refresh()));
      else await kept.get(space)?.refresh();
    },
    async saveAll(spaces) {
      return (await Promise.all(spaces.flatMap((s) => kept.get(s)?.saveAll() ?? []))).flat();
    },
    async flush() {
      await Promise.all([...kept.values()].map((nb) => nb.saveAll()));
      await deps.device.flush();
    },
    keepSpaces(live) {
      for (const [id, nb] of [...kept]) {
        if (live.has(id)) continue;
        kept.delete(id);
        void rescue(id, nb.drafts());
      }
    },
    async rescueStashes(gone) {
      // A Space whose notebook is kept is rescued with it, once `keepSpaces` lets it go.
      await Promise.all([...gone].filter((s) => !kept.has(s)).map((s) => rescue(s, {})));
    },
    async discard(gone) {
      await Promise.all(
        [...gone].map((s) => {
          kept.delete(s);
          return inTurn(s, async () => {
            deps.device.writeStash(s, {});
            await deps.device.flush();
          });
        }),
      );
    },
  };
}
