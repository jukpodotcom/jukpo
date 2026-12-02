/**
 * The notes as the window works with them: the panel, each Space's notebook, exporting, and the rule that an answer
 * counts only after the idea's material was read lately. Panel state is remembered on this device. Hides that what was
 * typed in a Space that sync took away is rescued into the record's folder and the learner told once, that an export
 * saves what was typed first and refuses to write files that would not hold it, and the rules' reading window. No
 * method throws; a failure is `snapshot().notice`.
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
  /** A Space's notebook, made when first asked for and kept while the window and the Space live. */
  notebook(space: SpaceId): Notebook;
  setOpen(open: boolean): void;
  /** Sets the panel's width (within its bounds) and remembers it: call it when a resize ends, not on every move. */
  setWidth(px: number): void;
  /** Makes an idea's note if it has none, opens the panel and brings the note into view. */
  add(space: SpaceId, idea: IdeaId): Promise<void>;
  /** Takes a highlight off an idea of the Space, including one made on an earlier lesson. */
  removeHighlight(space: SpaceId, highlight: EventId): Promise<void>;
  /**
   * Writes notes as Markdown files into a folder the learner picks, what was typed saved first. Where they went, or
   * null if they cancelled, it failed, or typed text could not be saved (`notice` says).
   */
  export(scope: ExportScope): Promise<string | null>;
  /**
   * Whether an idea's material was read within the rules' window, and until when: what an answer asks before it counts.
   * Device-local; null if not.
   */
  recentRead(space: SpaceId, idea: IdeaId): Recent | null;
  readsHint(): string;
  /** Dismisses All notes' first-visit line for good on this device. */
  dismissPageHint(): void;
  /** Saves every note's unsaved text, and keeps in the device folder what could not be saved. */
  flush(): Promise<void>;
}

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
  /** A note was opened or closed, which may change what an answer counts for. */
  readonly readsChanged: () => void;
  /** The Spaces All notes holds, in its order: what exporting everything writes. */
  readonly allNotes: () => Promise<SpaceId[]>;
}

export function createNotes({ port, state, listing, device, rules, readsChanged, allNotes }: NotesDeps): NotesKeeper {
  const { clock } = port;
  const named = (id: SpaceId) => listing.title(id) ?? "a Space";
  const notebooks = createNotebooks({
    record: () => listing.record(),
    notes: async (space) => (await listing.reading())?.notes(space) ?? [],
    device,
    now: () => clock.now(),
    readsChanged,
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
        // Typed text is written first, so the files are what the learner sees; text that could not be written stops
        // the export, as the files would not hold it.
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
