/**
 * The notes as the window works with them: the notes panel beside a Space's pages, each Space's notebook, exporting
 * them, and the rule that an answer counts only after the idea's material was read lately.
 *
 * Owns: the notebooks the window keeps (notes/notebooks), the panel's open state and width and All notes' first-visit
 * line (`snapshot().notesOpen`, `notesWidth`, `notesPageHint`, remembered on this device), and what an export writes.
 * Hides: that what was typed in a Space that sync took away is rescued into the record's folder (notes/rescued), named
 * for the learner's day, and the learner told once; that an export saves what was typed first and refuses to write a
 * file that would not hold it; and the window the rules name for a read to count (notes/reads). A caller may rely on:
 * no method throws; a failure is `snapshot().notice`.
 */
import type { EventId, IdeaId, SpaceId } from "../ids";
import type { Rules } from "../learning/rules";
import { learnerMessage } from "../learner-message";
import { exportEverything, exportNotice, exportSpace, NOTE_GONE, readExported, unsavedNotice } from "../notes/export";
import type { Notebook } from "../notes/notebook";
import { createNotebooks, type Notebooks } from "../notes/notebooks";
import { panelWidth, type NotesDevice } from "../notes/notes-device";
import { hintText, readLately, type Recent } from "../notes/reads";
import { RESCUED_FOLDER, rescueNotes } from "../notes/rescued";
import type { Port } from "../port";
import { dayOf } from "../record/calendar";
import type { Listing } from "./listing";
import type { WindowState } from "./state";

/** What an export takes: one note ("space" is the notebook), one Space's notes, or every Space's. */
export type ExportScope = { readonly space: SpaceId; readonly note?: string } | "everything";

export interface WindowNotes {
  /**
   * A Space's notebook (its notes panel's state), made when first asked for and kept while the window lives and the
   * Space does.
   */
  notebook(space: SpaceId): Notebook;
  /** Opens or closes the notes panel, and remembers it. */
  setOpen(open: boolean): void;
  /**
   * Sets the panel's width (brought within its bounds) and remembers it: call it when a resize ends, not on every move.
   */
  setWidth(px: number): void;
  /** Makes an idea's note if it has none, opens the panel and brings the note into view. */
  add(space: SpaceId, idea: IdeaId): Promise<void>;
  /**
   * Takes a highlight off an idea of the Space (the notes panel lists them all, including those made on an earlier
   * lesson).
   */
  removeHighlight(space: SpaceId, highlight: EventId): Promise<void>;
  /**
   * Writes notes as Markdown files into a folder the learner picks (one note, a Space's, or every Space's; an idea's
   * highlights at the end of its file; what was typed saved first); where they went, or null if they cancelled, it
   * failed, or what was typed in a note it takes could not be saved (then `notice` says).
   */
  export(scope: ExportScope): Promise<string | null>;
  /**
   * Whether an idea's material (its note, or its Space's notebook) was read within the rules' window, and until when:
   * what an answer on the idea asks before it counts. Device-local; null if not.
   */
  recentRead(space: SpaceId, idea: IdeaId): Recent | null;
  /** The line that tells the learner the rule, with the window the rules name. */
  readsHint(): string;
  /** All notes' first-visit line is dismissed, for good on this device. */
  dismissPageHint(): void;
  /**
   * Saves every note's unsaved text, and keeps in the device folder what could not be saved (the window is closing or
   * reloading).
   */
  flush(): Promise<void>;
}

/** The notes the window calls, and the notebooks the rest of the workspace keeps in step with the record. */
export interface NotesKeeper {
  readonly notes: WindowNotes;
  readonly notebooks: Notebooks;
}

export interface NotesDeps {
  readonly port: Pick<Port, "record" | "clock" | "shell">;
  readonly state: WindowState;
  readonly listing: Listing;
  readonly device: NotesDevice;
  readonly rules: () => Rules;
  /** The device's reads changed (a note opened or closed): what an answer counts for may have too. */
  readonly readsChanged: () => void;
  /** The Spaces All notes holds, in its order: what exporting everything writes (pages.ts). */
  readonly allNotes: () => Promise<SpaceId[]>;
}

