# 0005. Changes and screens go through intents and one session object each

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

A screen could hold a Space's state and edit it, or ask the core for small pieces and decide what comes next. Both put
rules in the interface, and then each place that shows the same thing owns its own stopping, failing and "one at a
time". The record is also read by many windows and many Spaces at once, and sync can change it at any moment.

## Decision

- **The record is changed by intents.** A Space handle (`src/core/record/space.ts`) has methods such as `addIdea`,
  `moveKeyPoint`, `splitIdea` and `recordAttempt` where an intent means more than one event or needs what only the
  record knows (where "after this one" is now), and `set(id, change)` and `remove(id)` for the rest. Each works out
  what to write from the Space as it is, appends the events, and returns precise types. Callers hold ids, never events,
  clocks or positions.
- **The record is read once at a time.** What is read across Spaces comes from one `read()`, a `Reading`: each Space's
  logs are read once per reading, however many a window draws. The caller decides when to read again.
- **Screens read one session.** Study (an idea's page), the sitting (a visit), the tutor and drafting each give a
  screen a `state()` and a few intents. The screen decides nothing: which step is next, which question and what an
  answer counts for live in the core. No intent throws: a failure is `state().error` and the record is as it was.
- **A sitting has no plan.** The planner (`learning/sitting.ts`) is asked for the next step after every answer, from
  the record and what the visit has done, so stopping costs nothing and nothing goes stale. A visit opens a new Space with its big picture, reviews before
  it teaches, re-asks a miss in a new form after a few other questions, and ends in "that's a full visit", which the
  learner may extend. Only the learner stops a visit.
- **The tutor writes nothing.** Its replies are streamed text, built from the lesson and the learner's own note and
  highlights, and are neither graded nor kept in the record. Its state is one session per window, so a reply survives
  moving between steps of the idea's page.
- **Drafting is one function per draft.** Each returns `{ result, stop }`; replies are validated and a bad one is a
  `ModelError`, never a half-trusted draft.

## Consequences

- Adding a new kind of change means a new intent, not a union case that every caller must narrow.
- The UI can be tested with a fake core session, and the sessions with a fake port.
- A window sees a state that changes only when the session says so, and a reply survives page changes.
- Reading once per refresh means a caller can see slightly old state until it reads again, which is its choice.

## Alternatives considered

- **One `edit(change: Edit)` union.** It is the same list of intents spelled as data, with one return type.
- **A draft the caller edits and the core diffs.** It cannot tell a split or merge from a delete and some creates, and
  cannot say where a sibling goes without exposing positions.
- **Each method reading for itself.** A refresh once read every Space fifteen times.
- **A cache between readings.** It would have to guess when sync made it stale.
- **A function returning a stream per call, with the screen holding the text.** Each place showing a reply would own
  stopping, failing and "one at a time", and a reply would be lost when its step went.
- **One generic `draft(kind, input)` over a registry.** Its types would be a union every caller must narrow.
- **A per-idea tutor thread kept in the record.** Not done: the tutor has no memory between questions.
