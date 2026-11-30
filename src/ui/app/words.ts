/** The window's wording, the one place for it: what each screen says of its own things, in the learning design's words. */
import { plural, type Intent, type Opener } from "../../core";

/** The words the window uses for its own things, in one place: the learning design's (Space, area, idea, key point). */
export const WORDS = {
  home: "Home",
  /** The page that holds every Space's notes; "Notes" is the panel beside a Space's pages, so the two never share a label. */
  allNotes: "All notes",
  spaces: "Spaces",
  newSpace: "New space",
  newFolder: "New folder",
  settings: "Settings",
  search: "Search",
  moveOut: "Move out of folder",
  archive: "Archive",
  archived: "Archived",
  unarchive: "Unarchive",
  deleteForever: "Delete forever",
} as const;

/** The levels of an idea, as the screens say them. */
export const LEVEL_WORDS = { new: "New", learning: "Learning", learned: "Learned", holding: "Holding", mastered: "Mastered" } as const;
export const WORTH_REVISITING = "Worth revisiting";

const DAY = 86_400_000;
/** "Remembered for 5 weeks": the longest gap the idea's weakest key point has been recalled across. */
export function rememberedFor(ms: number): string {
  const days = Math.max(1, Math.round(ms / DAY));
  const [n, unit] = days >= 60 ? [Math.round(days / 30), "month"] : days >= 14 ? [Math.round(days / 7), "week"] : [days, "day"];
  return `Remembered for ${plural(n, unit)}`;
}

/** "In progress · 2 cards left": an idea whose lesson was left halfway. */
export const cardsLeft = (lesson: { cardsRead: number; cards: number }): string => {
  const n = lesson.cards - lesson.cardsRead;
  return `In progress · ${plural(n, "card")} left`;
};

/** The framing above a lesson's opening problem: why it is there, and that it is not marked. */
export const WARM_UP = {
  line: "Before the lesson, have a go at this. It isn't marked \u2014 a first guess helps the lesson stick.",
} as const;

/** The first guess: sending it, and the quiet line that keeps it above the cards and Explain it. */
export const GUESS = {
  label: "Your first guess",
  folded: "Your first guess \u00b7 before the lesson",
  send: "Read the lesson",
  skip: "Skip",
} as const;

/**
 * Where the learner is, in the idea's head while they walk: three names, not one per activity. "Lesson" for the
 * lesson's steps, "Question" for a question asked outside it, "How you did" once a typed answer is in.
 */
export const WHERE = {
  before: "Lesson \u00b7 before you read",
  card: (n: number, of: number, about: boolean) => `Lesson \u00b7 ${n} of ${about ? "about " : ""}${of}`,
  cardAt: (n: number) => `Lesson \u00b7 ${n}`,
  wrapUp: "Lesson \u00b7 wrap-up",
  question: "Question",
  howYouDid: "How you did",
  done: "Lesson \u00b7 done",
  reading: "The lesson",
  prove: (n: number, of: number) => `I already know this \u00b7 ${n} of ${of}`,
} as const;

/** Explain it: the line over its box, by the kind of idea (the prompt itself is the core's). */
export const EXPLAIN_HINT = {
  concept: "Two or three sentences, in your own words.",
  fact: "Everything you remember, in any order.",
  procedure: "Each step in order, and why it is needed.",
  viewpoint: "The position, its strongest objection, and what follows.",
} as const;

/** The lesson's end: what was completed, what comes next, and the few useful ways on. */
export const LESSON_END = {
  title: "Lesson complete",
  when: "Practice now if you want. Coming back later is a stronger memory check.",
  upNext: "Up next",
  continue: "Continue",
  done: "Done",
  back: "Back to idea",
  practise: "Practice this idea",
  readAgain: "Review lesson",
} as const;

