/**
 * One Space of the learning record: its state, and every way to change it, in four parts: `outline`, `teaching`,
 * `evidence` and `notes`. Edits are intent methods and `set(id, change)`, each run in the record's queue
 * (docs/decisions/0005-intents-and-sessions.md).
 *
 * Callers may rely on: an edit never fails because of what another device did (replay repairs it); a Space that is not
 * live or was made by a newer Jukpo throws `RecordError("read-only")` and writes nothing, one waiting for its first
 * event throws "not-found"; an edit either throws and writes nothing or writes and answers; `state()` is the replay of
 * everything on disk now, the same object until something changes.
 */
import type { Ctx } from "./context";
import { historyOf, type HistoryEntry } from "./history";
import { readEvents, type Scope } from "./log";
import type { SpaceId } from "../ids";
import type { NoteCard } from "../notes/notes";
import { ideasOf, type SpaceState } from "./replay";
import type { Rules } from "../learning/rules";
import { openAccess } from "./space-access";
import { openOutline, type SpaceOutline } from "./space-outline";
import { openTeaching, type SpaceTeaching } from "./space-teaching";
import { openEvidence, type SpaceEvidence } from "./space-evidence";
import { openNotes, type SpaceNotes } from "./space-notes";

export interface SpaceHandle {
  readonly id: SpaceId;
  /** The Space as it is on disk now. */
  state(): Promise<SpaceState>;
  /** What happened to the Space, as lines a person reads (history.ts), oldest first. */
  history(): Promise<HistoryEntry[]>;
  readonly outline: SpaceOutline;
  readonly teaching: SpaceTeaching;
  readonly evidence: SpaceEvidence;
  readonly notes: SpaceNotes;
}

/**
 * A Space's handle, and for the record's own reading (record.ts) the Space as its fold holds it now, nothing read from
 * disk: `held()` is called only in the record's queue, so it never sees half an operation.
 */
export interface OpenSpace {
  readonly handle: SpaceHandle;
  held(): SpaceState;
  /**
   * `handle.notes.list()` against `held()`, its source's and siblings' scopes brought up to date by `refresh` (the
   * reading's rule).
   */
  heldNotes(refresh: (other: Scope) => Promise<unknown>): Promise<NoteCard[]>;
}

export function openSpace(ctx: Ctx, id: SpaceId, rules: Rules): OpenSpace {
  const s = openAccess(ctx, id, rules);
  const { read, homes } = s;
  const notes = openNotes(s);
  const handle: SpaceHandle = {
    id,
    state: () => read((state) => state),
    // An answer's idea is offered to open only while this Space is live and holds it.
    history: () =>
      read(async (state) => {
        const live = new Set<string>(state.status === "live" ? ideasOf(state).map((i) => i.id) : []);
        return historyOf(await readEvents(ctx.port, homes()), { space: id, opens: (idea) => live.has(idea) });
      }),
    outline: openOutline(s),
    teaching: openTeaching(s),
    evidence: openEvidence(s),
    notes: notes.notes,
  };
  return { handle, held: s.current, heldNotes: notes.held };
}
