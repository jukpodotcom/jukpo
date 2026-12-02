/**
 * A Space's notes, read and written by the file rules of notes.ts. Hides that a Space made by a split carries the notes
 * its source gave it, copied again wherever missing whenever they are read, and that a split idea shows its source's
 * note until it has its own.
 */
import { spaceHome, type Scope } from "./log";
import type { Fold } from "./fold";
import { withPrefix } from "./entity-id";
import { str } from "./schema";
import type { IdeaId } from "../ids";
import {
  copyNotesToSplitSpace,
  ideaNotes,
  listNotes,
  readNote,
  SPACE_NOTEBOOK,
  startNote,
  writeNote,
  type Note,
  type NoteCard,
  type NoteRef,
} from "../notes/notes";
import { learningOf } from "../learning";
import { dayOf } from "./calendar";
import { ideaIn, ideasOf, UNSORTED, view, whole, type SpaceState } from "./replay";
import type { SpaceAccess } from "./space-access";

/** A Space's notes: the notebook and each idea's. */
export interface SpaceNotes {
  /** A note as it is on disk, with what to hand back to write it. */
  read(ref: NoteRef): Promise<Note>;
  /** Makes the note's file, titled, if there is none; returns it. */
  start(ref: NoteRef): Promise<Note>;
  /** Writes the note if the file is still `read`; false if it changed meanwhile (nothing is written). */
  write(ref: NoteRef, text: string, read: Note): Promise<boolean>;
  /** Ideas that have a note but are no longer in the Space, for "Notes from removed ideas". */
  removed(): Promise<{ idea: IdeaId; title: string }[]>;
  /**
   * Every note of the Space, as the notes panel lists them: the notebook, each idea's in order, then the removed ones
   * (notes.ts).
   */
  list(): Promise<NoteCard[]>;
}

/** A Space's notes, and every note card against the Space as its fold holds it now (`OpenSpace.heldNotes`). */
export function openNotes(s: SpaceAccess): {
  notes: SpaceNotes;
  held(refresh: (other: Scope) => Promise<unknown>): Promise<NoteCard[]>;
} {
  const { id, ctx, rules, home, read, write } = s;
  /**
   * A Space made by a Space split holds the notes of what the split gave it: each live idea's note, the notebook, and
   * (in the first of the new Spaces, by id) the notes of removed ideas. They are copied when the split is written and
   * again, only where missing, whenever this Space's notes are read, so a copy that was cut short, or a device that had
   * not seen the split, loses nothing.
   */
  const catchUpSplitNotes = async (
    state: SpaceState,
    fold: Fold,
    refresh: (other: Scope) => Promise<unknown> = (other) => other.refresh(),
  ): Promise<void> => {
    if (state.status !== "live" || state.readOnly || ctx.frozen) return;
    const source = [...fold.splitInto].find(([, into]) => into.has(id))?.[0];
    if (!source) return;
    const siblings = [...(fold.splitInto.get(source) ?? [])].sort();
    const mine = new Set<string>(ideasOf(state).map((i) => i.id));
    const elsewhere = new Set<string>();
    for (const sibling of siblings) {
      if (sibling === id) continue;
      await refresh(ctx.scope(sibling));
      // `whole`: an archived sibling's ideas are hidden, not removed, and their notes are its own once it is
      // unarchived.
      for (const i of ideasOf(whole(ctx.scope(sibling).fold, sibling, rules))) elsewhere.add(i.id);
    }
    await refresh(ctx.scope(source));
    const origin = view(ctx.scope(source).fold, source, rules);
    const firstOfSiblings = siblings[0] === id;
    const wanted = (await ideaNotes(ctx.port, spaceHome(source))).filter(
      (idea) => mine.has(idea) || (firstOfSiblings && !elsewhere.has(idea)),
    );
    const created = state.created ?? ctx.port.clock.now();
    await copyNotesToSplitSpace(
      ctx.port,
      { home: spaceHome(source), title: origin.title },
      { home, title: state.title },
      wanted,
      dayOf(created, ctx.port.clock.utcOffset(created)),
    );
  };

  /** The idea this one was split from, whose note it shows until it has its own. */
  const originId = (origin: string | null | undefined): IdeaId | null => (origin ? withPrefix("i", origin) : null);
  const originOf = (fold: Fold, idea: IdeaId): IdeaId | null => originId(fold.entities.get(idea)?.origin);

  /**
   * Every note of the Space, against `state` and `fold`; in the queue. `refresh` is how its source's and siblings'
   * scopes are brought up to date.
   */
  const cardsOf = async (
    state: SpaceState,
    fold: Fold,
    refresh?: (other: Scope) => Promise<unknown>,
  ): Promise<NoteCard[]> => {
    await catchUpSplitNotes(state, fold, refresh);
    const learning = learningOf(state, rules, ctx.port.clock.now());
    const ideas = state.areas.flatMap((area) =>
      area.ideas.map((i) => ({
        id: i.id,
        title: i.title,
        area: area.id === UNSORTED ? null : area.title,
        origin: originOf(fold, i.id),
        ready: learning.ideas.get(i.id)?.points.some((p) => p.ready) ?? false,
      })),
    );
    const live = new Set(ideas.map((i) => i.id));
    const removed = (await ideaNotes(ctx.port, home))
      .filter((i) => !live.has(i))
      .map((idea) => ({ idea, title: fold.entities.get(idea)?.get("title", str) ?? "" }));
    return listNotes(ctx.port, home, state, ideas, removed);
  };

  return {
    notes: {
      read: (ref) =>
        read(
          async (state, fold) => (
            await catchUpSplitNotes(state, fold),
            readNote(ctx.port, home, ref, ref === SPACE_NOTEBOOK ? null : originOf(fold, ref.idea))
          ),
        ),
      start: (ref) =>
        write(
          async (state, fold) => (
            await catchUpSplitNotes(state, fold),
            startNote(
              ctx.port,
              home,
              ref,
              ref === SPACE_NOTEBOOK ? state.title : (ideaIn(state, ref.idea)?.title ?? ""),
              ref === SPACE_NOTEBOOK ? null : originOf(fold, ref.idea),
            )
          ),
        ),
      write: (ref, text, noteRead) => write(() => writeNote(ctx.port, home, ref, text, noteRead)),
      list: () => read((state, fold) => cardsOf(state, fold)),
      removed: () =>
        read(async (state, fold) => {
          await catchUpSplitNotes(state, fold);
          const live = new Set(ideasOf(state).map((i) => i.id));
          return (await ideaNotes(ctx.port, home))
            .filter((i) => !live.has(i))
            .map((idea) => ({ idea, title: fold.entities.get(idea)?.get("title", str) ?? "" }));
        }),
    },
    held: (refresh) => cardsOf(s.current(), ctx.scope(id).fold, refresh),
  };
}