/** The self-marking step after a typed answer: what the learner is asked to do, in the order they do it. */
export const SELF_MARK = {
  instruction: "No grader can read it just now, so compare your answer with a good one and tick each idea it included.",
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
  warmUp: { title: "Before you read", why: "Trying before you\u2019re taught primes your mind for the answer, even when the guess is wrong. It isn\u2019t marked." },
  hook: { title: "A way in", why: "A short start that shows why the idea matters before the detail. Facts stick better when they have something to hang on." },
  worked: { title: "A worked example", why: "Watching a problem solved step by step shows how the pieces fit before you try it yourself. Follow each step and ask why it was taken." },
  take: { title: "Your take", why: "Some ideas are a point of view, not a fact. Saying where you stand first lets you notice where the lesson agrees or differs. It\u2019s kept for you and never graded." },
  lessonCard: { title: "Lesson", why: "The lesson comes in short cards so you take in one thing at a time. Read a card, then check yourself before moving on." },
  explain: { title: "Explain it", why: "Putting an idea into your own words shows you what you really understand and what is still vague. Explaining is one of the best ways to learn." },
  reading: { title: "The lesson", why: "The whole lesson to read through again, with no questions. It works best as a refresh before you try to recall it." },
  practice: { title: "Question", why: "Answering from memory, rather than re-reading, is one of the strongest ways to keep an idea. A note by the question says when it\u2019s extra practice, which strengthens the idea; the level moves at a recall after a gap." },
  cloze: { title: "Fill the gap", why: "Pulling the missing word from memory, with the rest of the sentence as a cue, is recall, not recognition: it tells you whether you know the idea or only recognise it. Type the word or a short phrase; case and small words like \u201cthe\u201d don\u2019t matter. The app checks it, and it strengthens the idea like any question." },
  number: { title: "Give a number", why: "Putting a number on an idea, even roughly, shows whether you have a feel for it. Where the answer is an estimate the app accepts a small range around the right value. Type the number; the unit, if there is one, is shown beside the box." },
  reason: { title: "Choose, then say why", why: "Picking the right answer can be luck; saying why shows whether you understand it. Choose an option and write one line: the choice is checked at once, and a grader reads your reason afterwards. A right choice with no good reason may count as less." },
  code: { title: "Write code", why: "Writing the code yourself shows whether you can actually do it, not just read it. A grader reads it against what a good solution does and never runs it, so any correct approach counts. Afterwards your code is shown beside a reference." },
  predict: { title: "Predict what happens", why: "Guessing the result before you see it makes you run the idea in your head, and a wrong guess is what you learn from. Work out what happens, then check. It strengthens the idea like any question." },
  flaw: { title: "Find the flaw", why: "Spotting what is wrong in an explanation is harder, and more lasting, than recognising what is right. Read each step as if you were checking someone else\u2019s work. It strengthens the idea like any question." },
  teach: { title: "Teach it to a beginner", why: "Explaining an idea to someone who knows nothing about it shows what you understand and what you only recognise. Use plain words and explain any term you use. A grader reads it for being right and for being clear." },
  cue: { title: "Cue recall", why: "With only a cue to go on, you have to pull the whole idea out of memory, which is what makes it last. Say everything you remember, in your own words; then you see what you left out." },
  sort: { title: "Sort into groups", why: "Deciding which group each thing belongs to makes you use the idea's rule, not just recognise a word. Drag an item into a group, or choose it and then the group. Like any question, it strengthens the idea; the level moves at a recall after a gap." },
  label: { title: "Label the diagram", why: "A diagram has a place for every part. Filling in the missing labels from memory shows whether you can rebuild the picture, not just recognise it. Pair each number with a word from the bank; a few words fit nowhere." },
  selfMark: { title: "Your marks", why: "No grader could read your answer just now, so you check it against a good one: a second round of learning, while it\u2019s fresh. A grader reads it later; if you two differ, the lower mark counts." },
  missed: { title: "One you missed", why: "Your explanation stood in for a round of questions: only the key points it got partly, wrong or left out are asked again, once each, while the lesson is fresh. It\u2019s practice." },
  typedFeedback: { title: "Your explanation", why: "A grader reads your answer and says, for each key point, what it covered and what it missed. Going on is agreeing with it; if it missed something you did say, say so. Seeing what you missed right away, while the question is fresh, is where much of the learning happens." },
  prove: { title: "Prove you know it", why: "If you already know this idea, show it: answer from memory with no lesson first. Get every point right and it becomes Holding; if not, the lesson opens where you slipped." },
  reteach: { title: "Where this is taught", why: "Missing a question, then reading the explanation and trying again a little later, is one of the surest ways to make an idea stick. Read it through; the question comes back after a few others." },
  everything: { title: "A full visit", why: "Learning sticks better in short visits spread over days. This visit has done what it came for. Anything more is welcome and strengthens ideas; levels move at the next recall." },
  close: { title: "Your sitting", why: "A look back at what moved and what comes next. Stopping here is fine: the gap before the next sitting is part of what makes it last." },
} as const;
export type ActivityKind = keyof typeof ACTIVITIES;