export function createNotes({ port, state, listing, device, rules, readsChanged, allNotes }: NotesDeps): NotesKeeper {
  const { clock } = port;
  const named = (id: SpaceId) => listing.title(id) ?? "a Space";
  // A notebook lists its notes from the reading shown (its Space's logs are not read again for them; the note files are
  // listed fresh).
  const notebooks = createNotebooks({
    record: () => listing.record(),
    notes: async (space) => (await listing.reading())?.notes(space) ?? [],
    device,
    now: () => clock.now(),
    // A note opened or closed changes what an answer counts for: the question on the idea page says so at once.
    readsChanged,
    // What was typed in a Space that sync took away is not lost with it, and the learner is told once. The file is
    // named for the learner's day, as Home and History say it.
    rescue: {
      async keep(id, drafts) {
        const at = clock.now();
        await rescueNotes(port.record, listing.title(id) ?? "", drafts, dayOf(at, clock.utcOffset(at)));
      },
      kept: (id) => state.set({ notice: `Your unsaved note for “${named(id)}” was saved to ${RESCUED_FOLDER}.` }),
      notKept: (id) =>
        state.set({
          notice:
            `Your unsaved note for “${named(id)}” could not be saved to ${RESCUED_FOLDER} yet. ` +
            "It is kept on this device and tried again at the next start.",
        }),
    },
  });

  function setOpen(open: boolean): void {
    if (state.snapshot().notesOpen === open) return;
    state.set({ notesOpen: open });
    device.update((d) => ({ ...d, panelOpen: open }));
  }

  const notes: WindowNotes = {
    notebook: (space) => notebooks.get(space),
    setOpen,
    setWidth(px) {
      const notesWidth = panelWidth(px);
      if (state.snapshot().notesWidth === notesWidth) return;
      state.set({ notesWidth });
      device.update((d) => ({ ...d, panelWidth: notesWidth }));
    },
    async add(space, idea) {
      if (!listing.record()) return;
      setOpen(true);
      await notebooks.get(space).add(idea);
    },
    async removeHighlight(space, highlight) {
      const record = listing.record();
      if (!record) return;
      try {
        await record.space(space).evidence.unhighlight(highlight);
        await listing.read();
      } catch (e) {
        state.set({ notice: learnerMessage(e) });
      }
    },
    async export(scope) {
      const r = listing.record();
      if (!r) return null;
      try {
        state.set({ notice: null });
        const spaces = scope === "everything" ? await allNotes() : [scope.space];
        // What was typed is written first, so the files are what the learner sees; the notes are read from the record
        // after. Text that could not be written (changed elsewhere, a failed save) in a note this export takes stops
        // it: the files would not hold it.
        const unsaved = (await notebooks.saveAll(spaces)).filter(
          (u) => scope === "everything" || scope.note === undefined || u.key === scope.note,
        );
        if (unsaved.length > 0) {
          state.set({ notice: unsavedNotice(unsaved.map((u) => u.title)) });
          return null;
        }
        const out =
          scope === "everything"
            ? exportEverything(await Promise.all(spaces.map((s) => readExported(r.space(s)))))
            : exportSpace(await readExported(r.space(scope.space)), scope.note);
        if (!out) {
          state.set({ notice: NOTE_GONE });
          return null;
        }
        return await port.shell.exportNotes(out.folder, out.files);
      } catch (e) {
        state.set({ notice: exportNotice(e) });
        return null;
      }
    },
    recentRead: (space, idea) =>
      readLately(device.get().reads, space, idea, clock.now(), rules().notesMinutes * 60_000),
    readsHint: () => hintText(rules().notesMinutes),
    dismissPageHint() {
      if (!state.snapshot().notesPageHint) return;
      state.set({ notesPageHint: false });
      device.update((d) => ({ ...d, pageHintDismissed: true }));
    },
    flush: () => notebooks.flush(),
  };
  return { notes, notebooks };
}
