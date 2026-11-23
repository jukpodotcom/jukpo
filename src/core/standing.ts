/**
 * How well an idea stands, as the screens say it: "Holding", "Learning", "Next" or not started.
 * One place decides it (a learning-design question, not a drawing): the UI only draws the
 * answer. Until the record keeps how well an idea is known over time (scheduling, which comes
 * with working on ideas), an idea that was mastered is holding, one that was opened is
 * learning, and the first idea in the Space's order that has not been opened is next.
 *
 * What a caller may rely on: `nextIdea` is the first idea, area by area, that is neither
 * opened nor mastered (null when there is none), and an idea is `next` only if it is that one.
 */
import type { AreaView, IdeaView } from "./replay";

export type Standing = "holding" | "learning" | "next" | "none";

export function nextIdea(areas: readonly AreaView[]): { idea: IdeaView; area: AreaView } | null {
  for (const area of areas) for (const idea of area.ideas) if (!idea.opened && !idea.mastered) return { idea, area };
  return null;
}

export const standingOf = (idea: Pick<IdeaView, "opened" | "mastered">, isNext: boolean): Standing => (idea.mastered ? "holding" : isNext ? "next" : idea.opened ? "learning" : "none");

/**
 * Whether an idea has key points ready to be asked now. Ideas have no standings
 * over time yet (scheduling comes with working on ideas), so none is ever ready;
 * the notes' "reading this makes answers practice" line waits on this, and
 * becomes real the day this does.
 */
export const hasReadyPoints = (idea: Pick<IdeaView, "keyPoints">): boolean => idea.keyPoints.length < 0;
