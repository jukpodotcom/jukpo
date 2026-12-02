/**
 * One Space of the learning record: its state, and every way to change it.
 *
 * A handle has four parts: `outline` (areas, ideas, key points and what is
 * written beside them), `teaching` (lessons, the big picture, questions),
 * `evidence` (what the learner did) and `notes`. Edits are intent methods
 * (`addIdea`, `moveKeyPoint`, `splitIdea`, ...) and `set(id, change)` for a
 * field, not a draft the caller edits; see record.ts for why. Each runs in
 * the record's queue: it reads what is on disk, works out what to say from
 * the Space as it is now (where a new sibling goes, which key points a split
 * carries), appends the events, and returns what it made.
 *
 * Hides: events, clocks, ids, positions and paths. A caller says "move this key
 * point into that idea, after this one" and gets back ids it can hold. What a
 * caller may rely on:
 * - an edit of a thing another device has deleted or moved away is harmless:
 *   replay repairs it (a delete wins, an edit of a gone idea is inert), so an
 *   edit never fails because of what another device did, and no method returns
 *   "conflict";
 * - a Space that is not live (deleted, archived, retired by a split or merge)
 *   or was made by a newer Jukpo, and every Space of a record made by one, is
 *   read-only: every edit, and every note started or written, throws
 *   `RecordError("read-only")` and writes nothing (its notes still read); one
 *   still waiting for its first event throws "not-found" (one rule for all:
 *   `writeRefusal`, context.ts), judged against the Space as the write reads
 *   it, so an archive that arrives meanwhile refuses it too;
 * - an edit has one of two outcomes: it throws, and nothing of it was written;
 *   or its events are written, and it answers. Nothing after the write makes it
 *   throw: a split's or merge's note copies follow it, and one that fails leaves
 *   what the notes read anyway (a split idea shows its source's note until it
 *   has its own; a merged one's note stays among the removed notes);
 * - `state()` is always the replay of everything on disk now (only what changed
 *   is read again), and is the same object until something changes;
 * - notes and generated content are written by the file rules of notes.ts and
 *   content.ts (written once, or only if unchanged since read), never rewritten.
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