/** Which activity an opener is: the problem comes before the lesson is read; the others are ways into a fact, a procedure or a viewpoint. */
export const OPENER_ACTIVITY = { problem: "warmUp", hook: "hook", worked: "worked", take: "take" } as const satisfies Record<Opener, ActivityKind>;
export const WHY_THIS = "Why this?";

/**
 * The practice note in a question's head, before and after the answer. Practice is never dismissed and never
 * discouraged: it strengthens the idea. The first answer on a point each day is a recall whenever it comes; a second
 * that day, a question seen lately or a guess is practice. `on` is when an answer here is a recall again, if known.
 */
export const PRACTICE = {
  extra: (on: string | null) => `This is practice \u2014 it strengthens the idea.${on ? ` From ${on} an answer here is a recall again.` : ""}`,
  today: "That\u2019s each key point answered for today. Keep going if you like: practice strengthens it, and tomorrow\u2019s first answers are recalls again.",
  read: (ago: number | null, at: string | null) => `You read this ${ago ? `${plural(ago, "minute")} ago` : "just now"}, so this is practice.${at ? ` From ${at} it\u2019s a recall again.` : ""}`,
  reminded: "You were just reminded of this, so this is practice \u2014 it strengthens the idea.",
  guess: "Marked as a guess, so this is practice \u2014 it still strengthens the idea.",
  right: (on: string | null) => `Nicely done${on ? `. From ${on} an answer here is a recall again` : " \u2014 it strengthens the idea"}.`,
  rightAfterReading: (at: string | null) => `Nicely done. ${at ? `From ${at} it\u2019s a recall again.` : "Your level moves at your next recall."}`,
  wrong: "Good to catch this now \u2014 it\u2019ll come back to you sooner.",
} as const;

