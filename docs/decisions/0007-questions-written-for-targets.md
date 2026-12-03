# 0007. A question is written for a target, of a type code chooses, and checked by code

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

Questions were too easy: a model asked to write so many questions about a key point, of types it picked, fell back on
restating the key point, and nothing in code could tell an easy question from a hard one. The full reasoning, and the
alternatives weighed, are in [`docs/designs/question-improvement.md`](../designs/question-improvement.md).

## Decision

- **A key point is tested through its targets.** The lesson call writes each key point's targets: the separate things
  understanding it lets a person do, each with its kind of content (`TARGET_KINDS`). How many a key point has is how
  many questions it is worth. Code bounds and repairs them (`teaching/targets.ts`) and the record keeps them as
  `target.create` lines inside `teaching.set`, active while the idea shows that lesson.
- **Code chooses the type; the model writes the question.** `learning/catalogue.ts` is the one place that says which
  types test which kind of content and which mechanics carry each type. A bank request lists slots, each a target and
  the type chosen for it (`askFor`), and a reply's question names its slot. Its key point, target and type are the
  slot's, and one question is kept a slot.
- **Every check on a question is code.** `teaching/question-rules.ts` holds each rule the prompts state beside its
  check (`unfit`, `copied`, `stated`, `giveaway`, `usedCase`, `leaks`, `unaimed`); no model judges a question.
- **A question is graded against its target.** Its answer is marked against the must-haves its target shows, so a
  question may ask for one thing; a transfer case and a whole-idea question are marked against every must-have.
- **The bank follows the learner.** `learning/bank.ts` asks for a question on a target the learner has reached, and
  the next, when it has no unseen one and fewer than `questionsPerTarget`. Which targets are reached is worked out
  from the answers and stored nowhere.

## Consequences

- A new type of question is a row in the catalogue, a line in `question-rules.ts` and, if it needs one, a check: one
  place each, which the catalogue's test holds together.
- On disk a question's type and a target's kind are any word, narrowed when read, so a later version can add one
  without an older one losing the line.
- Banks grow by target as the learner moves through them: fewer questions are written that nobody reaches, and more,
  smaller refill calls are made, one each time a target's questions have all been seen.
- A dropped question leaves its slot open, and the first bank's top-up or upkeep asks again; there is no other retry.

## Alternatives considered

- **The model picks each question's type.** Today's design with a longer list; the prompt already pleaded against the
  plain choice and could not hold the model to it.
- **The model says how many questions a key point needs.** It cannot be checked and tells a refill nothing about what
  is missing.
- **A formal description of each idea, checked by code.** It fits content that is a classification and little else;
  the design document gives the full reasons.
