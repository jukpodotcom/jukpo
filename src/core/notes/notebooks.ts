/**
 * The notebooks of the window: one per Space whose notes panel has been drawn (notebook.ts), made
 * when first asked for and kept while the window lives and the Space does.
 *
 * Hides: the keeping (a Space's notebook is the same object every time, so the panel finds its drafts
 * and the note it showed as they were on another page of the Space); that a note opened or closed
 * changes what an answer counts for (the 30-minute rule), said through `readsChanged`; how the window's
 * closing saves (what was typed is kept in the device folder first, before anything is waited for, as a
 * reload gives no time; a save that then succeeds clears it again); and that a Space gone from the
 * record takes its notebook with it, while what was typed in it is handed to `rescue` to keep
 * (`rescued` says which Space had any).
 *
 * What a caller may rely on: `get` throws only when the record is not open; nothing else throws.
 */
import type { SpaceId } from "../ids";
import type { LearningRecord } from "../record/record";
import { createNotebook, type Notebook, type Unsaved } from "./notebook";
import type { NotesDevice, Stash } from "./notes-device";
import type { NoteCard } from "./notes";

interface Notebooks {
  /** A Space's notebook, made (and read) when first asked for. */
  get(space: SpaceId): Notebook;
  /** Reads the notes again (files another device may have changed): one Space's notebook if it is kept, else every one kept. */
  refresh(space?: SpaceId): Promise<void>;
  /** Writes what was typed in these Spaces' notebooks (those kept: nothing is typed in one never drawn); answers the notes still not written after. */
  saveAll(spaces: readonly SpaceId[]): Promise<Unsaved[]>;
  /** Saves every note's unsaved text, and keeps in the device folder what could not be saved (the window is closing or reloading). */
  flush(): Promise<void>;
  /** Lets go of the notebooks of Spaces not in `live`; for each that had unsaved text, `rescue` keeps it and `rescued` is called; if keeping it failed, `notKept` is. */
  keepSpaces(live: ReadonlySet<SpaceId>, rescue: (space: SpaceId, drafts: Stash) => Promise<void>, rescued: (space: SpaceId) => void, notKept: (space: SpaceId) => void): void;
}

interface NotebooksDeps {
  record(): LearningRecord | null;
  /** A Space's notes as the window's reading of the record lists them (the Space's logs are not read again for them). */
  notes?(space: SpaceId): Promise<NoteCard[]>;
  device: NotesDevice;
  now(): number;
  /** The device's reads changed (a note opened or closed): what an answer counts for may have too. */
  readsChanged(): void;
}

export function createNotebooks(deps: NotebooksDeps): Notebooks {
  const kept = new Map<SpaceId, Notebook>();
  return {
    get(space) {
      let nb = kept.get(space);
      if (!nb) {
        const record = deps.record();
        if (!record) throw new Error("the record is not open");
        const notes = deps.notes;
        nb = createNotebook({ space: record.space(space), spaceId: space, device: deps.device, now: deps.now, ...(notes ? { list: () => notes(space) } : {}) });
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
      const all = [...kept.values()];
      const stashed = all.map((nb) => nb.stash());
      await Promise.all(all.map((nb) => nb.saveAll()));
      await Promise.all(stashed);
      await deps.device.flush();
    },
    keepSpaces(live, rescue, rescued, notKept) {
      for (const [id, nb] of [...kept]) {
        if (live.has(id)) continue;
        kept.delete(id);
        nb.orphan((drafts) => rescue(id, drafts)).then(
          (had) => {
            if (had) rescued(id);
          },
          () => notKept(id),
        );
      }
    },
  };
}