/** What an answered question says, in one place: the verdict, the word beside each option, and the lines at the head and foot. */
export const ANSWERED = {
  /** The whole tap's verdict. */
  right: "Right",
  wrong: "Not quite",
  /** What a screen reader hears after a row's word. */
  saidRight: ", right",
  saidWrong: ", wrong",
  /** Choose: the learner's pick, and the right answer when it was not picked. */
  yours: "Your answer",
  theRight: "The right answer",
  /** Spot: a wrong step rightly ticked, a fine step ticked, and a wrong step missed. */
  spotted: "You spotted it",
  fine: "This step is fine",
  missedStep: "The wrong step",
  /** Order: where the learner had a step that is out of place. */
  inPlace: "In place",
  placed: (n: number) => `You had it ${n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`}`,
  /** Match: the learner's pair, and the right partner of a wrongly paired item. */
  yourPair: "Your pair",
  goesWith: (partner: string) => `Goes with: ${partner}`,
  /** Label: what a screen reader is told of the diagram. */
  diagramSource: (source: string) => `Diagram, as its source, with the blanks numbered: ${source.replace(/\s+/g, " ")}`,
  /** Sort: the group the learner chose, and the group a wrongly placed item belongs in. */
  yourGroup: "Your group",
  belongsIn: (group: string) => `Belongs in: ${group}`,
  notSorted: "Not sorted yet",
  /** Write code: the learner's code and the reference beside it. */
  yourCode: "Your code",
  referenceCode: "A reference solution",
  /** A reason given with a pick. */
  yourReason: "Your reason",
  whyPrompt: "Why? Say it in one line.",
  /** A single choice with an option marked by the arrow keys and nothing answered yet. */
  pickHint: "Press Enter or Space to answer with this one.",
  whyLabel: "Your reason",
  readingReason: "Reading your reason\u2026",
  laterReason: "The grader will read your reason later. Until then your choice stands, but it doesn\u2019t move your level.",
  /** Fill: beside a box that was right, and what was accepted beside one that was not. */
  fillRight: "Right",
  /** A number's box holds something that is not a number (or has another unit): it is not sent. */
  fillUnreadable: (unit?: string) => `Couldn\u2019t read that as a number${unit ? ` in ${unit}` : ""}. Write just the number.`,
  fillExpected: (answer: string) => `Right answer: ${answer}`,
  /** The re-teach under a typed answer's points, and its list of what to include. */
  reteach: "Once more, short",
  include: "A full answer also says",
  /** A typed answer: the question and points lead, with both full answers available for comparison. */
  answeredQuestion: "Question you answered",
  compareAnswers: "Compare the full answers",
  yourAnswer: "Your answer",
  completeAnswer: "A complete answer",
  missing: (what: readonly string[]) => `Missing: ${what.join("; ")}.`,
  leftOut: "Left out",
  leftOutLine: "Your answer did not get to this one.",
  disputeSay: "I did say that",
  readingPoint: "Reading\u2026",
  /** The quiet actions at the foot. */
  notTaught: "This wasn't taught",
  report: "Report an error",
  /** The inline form that follows either: one optional line, sent with the report. */
  whatsWrong: "What's wrong?",
  whatsMissing: "What was missing?",
  noteHint: "Optional, one line",
  send: "Send",
  cancel: "Cancel",
} as const;

/**
 * Every wait in the learning flow says three things: what is happening, roughly how long, and what the learner
 * can do meanwhile. Never a dead end: each says the way on.
 */
export const WAITING = {
  /** On a practice question while the rest of the bank is being written (a round that has asked every question there is). */
  moreComing: "Writing more questions\u2026",
  writing: {
    title: "Writing your lesson",
    steps: ["Writing the lesson", "Getting your questions ready"],
    /**
     * What the model is doing while no text comes, in words only ("thinking…"); null once it is writing. Never its
     * seconds: a wait shows one clock, counted from when the learner began waiting, beside these words.
     */
    modelDoing: (status: { phase: "thinking" | "working" | "writing" } | null): string | null =>
      status === null || status.phase === "writing" ? null : status.phase === "thinking" ? "thinking…" : "working…",
    cardsSoFar: (n: number, about: number) => (n === 0 ? "the first card is on its way" : `card ${n} of about ${Math.max(n, about)}`),
    lesson: "The opening appears here as soon as it’s written; then read on, card by card, as each one comes.",
    questions: "The questions are written from this lesson, so they come just after it. Usually about a minute the first time; later ideas are prepared ahead.",
    meanwhile: "You can go back to the Space: it keeps going, and the lesson will be here, where you left it, when you come back.",
    ahead: "This idea’s lesson is being prepared ahead, usually within a minute. Start now to read it as it arrives, or open another idea meanwhile.",
    /** A lesson prepared ahead whose call waits because Prepare ahead is off. */
    parked: { what: "Written when you start", hint: "Prepare ahead is off, so this idea’s lesson waits for you. Start the lesson to have it written now." },
    /** The quiet line above a lesson still being written. */
    status: (cards: number, of: number, done: boolean) => (done ? "Lesson complete · getting your questions ready" : `Writing the lesson · ${cards === 0 ? "the first card is on its way" : `${cards} of about ${of} cards written`}`),
    /** The wait for a card still being written, with what the model is doing if it is not writing yet. */
    nextCard: (n: number, doing: string | null = null) => (doing ? `Card ${n} is being written · ${doing}` : `Card ${n} is being written…`),
    nextCardHint: "Usually a few seconds. It appears here on its own as soon as it’s whole; meanwhile you can look back at what you’ve read.",
    questionsWait: "Getting your questions ready",
    questionsHint: "Your questions are written from this lesson, usually in a minute or two the first time; they appear here on their own. Look back at the lesson meanwhile, or go back to the Space: it carries on.",
    /** On the idea's head while its first lesson's questions are written: Practice comes when they do. */
    questionsHead: "Practice is offered here as soon as they’re written, usually in a minute or two. The lesson is ready to read meanwhile.",
    readSoFar: "What you’ve read so far",
    doneReading: "Done reading",
    openerStill: "Still being written… the rest of it appears here in a moment.",
    /** Next, when it goes to a quick check owed by a card read while the lesson was written: from another owed check, or from a card. */
    toChecks: (fromCheck: boolean) => (fromCheck ? "Next check" : "On to the quick checks"),
    owedCard: (n: number) => `Card ${n}, as you read it`,
  },

  grading: "Usually a few seconds. You can go on meanwhile.",
  gradingLater: "When a model is connected. Your own marks stand until then.",
  knowReading: "Reading your answers… usually under a minute. You can go on: the result will show on this idea’s page.",
  noQuestion: "There is no question to ask yet: the questions are still being written, or none is due. Read the lesson again meanwhile, or come back later.",
  newSpace: "Usually under a minute. You can leave this page: the space appears in the sidebar when it is ready.",
  draftAreas: "Usually under a minute. You can leave this page: the areas appear here when they are ready.",
  openArea: "Usually under a minute. You can open other ideas meanwhile; the ideas appear here as they are written.",
  sittingPlanning: "Getting ready… choosing what to look at today, a few seconds.",
  sittingChoosing: "Choosing a question… a moment.",
  sittingOpening: "Opening the lesson… a moment.",
} as const;

/**
 * Prepare ahead, the one switch for model work the learner did not ask for (Settings › Model › Model work, and the foot of the
 * activity pill's list), and the two kinds of work that list names: what the learner asked for, and what Jukpo prepares ahead.
 */
export const PREPARE_AHEAD = {
  title: "Prepare ahead",
  help: "Jukpo writes the next idea’s lesson and questions before you get there. Off: nothing is written until you ask.",
  asked: "asked for",
  ahead: "prepared ahead",
} as const;

/** The heading of the activity pill's list: what runs and what waits, said apart ("1 running · 4 waiting"), never added up. */
export const workHeading = (running: number, waiting: number): string =>
  running + waiting === 0 ? "Nothing running now" : [running > 0 ? `${running} running` : null, waiting > 0 ? `${waiting} waiting` : null].filter((x) => x !== null).join(" · ");

/** The sitting's own words: Start, its steps, and "that's a full visit". */
export const SITTING = {
  everything: "A full visit",
  everythingDone: "That\u2019s a full visit.",
  /** What Keep going offers, as one line; null when it offers nothing. */
  offer: (more: { readonly review: boolean; readonly newIdea: boolean; readonly practice: boolean }): string | null => {
    const ways = [more.review ? "review a little more" : null, more.newIdea ? "go on with another new idea" : null, more.practice ? "practice what you have begun" : null].filter((w): w is string => w !== null);
    if (ways.length === 0) return null;
    const said = ways.length === 1 ? ways[0]! : `${ways.slice(0, -1).join(", ")} or ${ways.at(-1)!}`;
    return `You can stop here, or ${said}.`;
  },
  /** Start's offer: its eyebrow, in two cases. */
  upNext: "Up next",
  pickUp: "Pick up where you left off",
  /** The quiet ways into one part of a visit. */
  onlyLesson: "Only the lesson",
  onlyReview: "Only review",
  practiceInstead: "Practice instead",
  /** The step after a miss. */
  reteach: ACTIVITIES.reteach.title,
} as const;

/** What Start's row says and offers for one `Chosen` (the part of it the words need), see `startOffer`. */
export interface StartChoices {
  readonly learn: { readonly title: string; readonly continued: boolean } | null;
  readonly review: boolean;
  readonly practice: boolean;
  readonly both: boolean;
}

export interface StartOffer {
  readonly eyebrow: string;
  /** One plain sentence saying exactly what the primary button does. */
  readonly sentence: string;
  /** The recommended way in: `both` only when it is a lesson and review together, else the one intent there is. */
  readonly primary: { readonly intent: Intent; readonly label: string };
  /** Quiet single-part ways in, in the order they are drawn; none when the primary is already a single part and nothing else is left. */
  readonly others: readonly { readonly intent: Intent; readonly label: string }[];
}

/**
 * What Start tells the learner, from what the core says Start can offer (`Chosen`). The sentence must stay true to
 * what `sittings.begin` runs for the primary's intent: "both" asks what is ready first (what the next lesson builds on, then
 * up to `reviewBlock` more), then gives the lesson, and ends at "a full visit", where Keep going offers more. With nothing
 * ready, "both" is the lesson alone, and with no lesson, review alone; it never goes on to practice by itself, so practice is
 * a sentence of its own, or a quiet way in beside a lesson. `Chosen` is never empty: `both` or `practice` holds.
 */
export function startOffer(c: StartChoices): StartOffer {
  const lesson = c.learn ? (c.learn.continued ? `continue ${c.learn.title}` : `learn ${c.learn.title}`) : null;
  const eyebrow = c.learn?.continued ? SITTING.pickUp : SITTING.upNext;
  const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1) + ".";
  if (lesson && c.review) {
    return {
      eyebrow,
      sentence: sentence(`review what\u2019s ready, then ${lesson}`),
      primary: { intent: "both", label: "Start" },
      others: [{ intent: "learn", label: SITTING.onlyLesson }, { intent: "review", label: SITTING.onlyReview }],
    };
  }
  if (lesson) {
    return {
      eyebrow,
      sentence: sentence(lesson),
      primary: { intent: "learn", label: c.learn!.continued ? "Continue" : "Learn" },
      others: c.practice ? [{ intent: "practice", label: SITTING.practiceInstead }] : [],
    };
  }
  if (c.review) return { eyebrow, sentence: "Review what\u2019s ready.", primary: { intent: "review", label: "Review" }, others: [] };
  return { eyebrow, sentence: "Practice what you\u2019ve begun.", primary: { intent: "practice", label: "Practice" }, others: [] };
}

/** The help line under a typed answer's box. */
/** The line over the box of a typed question of a kind that says how to answer it (the plain typed question has its own). */
export const KIND_HINT: Partial<Record<ActivityKind, string>> = {
  predict: "Say what happens, and why.",
  teach: "Explain it in plain words, as you would to someone who has never heard of it.",
  cue: "Say everything you remember about it, in your own words.",
  flaw: "Say what is wrong, and what is right instead.",
  code: "Write your code.",
};

/** The line under a code box: how Tab works and how to leave it, and what happens to the code. */
export const CODE_HELP = "Tab indents. To leave the box with the keyboard, press Esc and then Tab. Ctrl+Enter sends. Your code is read by a grader and is never run. \u201cMostly guessing\u201d is optional: a right answer then becomes practice.";

export const TYPED_HELP = "\u201cMostly guessing\u201d is optional: a right answer then becomes practice, which still strengthens the idea. To dictate, use your system\u2019s dictation in this box.";

/** The offer after misses in a row in free study: the lesson again, never a stop. */
export const OFFER = {
  title: "Want the lesson on this again?",
  said: "A couple of misses in a row. The card that teaches it is a click away; or keep going, whichever helps.",
  read: "Read the lesson",
  keep: "Keep practising",
} as const;

/** History's own words: the page, its switch and its controls. What a line says is the core's (history.ts). */
export const HISTORY = {
  title: "History",
  allSpaces: "All spaces",
  showAll: "Show all history",
  showEarlier: "Show earlier",
  switchLabel: "Show",
  shows: { all: "All", answers: "Answers", changes: "Changes" },
  showEveryDay: "Show every day",
  reading: "Reading the History…",
  empty: "Nothing has happened here yet.",
  emptyDay: "Nothing of this kind on this day.",
  emptyShow: "Nothing of this kind yet.",
  more: "more",
  less: "less",
  back: "Back to History",
  drafted: "drafted",
} as const;

/** Adding the learner's own area or idea to a Space: the dialogs, and the idea's row while its key points are drafted. */
export const ADDING = {
  area: {
    open: "Add an area",
    title: "Add an area",
    name: "Name",
    namePlaceholder: "e.g. Leaf structure",
    line: "What it should cover (optional)",
    linePlaceholder: "A line on what this area is about",
    hint: "Jukpo opens it at once: its ideas are drafted, as for any area.",
    submit: "Add area",
  },
  idea: {
    open: "Add an idea…",
    title: "Add an idea",
    name: "Name",
    namePlaceholder: "e.g. Why leaves are green",
    line: "What it is (optional)",
    linePlaceholder: "A line on what this idea is",
    hint: "Jukpo drafts its key points within this Space and area. It joins the area as a New idea.",
    submit: "Add idea",
    drafting: (title: string) => `Drafting the key points of “${title}”…`,
    saving: (title: string) => `Saving “${title}”…`,
    failed: "Jukpo could not add this idea",
    keyPointsSoFar: "Key points so far",
  },
  /** A name the model tidied (spelling, capitals, spacing): said on the new row, with one click back to the learner's. */
  tidied: {
    saved: (name: string) => `Saved as “${name}”`,
    keep: (name: string) => `Keep “${name}”`,
    dismiss: "Dismiss",
  },
  cancel: "Cancel",
  /** How long it takes and what to do meanwhile (every wait says so). */
  waiting: "Usually under a minute. You can open other ideas meanwhile; the idea appears in this area when it is ready.",
} as const;

/**
 * The plan rail beside a step: its groups, each step's name, what a screen reader hears of it, and the words of a
 * step looked at again. A step is done, here or ahead; never right or wrong.
 */
export const PLAN = {
  label: "Steps",
  groups: { warmUp: "Warm-up", lesson: "Lesson", questions: "Questions", wrapUp: "Wrap-up" },
  /** What each kind of walk is called in "step 3 of the lesson". */
  walks: { lesson: "the lesson", practice: "practice", know: "I already know this", sitting: "the sitting" },
  /** The problem is named for what it is; the other openers by their activity's title. */
  openers: { problem: "The opening problem", hook: ACTIVITIES.hook.title, worked: ACTIVITIES.worked.title, take: ACTIVITIES.take.title },
  states: { done: "done", here: "you are here", ahead: "ahead" },
  more: "More to come",
  card: (n: number, heading: string) => (heading ? `Card ${n} · ${heading}` : `Card ${n}`),
  question: (n: number, asked: string | null) => (asked ? `Question ${n} · ${asked}` : `Question ${n}`),
  explain: ACTIVITIES.explain.title,
  end: "End of the round",
  /** "Step 3 of the lesson, done: Card 2 · Why the pivot is excluded". */
  spoken: (step: number, walk: string, state: string, name: string, shown: boolean) => `Step ${step} of ${walk}, ${state}${shown ? ", on screen" : ""}: ${name}`,
  /** The thin line a narrow window shows instead: where the learner is, said once. */
  line: (step: number, walk: string) => `Step ${step} of ${walk}`,
  back: "Back to where you were",
  again: "Try again",
  looking: "Looking back",
  yourAnswer: "Your answer",
  firstAnswer: "Your first answer",
  againNote: "Trying again is practice: it never changes the level or the answer you gave before.",
  sitting: { overview: "The big picture", reteach: "Taught again", revisit: "Revisit", reask: "Asked again", practice: "Practice", new: "New idea", continue: "Continue", everything: "A full visit" },
} as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
/** Days between two moments by this computer's calendar: 0 the same day, 1 the day before. */
const daysApart = (at: number, now: number): number => {
  const day = (t: number) => {
    const d = new Date(t);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };
  return Math.round((day(now) - day(at)) / DAY);
};

/** When a note was last written, short, for its row: "2 h", "Yesterday", "3 d", "Nov 14". */
export function editedShort(at: number, now: number): string {
  const days = daysApart(at, now);
  if (days <= 0) {
    const min = Math.max(0, Math.floor((now - at) / 60_000));
    return min < 1 ? "Now" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h`;
  }
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} d`;
  const d = new Date(at);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** The same, for a note's header: "edited 2 h ago", "edited yesterday", "edited Nov 14". */
export function editedLong(at: number, now: number): string {
  const short = editedShort(at, now);
  return short === "Now" ? "edited just now" : short === "Yesterday" ? "edited yesterday" : /^\d/.test(short) ? `edited ${short} ago` : `edited ${short}`;
}

/** All notes' words, in one place. */
export const ALL_NOTES = {
  hint: "This page holds every note. While you learn, the Notes panel on the right shows the note for what\u2019s on screen.",
  search: "Search notes and highlights",
  allSpaces: "All Spaces",
  bySpace: "By Space",
  recent: "Recent",
  without: (n: number) => `Ideas without notes (${n})`,
  startNote: "Start a note",
  openIdea: "Open idea",
  dueChip: "Due",
  dueHead: "Recall due",
  dueTitle: "Recall due \u2014 answer first",
  dueLine: "Reading this now makes today\u2019s answer practice.",
  startRecall: "Start the recall",
  showNotes: "Show notes",
  lessonHighlights: "Highlights from the lesson",
  spaceHighlights: "Highlights from this Space",
  marginHighlights: "From the lesson",
  addOne: "Select a passage in the lesson to add one",
  quoteInto: "Quote into note",
  quote: "Quote",
  quoteHow: "Quote puts the passage at the cursor, as a quote with its card.",
  exportAs: "Export as Markdown",
  exportFoot: "Plain files with your highlights at the end. Saved to a folder you choose.",
  emptyTitle: "No notes yet",
  emptyWhat: "A note is an idea in your own words: what it says, why it holds, an example of your own. Writing it is a kind of recall, and the tutor reads it when you ask about that idea. Highlights you keep in lessons gather here too.",
  emptyBook: "Each Space also has a notebook for what belongs to no one idea: plans, links, questions to come back to.",
  startWith: "Start with a Space",
  startBook: "Start its notebook",
  orIdea: "Or open an idea and press",
  orIdeaAfter: "to write beside its lesson.",
  choose: "Choose a note on the left.",
} as const;

/** How far a call in the model work list is, after its phase: the lesson page's own words ("card 2 of about 4"); null when its caller cannot say. */
export const callProgress = (progress: { readonly done: number; readonly of: number } | null): string | null => (progress === null ? null : WAITING.writing.cardsSoFar(progress.done, progress.of));

/** The tutor panel's own words: its reply as it is written and once it is done. */
export const TUTOR = {
  writing: "Writing…",
  stop: "Stop",
  copy: "Copy",
  copied: "Copied",
  /** The chip under quoted words that names the card they were selected in, and its accessible name. */
  from: (n: number) => `Card ${n} \u00b7 ${WHERE.reading}`,
  showFrom: (n: number) => `Show these words in card ${n}`,
} as const;
