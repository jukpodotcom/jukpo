# 0003. The learning record is a log of events per device, replayed to one state

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

The record holds the person's Spaces and everything they did in them. A person should be able to use Jukpo on several
computers without a server, by keeping the record in a folder their sync tool already copies (Dropbox, iCloud Drive,
OneDrive, Syncthing). Levels, what comes back when, and History are worked out from what happened, so what happened
must be kept, not only where things stand now.

A sync tool is safe for a file that one computer writes. When two computers change the same file before it syncs, the
tool keeps one and drops the other, or leaves a "conflicted copy". Edits to the structure of a Space (renames, moves,
splits) must still merge without anyone choosing a side.

## Decision

**No log file is written by two devices, and the Space is the replay of every device's events.**

- **A log per device.** Every change, and every act of the learner, is one event, one line, appended to that device's
  own file: `spaces/<id>/log/<device>/<yyyy-mm>.jsonl`. A line is written whole, so a write cut short shows none of
  it and is read again when the rest arrives. Nothing in a log is ever rewritten. Related events (a lesson with its
  questions) are one `batch` line, so they land together or not at all.
- **A hybrid logical clock.** Each event carries `h = [time, counter]`. A device stamps `[now, 0]` when now is ahead of
  everything it has seen, and the next counter otherwise, so its own events never go backwards. Others' clocks more
  than a day ahead of now are ignored when stamping, so one wrong clock cannot drag every device forward. Events are
  ordered by `h`, then device, then id: a total order every device computes alike.
- **Replay converges and repairs.** The raw fold (`fold.ts`) is a join of facts: the same set of events gives the same
  result however they arrive, late, in pieces or twice. Replay (`replay.ts`) turns it into a Space that is always
  valid: a thing in a retired parent follows its successor, an orphan ends in a derived Unsorted area, a cycle is
  broken by the later edge, siblings with one position order by id. Replay repairs and never refuses, so an edit never
  fails because of what another device did. A change worked out from what a Space held (a split, an order) is the one
  case refused as `stale`.
- **Content is written once under its hash.** Generated lessons and overviews are files named by the hash of their
  bytes (`content.ts`), and an event names them. Two devices writing the same content write the same file, and a
  damaged one is set aside and regenerated.
- **Notes are the one mutable file.** A note is written only if it is still what the editor read; a sync tool's
  conflicted copies come back with it and are never merged.
- **Erasure is a marker.** "Delete forever" writes `erased/<id>.json` first, then removes `spaces/<id>/`; the marker
  tells every other device to remove its copy, and nothing may write into a marked Space. Erasure refuses when in
  doubt: it needs the Space's logs to show it archived, deleted, split or merged away, and no staying Space of its
  lineage still reading them (see `erase.ts`). The port's only way to remove anything is `eraseSpace(id)`, which takes
  an id, never a path.
- **What is not understood is kept, not lost.** An event of a kind or version this app does not know is kept in the log
  and not applied; if it could have changed the structure, the Space opens read-only. A torn or unreadable line costs
  that line only.

Replay's repairs, in full (`replay.ts`):

- A thing in a retired parent follows the successor; one whose chain does not end at a live entity (or runs past 16
  steps), or an idea whose area is gone or never arrived, ends in **Unsorted**, a derived area shown last.
- A key point whose idea is gone goes with it (its evidence stays in the log), and so do its must-haves and wrongs.
- Siblings with one position order by id; a builds-on that would close a cycle is ignored (the later loses).
- An idea is **frozen** while the lesson it shows was blamed, by a report or a failed independent check made while the
  named idea showed that lesson.
- An attempt's `counts` is its device's claim corrected per key point by `learning/cold.ts`, in the order of events; a
  reported error cancels only that answer.
- A question whose answers were disputed ("I did say that") on `retireDisputes` distinct answers, or credited by a model
  without words they hold on `retireQuoteFails`, is out of its bank, as if retired.
- A lesson is shown by an opaque `LessonId` (`lesson-id.ts`), the same on every device; which idea's folder holds its
  file stays in `lessonHomes`.
- The result: every live idea is in a live area or Unsorted, every live area is in the Space, no key point is in two
  ideas, every list is totally ordered, and nothing shown is uneditable.

Facts are kept, judgements are worked out: levels, cold evidence and the review schedule are rules in the core that
read the replayed facts, so a better rule re-reads every past answer.

## Consequences

- Sync works through any tool that copies files, with no server, and no answer is ever lost to a conflict.
- Every change must be an event of a known kind, and a new kind needs a version rule for older readers (an optional
  field is ignored; anything else raises `v` or is a new kind).
- Replay's repairs are code the whole design depends on, with tests that check convergence over shuffled events.
- Logs only grow; the cost is reading them, which the record does once per refresh and folds incrementally.
- A device's clock can be wrong: it is bounded by the day rule, but a far-behind clock still orders its events early.

## Alternatives considered

- **One JSON document per Space, rewritten on each change.** Simplest, but two computers changing it before a sync
  lose one side, and the history the learning rules read is gone.
- **A log only for answers, with structure as snapshots, newest wins.** Smaller, but an edit made at the same time on
  another computer is dropped, not merged.
- **SQLite.** Easy to query, but a sync tool corrupts a database two computers change, and it is not plain files.
- **Operational transform or a CRDT library.** Heavier than needed: the events here are few kinds, and a join over a
  total order with repairs is enough.
