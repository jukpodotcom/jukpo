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

/** The framing above a lesson's opening problem: why it is there, and that it is not marked. */
export const WARM_UP = {
  eyebrow: "Warm-up",
  line: "Before the lesson, have a go at this. It isn't marked \u2014 a first guess helps the lesson stick.",
} as const;

/** What the warm-up says back once a guess is given, and beside the lesson after the last card. */
export const GUESS = {
  label: "Your guess",
  held: "Good \u2014 hold on to that. The lesson answers this; you\u2019ll compare at the end.",
  start: "Start the lesson",
  compareTitle: "Your guess, and what the lesson says",
  problem: "The problem",
  comparing: "Comparing\u2026",
  next: "Continue",
} as const;

/** The self-marking step after a typed answer: what the learner is asked to do, in the order they do it. */
export const SELF_MARK = {
  title: "Mark your answer",
  instruction: "Compare your answer with a good one. Tick each idea your answer included.",
  yours: "Your answer",
  good: "A good answer",
  change: "Change",
  save: "Save my marks",
  grader: "A grader also reads your answer; if you two differ, the lower mark counts.",
} as const;

/** The mark a point's ticks work out to, in words beside the point: "→ Got it". */
export const markResult = (word: string): string => `→ ${word}`;
