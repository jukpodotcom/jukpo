/**
 * Highlights and their margin notes, made on the card on screen.
 *
 * Hides: which card counts as on screen (the step's, a reading's, or one looked at again), how long a quote and a note
 * may be (longer is cut, not refused), that the same words at the same place with nothing new beside them are the
 * highlight already there rather than a second one, and the words of a highlight's note box until they are written
 * (note-saver.ts), kept by Space and highlight for as long as they are not, whatever the box or the page does.
 *
 * What a caller may rely on: a highlight is written to the Space it was made in, whatever is open by the time it is
 * written. A margin note's words are the session's, not the box's: a box put away with words its save could not write
 * (or is still writing) leaves them here, the next box opened on that highlight holds them and says they are not saved,
 * and `saveMargins` (the window going) tries every one again. A box whose words are all written is forgotten once it is
 * put away, so the next one starts from what the record holds.
 */
import type { CardId, EventId, SpaceId } from "../ids";
import { ideaIn } from "../record/replay";
import { noteSaver, type SaveState } from "./note-saver";
import type { Screen } from "./screen";
import type { HighlightPlace } from "../types";
import type { StudyDeps } from "./study";

/** What a highlight keeps: a sentence or two, and the words written beside it. Longer is cut, not refused. */
export const MAX_QUOTE = 600;
export const MAX_MARGIN_NOTE = 1000;

/** A highlight's note box, as the session keeps it (`StudyHighlights.marginNote`). */
export interface MarginNote {
  /** The words in the box. */
  text(): string;
  /** Whether those words are written ("failed": a save of them could not be; the next `save` tries again). */
  state(): SaveState;
  /** The box's words now. */
  type(text: string): void;
  /** Writes the words, if they are not saved; resolves when this and every save before it are done. Never rejects. */
  save(): Promise<void>;
  /** `listener` is told whenever `text()` or `state()` may have moved; returns how to stop (the box is put away). */
  subscribe(listener: () => void): () => void;
}

/** Highlights and margin notes on the card on screen (`Study.highlights`). */
export interface StudyHighlights {
  /**
   * Highlights a passage of the card on screen, with a margin note if the learner wrote one, at `place` (which
   * appearance of the words; none: the first). Kept with the idea and the lesson it was made on. Says which highlight
   * holds the words (the one already there, if the same words at the same place are highlighted with nothing beside
   * them), or null if nothing was kept (no card on screen, no words, or the write failed: the page's error says so).
   */
  add(card: CardId, quote: string, note?: string, place?: HighlightPlace): Promise<EventId | null>;
  /** Takes a highlight (or margin note) off. */
  remove(highlight: EventId): Promise<void>;
  /**
   * The note box of a highlight of `space`, whose words the record holds as `saved`: it holds the words a box put away
   * before could not write, if there are any (they stay the session's, kept by Space and highlight), else `saved`. Its
   * saves go to `space` whichever idea is on screen by then (a box closing as the learner leaves saves too); longer is
   * cut, like a margin note made with the highlight.
   */
  marginNote(space: SpaceId, highlight: EventId, saved: string): MarginNote;
  /**
   * Tries again to write every margin note's words not saved yet (the window is going); resolves when every try is
   * done.
   */
  saveMargins(): Promise<void>;
}

export function createHighlighting(screen: Screen, deps: Pick<StudyDeps, "record" | "changed">): StudyHighlights {
  const { intent, spaceOf, requireSpace } = screen;

  /** Writes a margin note; true once written (or nothing needed writing), false if it could not be. */
  const write =
    (space: SpaceId, highlight: EventId) =>
    async (note: string): Promise<boolean> => {
      const handle = deps.record()?.space(space);
      if (!handle) return false;
      try {
        // Nothing changed is nothing written (the record decides, in one step with the write).
        await handle.evidence.margin(highlight, note.trim().slice(0, MAX_MARGIN_NOTE));
        await deps.changed();
        return true;
      } catch {
        return false;
      }
    };

  /** The note boxes whose words are not all written, or that are open: by Space and highlight. */
  const notes = new Map<string, MarginNote>();

  return {
    add: (card, quote, note, place) =>
      intent(async (c) => {
        const step = c.s.step;
        // A card looked at again is a card on screen.
        const look = c.s.look?.kind === "card" ? c.s.look : null;
        const lesson = look ? look.lesson : step.kind === "card" || step.kind === "reading" ? step.lesson : null;
        const there = look
          ? look.id === card
          : step.kind === "card"
            ? step.id === card
            : step.kind === "reading"
              ? step.cards.some((x) => x.id === card)
              : false;
        const words = quote.replace(/\s+/g, " ").trim().slice(0, MAX_QUOTE);
        // The Space it is made in, taken now: another idea may be open by the time it is written.
        const handle = spaceOf();
        if (!handle || !lesson || !there || words === "") return null;
        const margin = note?.trim().slice(0, MAX_MARGIN_NOTE);
        // The same words at the same place are already highlighted: with nothing new to write beside them, that
        // highlight is the one. In one lesson the text is the same, so the appearance alone says the place; one without
        // a place is at the first.
        const had = ideaIn(await handle.state(), c.s.idea)?.highlights ?? [];
        const same = margin
          ? undefined
          : had.find(
              (h) =>
                h.card === card && h.lesson === lesson && h.quote === words && (h.place?.n ?? 0) === (place?.n ?? 0),
            );
        if (same) return same.id;
        const id = await handle.evidence.highlight({
          idea: c.s.idea,
          lesson,
          card,
          quote: words,
          ...(margin ? { note: margin } : {}),
          ...(place ? { place: { n: place.n, before: place.before, after: place.after } } : {}),
        });
        await deps.changed();
        return id;
      }, null),

    marginNote(space, highlight, saved) {
      const key = `${space} ${highlight}`;
      const kept = notes.get(key);
      if (kept && kept.state() !== "saved") return kept;
      const listeners = new Set<() => void>();
      // Written and put away: nothing of it is the session's any more.
      const forget = () => {
        if (saver.state() === "saved" && listeners.size === 0 && notes.get(key) === box) notes.delete(key);
      };
      const saver = noteSaver(saved, () => {
        for (const listener of [...listeners]) listener();
        forget();
      });
      const save = write(space, highlight);
      const box: MarginNote = {
        text: saver.text,
        state: saver.state,
        type: saver.type,
        save: () => saver.flush(save),
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
            forget();
          };
        },
      };
      notes.set(key, box);
      return box;
    },

    async saveMargins() {
      await Promise.all([...notes.values()].filter((n) => n.state() !== "saved").map((n) => n.save()));
    },

    remove: (highlight) =>
      intent(async () => {
        await requireSpace().evidence.unhighlight(highlight);
        await deps.changed();
      }),
  };
}
