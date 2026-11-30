/**
 * Highlights and their margin notes, made on the card on screen.
 *
 * Hides: which card counts as on screen (the step's, a reading's, or one looked at again), how long a quote and a note may
 * be (longer is cut, not refused), and that the same words at the same place with nothing new beside them are the
 * highlight already there rather than a second one.
 *
 * What a caller may rely on: a highlight is written to the Space it was made in, whatever is open by the time it is
 * written; a margin note that cannot be saved says so (false) and keeps nothing half-written.
 */
import { ideaIn } from "../record/replay";
import type { Screen } from "./screen";
import type { Study, StudyDeps } from "./study";

/** What a highlight keeps: a sentence or two, and the words written beside it. Longer is cut, not refused. */
export const MAX_QUOTE = 600;
export const MAX_MARGIN_NOTE = 1000;

export function createHighlighting(screen: Screen, deps: Pick<StudyDeps, "record" | "changed">): Pick<Study, "highlight" | "margin" | "unhighlight"> {
  const { intent, spaceOf } = screen;
  return {
  highlight: (card, quote, note, place) => intent(async (c) => {
    const step = c.s.step;
    // A card looked at again is a card on screen.
    const look = c.s.look?.kind === "card" ? c.s.look : null;
    const lesson = look ? look.lesson : step.kind === "card" || step.kind === "reading" ? step.lesson : null;
    const there = look ? look.id === card : step.kind === "card" ? step.id === card : step.kind === "reading" ? step.cards.some((x) => x.id === card) : false;
    const words = quote.replace(/\s+/g, " ").trim().slice(0, MAX_QUOTE);
    // The Space it is made in, taken now: another idea may be open by the time it is written.
    const handle = spaceOf();
    if (!handle || !lesson || !there || words === "") return null;
    const margin = note?.trim().slice(0, MAX_MARGIN_NOTE);
    // The same words at the same place are already highlighted: with nothing new to write beside them, that highlight is the
    // one. In one lesson the text is the same, so the appearance alone says the place; one without a place is at the first.
    const had = ideaIn(await handle.state(), c.s.idea)?.highlights ?? [];
    const same = margin ? undefined : had.find((h) => h.card === card && h.lesson === lesson && h.quote === words && (h.place?.n ?? 0) === (place?.n ?? 0));
    if (same) return same.id;
    const id = await handle.highlight({ idea: c.s.idea, lesson, card, quote: words, ...(margin ? { note: margin } : {}), ...(place ? { place: { n: place.n, before: place.before, after: place.after } } : {}) });
    await deps.changed();
    return id;
  }, null),

  async margin(space, highlight, note) {
    const handle = deps.record()?.space(space);
    if (!handle) return false;
    try {
      // Nothing changed is nothing written (the record decides, in one step with the write).
      await handle.margin(highlight, note.trim().slice(0, MAX_MARGIN_NOTE));
      await deps.changed();
      return true;
    } catch {
      // The box keeps the words and says they are not saved; its next save tries again.
      return false;
    }
  },

  unhighlight: (highlight) => intent(async () => {
    await spaceOf()!.unhighlight(highlight);
    await deps.changed();
  }),
  };
}
