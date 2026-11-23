/** The words the window uses for its own things, in one place: the learning design's (Space, area, idea, key point). */
export const WORDS = {
  home: "Home",
  spaces: "Spaces",
  newSpace: "New space",
  newFolder: "New folder",
  settings: "Settings",
  search: "Search",
  moveOut: "Move out of folder",
} as const;

/** The levels of an idea, as the screens say them. */
export const LEVEL_WORDS = { new: "New", learning: "Learning", learned: "Learned", holding: "Holding", mastered: "Mastered" } as const;
export const WORTH_REVISITING = "Worth revisiting";

const DAY = 86_400_000;
/** "Remembered for 5 weeks": the longest gap the idea's weakest key point has been recalled across. */
export function rememberedFor(ms: number): string {
  const days = Math.max(1, Math.round(ms / DAY));
  const [n, unit] = days >= 60 ? [Math.round(days / 30), "month"] : days >= 14 ? [Math.round(days / 7), "week"] : [days, "day"];
  return `Remembered for ${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** "In progress · 2 cards left": an idea whose lesson was left halfway. */
export const cardsLeft = (lesson: { cardsRead: number; cards: number }): string => {
  const n = lesson.cards - lesson.cardsRead;
  return `In progress · ${n} card${n === 1 ? "" : "s"} left`;
};
