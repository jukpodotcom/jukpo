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
  line: "Before the lesson, have a go at this. It isn't marked \u2014 a first guess helps the lesson stick.",
} as const;

/** What the warm-up says back once a guess is given, and beside the lesson after the last card. */
export const GUESS = {
  label: "Your guess",
  held: "Good \u2014 hold on to that. The lesson answers this; you\u2019ll compare at the end.",
  start: "Start the lesson",
  problem: "The problem",
  comparing: "Comparing\u2026",
  next: "Continue",
} as const;

/** The self-marking step after a typed answer: what the learner is asked to do, in the order they do it. */
export const SELF_MARK = {
  instruction: "Compare your answer with a good one. Tick each idea your answer included.",
  yours: "Your answer",
  good: "A good answer",
  change: "Change",
  save: "Save my marks",
  grader: "A grader also reads your answer; if you two differ, the lower mark counts.",
} as const;

/** The mark a point's ticks work out to, in words beside the point: "→ Got it". */
export const markResult = (word: string): string => `→ ${word}`;

/**
 * Every learning activity's header: its title and the (i) that says why it is
 * there. One place, so the wording can be changed without touching a screen.
 * Each explanation is one to three plain sentences, true to what the app does.
 */
export const ACTIVITIES = {
  warmUp: { title: "Warm-up", why: "Trying before you\u2019re taught primes your mind for the answer, even when the guess is wrong. It isn\u2019t marked." },
  hook: { title: "A way in", why: "A short start that shows why the idea matters before the detail. Facts stick better when they have something to hang on." },
  worked: { title: "A worked example", why: "Watching a problem solved step by step shows how the pieces fit before you try it yourself. Follow each step and ask why it was taken." },
  take: { title: "Your take", why: "Some ideas are a point of view, not a fact. Saying where you stand first lets you notice where the lesson agrees or differs. It\u2019s kept for you and never graded." },
  lessonCard: { title: "Lesson", why: "The lesson comes in short cards so you take in one thing at a time. Read a card, then check yourself before moving on." },
  quickCheck: { title: "Quick check", why: "Answering right after reading makes you pull the idea back at once, which helps it stick more than reading it again. It\u2019s practice and doesn\u2019t change the idea\u2019s level." },
  explain: { title: "Explain it in your words", why: "Putting an idea into your own words shows you what you really understand and what is still vague. Explaining is one of the best ways to learn." },
  guessCompare: { title: "Your guess vs the lesson", why: "Setting your first guess beside what the lesson says shows you the gap, or the match, while it matters. A wrong guess isn\u2019t a failure: it\u2019s what makes the answer stay." },
  reading: { title: "The lesson", why: "The whole lesson to read through again, with no questions. It works best as a refresh before you try to recall it." },
  practice: { title: "Practice", why: "Answering from memory, rather than re-reading, is one of the strongest ways to keep an idea. A note by the question says whether this one counts toward the idea\u2019s level." },
  recall: { title: "Recall", why: "Pulling an idea back from memory, after a gap, is what makes it last. That\u2019s why this question waited until now." },
  selfMark: { title: "Grade yourself", why: "Checking your own answer against a good one is a second round of learning: you notice what you left out while it\u2019s fresh. A grader reads it too; if you two differ, the lower mark counts." },
  typedFeedback: { title: "How you did", why: "A grader read your answer and says, for each key point, what it covered, what it left out and what to look at again. Seeing what you missed right away, while the question is fresh, is where much of the learning happens." },
  prove: { title: "Prove you know it", why: "If you already know this idea, show it: answer from memory with no lesson first. Get every point right and it counts as Holding; if not, the lesson opens where you slipped." },
  refresher: { title: "Refresher", why: "After a break some of an idea fades, which is normal. A short reminder first, then a question, brings it back and makes it last longer." },
  everything: { title: "Done for today", why: "Learning sticks better in short sittings spread over days. Everything that counts today is done; anything more is optional, and extra practice isn\u2019t counted." },
  close: { title: "Your sitting", why: "A look back at what moved and what comes next. Stopping here is fine: the gap before the next sitting is part of what makes it last." },
} as const;
export type ActivityKind = keyof typeof ACTIVITIES;
export const WHY_THIS = "Why this?";
