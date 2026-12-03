# Question improvement design

- **Status:** Proposed
- **Date:** 2026-12-02
- **Touches:** `src/core/teaching/` (lesson, bank, two new modules), `src/core/learning/` (`bank.ts`, `kinds.ts`,
  `levels.ts`, `rules.ts`, a new `catalogue.ts`), `src/core/record/` (events, fold, replay, `space-teaching.ts`),
  `src/core/study/` (the grader's asks, `writing.ts`, `upkeep.ts`), `src/core/types.ts`

## The problem

Questions are too easy, and often obvious. Someone who memorised the cards passes without understanding why the idea
holds. The bank for "OLTP versus OLAP workloads" (Designing Data-Intensive Applications) shows it:

- **The wrong options are opposites.** In "Which of these is a typical OLTP query?", every wrong option is a textbook
  OLAP query, so the right one is found by spotting "by ID".
- **Questions restate cards.** A sort's items were a card's sentences almost word for word, and three typed questions
  asked for the card's definition back.
- **One mistake is checked three times.** Three questions tested mixing up which workload has which property.
- **The why, the borderline case and the "what if" are never asked.**

These are symptoms. Four things in today's design produce them:

1. **A question is written about a key point as a whole.** Nothing says which part of understanding it is for, so the
   model falls back on the easiest one, the statement itself, and writes it several times.
2. **The grader pushes the same way.** A typed answer is "Got it" only when every must-have of the key point is said
   (`GRADE_CONTRACT`). So every typed question must draw out the whole key point, and the question that does that
   most reliably is "state it".
3. **The count is a formula.** A bank holds must-haves plus wrong answers plus one, between 3 and 8 (`bankSizeOf`,
   `bankRange`). A plain definition gets padding and a deep mechanism gets too little.
4. **The kind of question is a suggestion.** The prompt asks for varied types and pleads "do not default to a plain
   choice" (`KINDS_FIT`); the one thing code counts is three different types (`MIN_TYPES`). `type`, `frame`, `form` and
   `shape` between them can say almost anything, and nothing ties any of them to what the content is.

Today's checks in `readQuestions` (`untaught`, `shape`, `transferContext`, `repeated`, `misplaced`) catch broken
questions, not easy ones.

## Constraints

- **There is no record to keep readable.** Jukpo has no users, so today's question, lesson and bank shapes are
  replaced, not extended, and the readers of the old shapes are deleted (as #296 did for other unreleased shapes).
  The record stays a log of events, and the new shapes are made so a later version can add to them.
- **No model judges a question.** Models write the lesson and its questions, check the lesson for mistakes and grade
  typed answers. Every check on a question is code in `src/core/`.
- **No new kind of model call.** What is new rides on the lesson call and the bank calls.
- **The core stays pure,** and its index exports nothing new.

## The design in one paragraph

With the lesson, the model writes each key point's **targets**: the separate things that understanding it lets a
person do. How many it writes is how many questions the key point is worth. Each target says what kind of content it
is, and a **catalogue** in code says which types of question test that kind of content and what each type must do to
be hard. Code chooses the type, asks the model for one question per target, and holds the reply to the type's rules.
The grader marks an answer against its target's must-haves, so a question no longer has to draw out the whole key
point. Practice walks a key point's targets in order, from the plain one to the deep one.

## 1. Targets: what a key point is worth testing on

The lesson call already writes each key point's `mustHaves` and `wrongs`. It now also writes its targets, in order
from what must be known first:

```json
"P1": {
  "mustHaves": ["few rows per query", "found by key", "a person is waiting"],
  "wrongs": [{ "text": "OLTP means small databases", "why": "..." }, { "text": "Any query by key is OLTP", "why": "..." }],
  "targets": [
    { "kind": "term", "claim": "An OLTP query touches a few rows found by key.", "shows": [1, 2], "taughtBy": "..." },
    { "kind": "mechanism", "claim": "It is limited by seeks because each row is somewhere else on disk.",
      "shows": [2], "taughtBy": "..." },
    { "kind": "distinction", "claim": "A key lookup that aggregates many rows is not OLTP.", "shows": [1],
      "guards": "W2", "taughtBy": "..." }
  ]
}
```

A target has a `kind` (below), a `claim` in one sentence, the must-haves an answer to it `shows`, the wrong answer it
`guards` against if any, and the lesson sentence it was `taughtBy`.

**This is how the model says how many.** There is no number in the reply. A simple fact has one target; a mechanism
with a boundary and a consequence has four. A bare count ("this needs five") could not be checked, and a refill would
not know what the fourth and fifth questions were for.

**Code bounds and checks the list** when it reads the lesson (`teaching/targets.ts`, new):

| Rule         | What code does                                                                                     |
| ------------ | -------------------------------------------------------------------------------------------------- |
| Bounded      | 1 to `targetsPerPoint` (5) a key point and `targetsPerIdea` (12) an idea; the later ones are cut   |
| Taught       | a target whose `taughtBy` is not in the lesson (`appearsIn`) is cut                                |
| Distinct     | a target with the kind, must-haves and wrong answer of an earlier one, or its words, is cut        |
| Not padded   | a target that shows no must-have and guards no wrong answer is cut                                 |
| Not too few  | a must-have that no target shows is added to the first target, so everything that matters is asked |
| Never absent | a key point left with none gets one: its idea's usual kind, showing every must-have                |

No rule refuses the lesson. After reading, every key point has one to five valid targets, so nothing later handles
"no targets" or "bad targets".

The bounds are starting numbers in `Rules`. Five a key point is one of each kind that could apply, with room for a
second; a model that wants more is usually splitting hairs. Twelve an idea keeps a lesson of two to four minutes from
carrying an hour of questions: past it, the last target of the key point with the most is cut until twelve are left. An
idea that honestly needs more is too big, which the split offer (`splitPoints`) already says.

Target kinds are a closed set, `TARGET_KINDS` in `src/core/types.ts`:

| Kind          | The content is                                 | Example                                   |
| ------------- | ---------------------------------------------- | ----------------------------------------- |
| `term`        | a definition, a name or a fact                 | what an OLTP query is                     |
| `distinction` | a line between this and a neighbour            | a key lookup that aggregates is not OLTP  |
| `mechanism`   | a cause: why or how something comes about      | why seeks, not bandwidth, limit OLTP      |
| `procedure`   | steps in an order, or a calculation            | choosing an index for a query             |
| `tradeoff`    | a choice that depends on conditions            | one store for both workloads, or two      |
| `code`        | something written or read in a formal language | a query that finds the slowest ten orders |

An idea's kind (fact, concept, procedure, viewpoint) still decides how its lesson opens. It no longer decides its
questions: a concept can have a `procedure` target, and most have a `mechanism`.

## 2. The catalogue: which question tests which content

A question's **type** is what it asks the learner to do. One field, `asks`, replaces today's `type` and `frame`. How
an answer is given and checked (`form`, and a tap's `shape`) stays as it is, with the screens that draw it.

`learning/catalogue.ts` (new) is the one place that says which types fit which kind of target, best first, and which
mechanics may carry a type:

| Target kind   | Types, best first                            |
| ------------- | -------------------------------------------- |
| `term`        | `recall`, `classify`, `teach`                |
| `distinction` | `classify`, `critique`, `explain`            |
| `mechanism`   | `explain`, `predict`, `diagnose`, `critique` |
| `procedure`   | `perform`, `predict`, `diagnose`             |
| `tradeoff`    | `decide`, `predict`, `critique`              |
| `code`        | `write`, `predict`, `diagnose`               |

| Type       | Asks the learner to                        | Carried by                            | Hard because                                                        |
| ---------- | ------------------------------------------ | ------------------------------------- | ------------------------------------------------------------------- |
| `recall`   | bring the term or fact to mind from a cue  | a fill, or typed                      | there is nothing to recognise: never options                        |
| `classify` | place cases the lesson did not show        | a sort, a match, or a choice          | one case is a near miss: it fits the wrong answer the target guards |
| `explain`  | say why                                    | typed, or a choice with a reason      | the reason is graded, so a lucky pick is not enough                 |
| `predict`  | say what happens when a case changes       | a choice, a fill, or typed            | the outcome is nowhere in the lesson                                |
| `diagnose` | name the cause behind a symptom            | typed, a choice with a reason, a spot | it runs the lesson backwards, from effect to cause                  |
| `perform`  | carry the steps out on a case              | an order, a fill (number), a label    | the case and its numbers are new                                    |
| `decide`   | choose under stated conditions, with a why | typed, or a choice with a reason      | the conditions, not the option's wording, make one side right       |
| `critique` | find the flaw in an argument               | a spot, or typed                      | the flaw is a wrong answer someone really holds                     |
| `teach`    | explain it to a beginner                   | typed                                 | jargon is not credited (the grader's `audience` rule, as today)     |
| `write`    | write the code                             | typed, with a language                | as today                                                            |

Two more types are not on targets. A `transfer` case is typed, on one whole key point, in a case seen nowhere else,
and a `whole` question is typed on every key point together. Both stay as they are: levels need a transfer case
passed before Holding (`levelsOf`), and Explain it asks the whole-idea question. The model does not decide whether an
idea has a whole-idea question: every idea with two key points or more has exactly one, as today, because the
lesson's wrap-up is built on it (`study/wrap-up.ts`).

The names are final. "Target" is used nowhere in the learning design's words today. `decide` is not "choose", which is
a tap shape; `predict` and `teach` keep the names of the frames they replace; `critique` replaces the flaw.

**Code chooses the type; the model chooses the kind.** What kind of content a sentence is, is a judgement about the
subject, which the model is good at. Which question tests a mechanism is a fact about testing, the same in every
Space, so it is decided once in code, where it can be tested and changed in one place. For a target, code takes the
first type in its row that the target has no question of yet. So a target's first question is its best fit, and a
refill varies the type before it repeats one.

Screens still label a card through `kindOf` in `learning/kinds.ts`, which reads `asks` where it read `type` and
`frame`. Levels and History, which read `type === "transfer"` and `"apply"` today, ask `learning/kinds.ts` instead.

## 3. Writing: one slot per target

Today the request says how many questions each key point needs, and the model picks their types. Instead the request
lists **slots**, and the reply's question names its slot (`"slot": "S2"`), the way a fair version names the missed
question it replaces today:

```
S1: P1.T1 (term) recall: "An OLTP query touches a few rows found by key."; an answer shows must-have 1, 2
S2: P1.T2 (mechanism) explain: "It is limited by seeks ..."; an answer shows must-have 2
S3: P1.T3 (distinction) classify: "A key lookup that aggregates ..."; an answer shows must-have 1; guards P1.W2
```

The slot names the type, not the mechanic: the model writes the question in any form the contract says carries that
type, and `unfit` drops any other. (Implemented in step 4; the earlier draft's "as a fill" is left to the model.)

A question's key point, target and type are its slot's. The model does not write them, so it cannot write them
wrongly, and one question is kept per slot. A reply's question that names no slot is `misplaced`.

The bank and refill prompts carry one rule per type, from `teaching/question-rules.ts` (new), which also holds the
check for each rule, so the wording and the check cannot drift apart. The rules that make a question hard:

- **A case is new.** Every type but `recall`, `explain` and `teach` is set in a case the lesson does not contain.
- **A wrong option is a wrong answer.** Each wrong option of a choice is what a person holding one of the key point's
  wrong answers would pick _in this case_. Where the target guards a wrong answer, one option expresses it.
- **The prompt does not hold the answer.** No must-have the target shows appears in the prompt.
- **The answer is not in the lesson.** For `predict`, `perform` and `diagnose`, the key or reference is not a lesson
  sentence.
- **The options look alike.** The key is not far the longest, and is not the only option that shares a word with the
  prompt.
- **A why is graded.** `explain`, `diagnose` and `decide` are never a bare choice: typed, or a choice with a `reason`.

## 4. Checking: what code holds a reply to

New `DropReason`s in `readQuestions`, each the check of a rule above:

| Check      | Drops a question when                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------- |
| `unfit`    | its mechanic may not carry its slot's type (a bare choice for `explain`, options for `recall`) |
| `copied`   | its prompt, an option or an item repeats a lesson sentence, for every type but `recall`        |
| `usedCase` | its type needs a new case and its case is in the lesson or in another question of the idea     |
| `leaks`    | its prompt holds a must-have its target shows                                                  |
| `stated`   | its type forbids it and its key or reference is a lesson sentence                              |
| `giveaway` | the key is far the longest option, or the only one sharing a distinctive word with the prompt  |
| `unaimed`  | its target guards a wrong answer and no option of a choice, or item of a spot, names it        |

`usedCase` is today's `transferContext`, which already holds a transfer case to a context found nowhere else; it now
holds every question that needs a case. It is not called "stale", which the record already uses for a lesson.
`repeated` and `untaught` stay.

Code cannot check that a wrong option is believable. It checks that each one is tied to a named wrong answer, that
the wording gives nothing away, and that the answer cannot be looked up. Believability comes from how the question is
built: for a target, of a type that fits it, in a new case, with wrong options drawn from real wrong answers.

Each threshold is a constant beside its check, as `MAX_PER_KIND` and `LOOSE` are today. No check holds a list of
words in one language.

A dropped question leaves its target without one, and what already asks again does so: the first bank's top-up
(`topUp` in `study/writing.ts`), once, while the learner waits, and upkeep, with a pause that doubles while the bank
stays short. There is no new retry.

A lesson card's checks keep their rules (a tap or a fill, 0 to 2 a card, never practice). They take the new shape, and
their `asks` is one of `recall`, `classify`, `perform` and `predict`.

## 5. Grading: against the target

`GradeAsk` already takes the must-haves to mark each key point against. For a question on a target, the grader is
given the must-haves that target `shows`, not all of the key point's. The grading prompt and its reader do not change,
and a mark is still a mark on the key point. This is what lets a question ask for one thing.

A `transfer` case and a `whole` question are marked against every must-have, as today.

## 6. The bank, refills and what is asked next

All of this is `learning/bank.ts`, which keeps its interface (`refillNeed`, `runningOut`, `eligibility`,
`nextQuestion`) and changes underneath.

**What a bank needs.** A key point's bank is short when a target the learner has reached has no unseen question and
holds fewer than `questionsPerTarget` (3). At that cap its seen questions come round again after `seenDays`, as a
full bank's do today. `bankSizeOf`, `bankRange`, `refillBelow` and `MIN_TYPES` go: the size of a bank is its targets.

**The first bank** is the one the learner waits for. It asks for the first `firstBank` (2) targets of each key
point, and a spare on the first target, of its next type (the budget's first remedy, below). Its top-up, while the
learner waits, asks only for a key point with no question on its first target, which practice asks first; anything
else the first bank lacks is upkeep's, written ahead.

**Refills** follow the learner. A target is reached when the one before it has a confirmed success, and upkeep writes
ahead for the next one. A deep key point's last targets are not written until the learner is near them, so questions
nobody reaches cost no call. One `bank.refill` call still covers every short key point of the idea.

**What is asked next.** `nextQuestion` gives what is owed first (a transfer case or a typed answer, as today), then an
unseen whole-idea question, then, for the key point:

1. the first target, in the lesson's order, with no confirmed success;
2. with every target passed, the one passed longest ago;
3. within the target, an unseen question, of the type used longest ago.

Which targets are passed is worked out from the answers, like a level, and stored nowhere. The order sorts and never
filters, so `nextQuestion` still gives a question whenever the bank has one.

**The sitting planner does not change.** It names key points and never a question (`sitting.ts`), and it counts what
waits in answers.

**Levels: Holding needs every target passed.** Learned is as today: confirmed cold successes on each key point, one
of them typed. Holding, which today needs a transfer case and each key point held across a long gap, also needs each
key point's targets all passed: a confirmed cold success on a question of each. Learned stays quick, since it is the
first sign of progress and a learner should not wait a week for it. Holding is the claim that the idea is understood,
and an idea whose deep targets were never asked has not shown that.

- One cold answer a key point counts per `coldWindowHours`, so a five-target key point needs five cold days. Holding
  already waits out the 14-day gap, and the order of asking spends each review on an unpassed target, so only the
  deepest key points are held up.
- A passed "I already know this" run counts as every target passed, as it already counts for every other condition
  of Holding (`levelsOf`).
- Targets belong to a lesson. A key point is covered once the targets of any one of its lessons are all passed, so a
  lesson written afresh never takes Holding away.
- The thresholds, the schedule and what drops a level do not change.

## The record

- **A target** is a new event, `target.create`: an id (`g_…`), its key point, position, kind, claim, `taughtBy`, the
  must-haves it shows, the wrong answer it guards, and the lesson's hash. It is written inside `teaching.set` beside
  the must-haves and wrong answers, and like them is active only while the idea shows that lesson.
- **A question** holds `keyPoints`, `asks`, `taughtBy`, its mechanic's own fields, and optionally `target` and `case`.
  `type`, `frame` and `context` are gone.
- **Everything else is unchanged:** answers, grades and `question.retire`. Nothing is written for which targets are
  passed.

Made to be added to:

- **A target is a thing with an id,** like a must-have, so a later version can hang something on it (how hard it
  proved, a link to another idea's target) without touching questions.
- **`asks` and a target's `kind` are any string on disk, and are narrowed when read.** A question whose type this
  Jukpo does not know is kept in the log and left out of the bank; a target of an unknown kind is asked as its idea's
  usual kind. A later version can add a type without an older one skipping the line it is on, which for a
  `teaching.set` would be a whole lesson.
- The closed lists `ASKS` and `TARGET_KINDS` live in `src/core/types.ts`, and `tests/repo/closed-sets.test.ts` guards
  them.

`Rules` loses `bankRange` and `refillBelow` and gains `targetsPerPoint`, `targetsPerIdea` and `questionsPerTarget`.
`firstBank`, `transferUnseen`, `checkWeight` and `checksPerPoint` stay.

## Where each decision lives

| Decision                                                      | Owner                              |
| ------------------------------------------------------------- | ---------------------------------- |
| How targets are asked for, read and bounded                   | `teaching/targets.ts` (new)        |
| Which types fit which content, and which mechanics carry them | `learning/catalogue.ts` (new)      |
| How each type is asked for, and the check of each rule        | `teaching/question-rules.ts` (new) |
| What a bank needs and what is asked next                      | `learning/bank.ts`                 |
| The label on a card                                           | `learning/kinds.ts` (`kindOf`)     |

`teaching/lesson.ts` and `teaching/bank.ts` get shorter: the lesson hands its `points` to `targets.ts`, and
`readQuestions` hands each question and its slot to `question-rules.ts` and no longer counts quotas and kinds itself.

## Costs

| What                            | Where                          | Cost                                                          |
| ------------------------------- | ------------------------------ | ------------------------------------------------------------- |
| Targets                         | the lesson call                | no call; a longer reply, written after the cards (to measure) |
| Slots in, one question a slot   | the bank and refill calls      | no call; the request is longer, the reply about as long       |
| Fewer questions written unread  | upkeep                         | fewer refill calls for ideas the learner leaves early         |
| Questions a check drops         | the top-up, or upkeep's refill | a refill call sooner; the top-up is a wait for the learner    |
| More typed and reasoned answers | grading (`answer.grade`)       | more answers wait for a grader, in batches as today           |

The lesson is ready only when its reply ends, so targets lengthen the wait before the first question even though no
card arrives later. The first bank is the other wait, and a dropped question there costs a whole top-up call.

**The budget.** Steps 3 and 4 are kept only if, over lessons and first banks written for the same ten ideas before and
after, the median time from the lesson call's start to the first bank's end grows by no more than a fifth, and no more
than one first bank in five needs a top-up. Over budget, the first remedy is a spare question per key point in the
first bank's request; the second is to move `leaks` and `unaimed` from the first bank to refills only.

Measured at step 4 on the owner's Standard tier, ten ideas before and after (one fact failed its lesson every time,
before and after, for a reason of the lesson's format): without a spare, the wait grew about 7% but four first banks
in nine needed a top-up; with the spare and the top-up kept to the first target, none did, and the median wait grew
23% (the median of each idea's own ratio, 17%). The lesson's own time did not change on that tier; the bank's reply,
a third longer, is what grew. `leaks` and `unaimed` dropped almost nothing, so the second remedy was not needed.

**How it is measured.** Nothing new is stored. `model-calls.log` already gives calls and median seconds per task
(`summarize`), and with Prepare ahead off every `bank.refill` in it is a first bank's top-up or one the learner asked
for, so top-ups can be counted against `idea.bank` calls. How many targets a lesson was given is in the record, as
`target.create` events. What each check drops is counted once per step, by running the step's checks over the banks
already in the record before the checks are turned on, and reported in the pull request. A permanent count would
put teaching's reasons into the call log, which holds only names, sizes and times.

## Tests and verify time

Everything new is pure and is tested through what exists: `readLesson`, `readBank` and `readRefill`, `refillNeed`
and `nextQuestion`, `gradeAnswers`' asks, and `replay`. The canned replies in `tests/support/canned/` and the
fixtures in `teaching/` and `grading/` are rewritten to the new shapes. No end-to-end test is added; verify grows by
unit tests only.

What keeps the design true:

- Every type in `ASKS` has a row in the catalogue, a rule in the prompt and at least one mechanic; every target kind
  has at least two types. One test reads the catalogue and fails when a type is added halfway.
- For any lesson reply, reading leaves every key point with one to `targetsPerPoint` targets.
- For any bank, filling what `refillNeed` asks for ends: no bank is short for ever.
- `nextQuestion` gives a question whenever the bank holds one that practice may ask.
- `learning/levels.property.test.ts` gains: an idea is never Holding with an unpassed target unless a run passed, and
  a new lesson never lowers a level.
- `tests/repo/core-exports.test.ts` passes with its counts unchanged, and nothing outside `learning/kinds.ts`
  and `learning/catalogue.ts` reads `asks`: levels, History and the plan ask those two.

## Order of work

Each step ships alone. Before a step that adds checks is turned on, the checks are run over the banks in the owner's
own record, which costs no call, and the share dropped goes in the pull request.

1. **The catalogue and `asks`.** One field replaces `type` and `frame`; the bank prompt names the types and their
   rules; the model still picks the type, and `unfit` holds it to the mechanics. Done when no code reads `type` or
   `frame`, and a new bank holds no bare choice that asks why.
2. **The wording checks:** `copied`, `giveaway`, `usedCase`, `stated`. Done when a new OLTP bank has no item that is a
   card's sentence, and the share each check drops is known.
3. **Targets.** The lesson writes them, code bounds them, the record keeps them. Nothing reads them yet. Done when
   lessons for ten ideas of different kinds give counts that follow the content (a fact one or two, a mechanism three
   or more), not one number for all, and the lesson's share of the budget in "Costs" is known.
4. **Slots, the bank by target, and grading by target,** with `leaks` and `unaimed`. `bankRange`, `refillBelow` and
   `MIN_TYPES` go. Done when a new OLTP bank asks each target once, no mistake three times, has a why, a near miss
   and a what-if, and the budget in "Costs" is met. Decision 0007 ("a question is written for a target, of a type
   code chooses, and checked by code") is written with this step.
5. **The order of asking** in `nextQuestion`. Done when a key point answered right on its first target is next asked
   its second.
6. **Holding needs every target passed.** Last, so no idea is held back for a target that practice could not yet
   reach. Done when the level tests above pass and an idea with a deep key point reaches Holding only after its last
   target.

The design has worked when the four failures in "The problem" are gone from banks written afresh for the OLTP idea and
for one idea of each other kind, at a wait the owner accepts.

## Alternatives considered

**The whole design that lost: a formal description of each idea, checked by code.** The earlier draft of this
document had the lesson write the idea's _dimensions_ (rows: few or many; latency: milliseconds or minutes) and a
_verdict_ from them to an outcome. Every option carried its place on each dimension, code proved the key from the
labels and dropped mirror-image options, and a fixed blueprint per idea kind said which kinds of thinking a bank must
hold. It lost for four reasons:

- It fits content that is a classification. A mechanism, a procedure or a piece of code has no dimensions worth the
  name, and those are where "why" and "what if" matter most.
- Code proved the labels, not the text. A model that labels a scan "by key" and keys it to match passes.
- Its blueprint was a quota per idea kind, which is the fixed count this design removes.
- It cost a third more tokens in every bank reply for labels that were thrown away after checking.

Its one strength, telling a near miss from an opposite, is kept in a cheaper form: a `distinction` target that guards a
named wrong answer, and `unaimed`.

Others:

- **A model answers each question without the lesson.** The most direct test of "obvious". It is a call per bank, on
  the wait the learner sits through, and it cannot tell a question the wording gives away from one the model simply
  knows. A narrower form, showing a model only a choice's options without its prompt, tells those apart, but it is
  still a model judging a question and a call per bank. It is declined; `giveaway` and `unaimed` do what code can.
- **The model says a number.** Shorter than targets. It cannot be checked, drifts to the same number for every key
  point, and tells a refill nothing about what is missing.
- **The model picks each question's type.** It is today's design with a longer list. The prompt already pleads
  against the plain choice.
- **Types as a second field beside `type` and `frame`.** It keeps old questions readable, which nothing needs, and
  leaves three fields that overlap.
- **Targets written by the bank call.** The lesson would arrive sooner. But targets cite must-haves and wrong
  answers, which the lesson call writes, and every refill needs them, so they belong with the lesson in one event.
- **Keep the transfer case out of the catalogue's way by making every new-case question a transfer.** Levels would
  then reach Holding on the first typed `predict`. The transfer case stays a question of its own.

## Left out on purpose

- Retiring questions that answers show to be too easy. With one learner and a few answers a question, there is too
  little to judge by.
- Dimensions shared across an area, and questions across ideas.
- Matching difficulty to the learner beyond the order of targets.
- Any change to the screens, the sitting planner, the schedule, Learned, or the thresholds of any level.

## Risks

- **The model writes three targets for everything.** The bounds stop too many, not sameness. Step 3's done-when is the
  test, and it comes before anything depends on targets.
- **Kinds are misjudged.** A mechanism called a `term` gets a `recall`. The cost is one shallow question, not a wrong
  one, and the catalogue's second type for the row is still asked later.
- **`copied` and `leaks` are loose.** `appearsIn` accepts four words in five, and a good question shares words with
  the lesson. The dry run in step 2 shows whether they drop good questions.
- **The first bank gets slower.** Stricter checks mean more top-ups. If the share of first banks needing one rises,
  the bank asks for a spare question per key point and keeps what passes.
- **Viewpoints.** A `decide` question has a right side. It must ask what the position holds under the stated
  conditions, never what the learner believes: the lesson prompt's "never grade agreement" still stands.

## Decided

- **Levels:** Holding needs every target passed; Learned does not. Learned stays quick, and Holding is the claim of
  understanding.
- **Bounds:** 1 to 5 targets a key point, 12 an idea, 3 questions a target, 2 targets a key point in the first bank.
  They keep today's first wait and stop a short lesson carrying an hour of questions.
- **Whole-idea question:** exactly one for an idea with two key points or more; the model does not decide it. The
  wrap-up is built on it.
- **A blind attempt by a model:** no. It is a model judging a question and a call per bank.
- **The wait:** at most a fifth longer from lesson start to first bank, and at most one first bank in five topped
  up. Past that the remedies in "Costs" apply, in order.
- **Measurement:** from `model-calls.log` and the record as they are, and a one-off run per step. No new store, so
  the call log keeps knowing nothing of teaching.
- **Words:** target; the ten types as named; the check is `usedCase`, not "stale". Each avoids a word the code
  already uses for something else.
- **Decision record:** 0007, written with step 4, when the structure it records first exists.

## Open questions

Only what needs data that does not exist yet:

1. **Do models vary the number of targets with the content?** Known at step 3, from ten lessons across kinds. If
   every key point gets three, the lesson prompt is reworked before step 4 builds on it.
2. **Are `copied` and `leaks` too loose at `appearsIn`'s four words in five?** Known at steps 2 and 4, from each
   step's run over the banks in the record. Their thresholds are set then.
3. **Is the budget met?** Known at steps 3 and 4, from the before-and-after run of ten ideas.
