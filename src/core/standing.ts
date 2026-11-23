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
