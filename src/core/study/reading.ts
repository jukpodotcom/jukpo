/**
 * Lesson reading: where the learner is in an idea's lesson and where each
 * press takes them, from the first words streamed while it is written to the
 * end of its cards. Pure and synchronous: study.ts says what is on screen and
 * what the record and the writing say, this says where to go (a move: `Walk`, `Begun` or `Moved`), and
 * study.ts draws it and writes what it counts for.
 *
 * Hides:
 * - the reading of a lesson still being written (draft.ts: what of it may be
 *   shown, the learner's place, what was on screen), kept per idea across
 *   leaving it and only in memory, like the job writing it (a quit before it
 *   is kept loses it, and writes no read for what was read), with the
 *   learner's guess at its opening problem, which has no lesson file to be
 *   kept with yet; a failed writing starts the reading again;
 * - that coming back while it is written goes on at the same place, and the
 *   head says Continue once it is past the opener;
 * - how a reading is settled against the lesson kept: which cards count as
 *   read (those read in these very words, the one on screen last), and which
 *   come back at the next Next for the quick check they did not have then
 *   ("folded": read in these words, the text tucked away, and showing it again
 *   counts nothing more) or because the kept lesson words them differently
 *   ("open", check or not), with the card to go on at after them;
 * - the card the kept lesson was left at (resume);
 * - that only an opener that asks for something (a problem's guess, a
 *   viewpoint's take) is a step of its own: a hook or a worked example is the
 *   top of the first card, and while only it is written it is shown as the
 *   beginning of that card, the rest still to come;
 * - where Next goes from the opener, a card, an owed check and the last card
 *   (the checks still owed, then Explain it);
 * - which news of the writing moves the step on screen.
 *
 * What a caller may rely on:
 * - the learner is never pulled back or moved by news alone: news redraws the
 *   place they are at (a card they waited for appears; the one they read
 *   stays), and the lesson kept keeps them where they are;
 * - Next never passes what is written, but stops at a wait for it;
 * - a card counts as read only when it was on screen in the words kept;
 * - owed checks come in the order the cards were read, and only for the
 *   lesson file they were worked out against;
 * - nothing here reads the record or the clock, writes, or waits.
 */
import {
  forward,
  readable,
  readSoFar,
  seen,
  settle as settleDraft,
  showing,
  startDraft,
  type Draft,
  type Readable,
  type Waiting,
} from "./draft";
import type { LessonState } from "./lessons";
import type { CardId, IdeaId, KeyPointId } from "../ids";
import { openerFor } from "../teaching";
import type { IdeaKind, LessonId, LessonRead, Opener } from "../types";

/** The step on screen, as far as reading looks at it (study.ts's `Step`). */
export type OnScreen =
  | { readonly kind: "opener"; readonly whole: boolean; readonly draft: boolean }
  | {
      readonly kind: "card";
      readonly index: number;
      readonly of: number;
      readonly draft: boolean;
      readonly owed: "folded" | "open" | null;
      /** Only the opener that tops it is written yet. */ readonly coming?: boolean;
    }
  | { readonly kind: "writing" | "head" | "explain" | "recall" | "end" | "reading" | "practice" | "know" | "offer" };

/** What reading is told at each press or piece of news. */
export interface At {
  readonly step: OnScreen;
  /** The kept lesson being read in this session, if one is. */
  readonly kept: LessonRead | null;
  /** The job writing the idea's lesson, if any. */
  readonly job: LessonState | null;
  /** The learner's guess at the opening problem, as the session has it. */
  readonly guess: string;
}

/**
 * How far the lesson being read has got while it is written, for the quiet line above the step; `done` once it is
 * whole, which a first lesson still is after it is kept, while its first bank is written.
 */
interface Progress {
  readonly cards: number;
  readonly of: number;
  readonly done: boolean;
}

/**
 * What reading says of the lesson being written at the learner's place: a wait, its opener, or a whole card.
 * Only reading's facts: the page's own fields (no id, file or check yet) are study.ts's to fill in.
 */
type DraftStep =
  | { readonly kind: "writing"; readonly waiting: Waiting; readonly read: readonly string[] }
  | {
      readonly kind: "opener";
      readonly opener: { readonly kind: Opener; readonly text: string };
      readonly cards: number;
      readonly whole: boolean;
    }
  /**
   * A card. `opener`: on the first card, a hook or worked example it begins with; `coming`: only that opener is written
   * yet (the card's own text is "" and Next waits for it).
   */
  | {
      readonly kind: "card";
      readonly index: number;
      readonly of: number;
      readonly about: boolean;
      readonly text: string;
      readonly then: "card" | "end";
      readonly opener: { readonly kind: Opener; readonly text: string } | null;
      readonly coming: boolean;
    };

/** A card of the kept lesson to show. */
export interface CardMove {
  readonly to: "card";
  readonly kept: LessonRead;
  readonly index: number;
  /** Shown again for its check ("folded": read in these words; "open": read in other words), or null. */
  readonly owed: "folded" | "open" | null;
  /** Where Next goes from it: the next card, an owed check, or the end of the cards. */
  readonly then: "card" | "check" | "end";
  /** Showing it is a card read: the lesson remembers it as where it was left. */
  readonly read: boolean;
  /** Its quick check may be asked now (not when the lesson came in under the learner: the check is owed). */
  readonly check: boolean;
}

/** The lesson being written, drawn at the learner's place in it. */
export interface DraftMove {
  readonly to: "draft";
  readonly step: DraftStep;
  readonly job: LessonState | null;
  readonly progress: Progress | null;
  /**
   * The lesson's words are on screen (the 30-minute rule sees them); `ready`: some point of the idea is ready, for the
   * reading hint. Null for a wait.
   */
  readonly shown: { readonly ready: boolean } | null;
  /** On the opener: the guess held for it and the problem it answers. */
  readonly opener: { readonly guess: string; readonly problem: string | null } | null;
}

/** Nothing to draw. */
type Stay = { readonly to: "stay" };

/** The kept lesson's opener. */
type OpenerMove = { readonly to: "opener"; readonly kept: LessonRead };

/** A step through the lesson: a card, the lesson being written, or, after the last card, Explain it. */
export type Walk = CardMove | DraftMove | { readonly to: "explain" } | Stay;

/** Where Start or Continue goes. */
type Begun =
  /** The lesson is to be written and read as it comes: `show` is drawn first, then the writing is asked for. */
  | { readonly to: "write"; readonly show: DraftMove | Stay }
  /** It was kept while the learner was away from its reading: the reading is settled against it (`settle`). */
  | { readonly to: "settle"; readonly kept: LessonRead }
  | OpenerMove
  | CardMove;

/** What news of the writing does to the step on screen. */
type Moved =
  | DraftMove
  | Stay
  /** The lesson being read was kept: the reading is settled against it (`settle`, once the kept lesson is read). */
  | { readonly to: "settle" }
  /** The writing is gone (stopped, or the idea split): if the idea is gone too, so is its reading (`drop`). */
  | { readonly to: "gone" }
  /** Only the news changes: the job's state and how far it has got. */
  | { readonly to: "news"; readonly job: LessonState | null; readonly progress: Progress | null };

/**
 * What Start or Continue knows: the idea's lesson in the record (null when it has none of its own yet) and where it was
 * left.
 */
export interface Begin {
  readonly kept: LessonRead | null;
  readonly job: LessonState | null;
  readonly progress: { readonly lesson: LessonId; readonly card: CardId } | null;
  /**
   * For a lesson still to be written: how the idea's lessons open, its key points, and whether some point of it is
   * ready.
   */
  readonly kind: IdeaKind;
  readonly points: number;
  readonly ready: boolean;
}

/** A reading settled against the lesson kept: what to write, then (`owe`) where the learner goes on. */
interface Settling {
  /**
   * The kept cards read in these very words, in the order read, but the one the learner is on: each is written as read.
   */
  readonly read: readonly number[];
  /** The guess given while it was written, to keep with the lesson; "" if none. */
  readonly guess: string;
  /** What was read reads differently in the lesson kept: it was set out again since. */
  readonly changed: boolean;
  /**
   * Sets the checks the reading owes and says where the learner goes on.
   * Called at most once, after the record has been read, with which kept cards have a check not yet answered.
   * Not calling it (the idea was left meanwhile) owes nothing new and leaves any checks owed before as they were.
   */
  owe(unanswered: (index: number) => boolean): Walk | OpenerMove;
}

export interface Reading {
  /** Start or Continue: on from the card the lesson was left at, its opener, or the lesson being written. */
  begin(idea: IdeaId, from: Begin): Begun;
  /** From the opener on to the first card. */
  start(idea: IdeaId, at: At): Walk;
  /** Next on a lesson step: the next card, an owed check, the end of the cards, or the wait for what is not written. */
  next(idea: IdeaId, at: At): Walk;
  /** The kept lesson at the card that teaches a key point (the first card if none does). */
  teaching(idea: IdeaId, kept: LessonRead, point: KeyPointId): Walk;
  /** The writing moved: what becomes of the step on screen. */
  moved(idea: IdeaId, at: At): Moved;
  /**
   * The lesson being read is kept: the reading as written ends now (news that follows finds none). Null if there was
   * none.
   */
  settle(idea: IdeaId, step: OnScreen, kept: LessonRead): Settling | null;
  /** Holds the guess at the opening of a lesson still being written; false if there is no such reading. */
  guess(idea: IdeaId, text: string): boolean;
  /** The reading as written is past its opener: the head says Continue. */
  midway(idea: IdeaId): boolean;
  /** The idea is gone: its reading and its owed checks with it. */
  drop(idea: IdeaId): void;
  /**
   * What the quiet line above a lesson step says of the writing: how far the lesson has got while it is written, and
   * whole (its questions still coming) while a first lesson's first bank is written after it is kept (`kept`, being
   * read); null once nothing is being written for it.
   */
  progress(idea: IdeaId, job: LessonState | null, kept: LessonRead | null): Progress | null;
  /**
   * What of the lesson being read as it is written may be read now, ahead of the learner too; null when none is being
   * written.
   */
  sofar(idea: IdeaId, job: LessonState | null): Readable | null;
}

/** A lesson being read as it is written. */
interface Written {
  draft: Draft;
  guess: string;
  readonly opener: Opener;
  readonly points: number;
  readonly ready: boolean;
}

/**
 * Cards read as the lesson was written that come back at the next Next, in order, and the card to go on at after them.
 */
interface Owed {
  readonly lesson: LessonId;
  readonly list: { readonly index: number; readonly folded: boolean }[];
  readonly after: number;
}

const STAY: Stay = { to: "stay" };

/**
 * An opener that asks the learner for something (a guess at the problem, a take) is a step; one that asks nothing is
 * the top of the first card.
 */
export const openerAsks = (kind: Opener): boolean => kind === "problem" || kind === "take";

/** A new reading of a lesson that opens this way: one whose opener asks nothing starts at its first card. */
const startFor = (opener: Opener): Draft =>
  openerAsks(opener) ? startDraft() : { ...startDraft(), place: { at: "card", index: 0 } };

/** What a wait is for, from where the learner is. */
const waitAt = (draft: Draft): Waiting => {
  const p = draft.place;
  return p.at === "opener"
    ? { for: "opener" }
    : p.at === "card"
      ? { for: "card", index: p.index }
      : { for: "questions" };
};

/** Whether the step on screen is the lesson being read as it is written (so news of the writing moves it). */
const onDraft = (step: OnScreen): boolean =>
  step.kind === "writing" || ((step.kind === "opener" || step.kind === "card") && step.draft);

export function createReading(): Reading {
  const written = new Map<IdeaId, Written>();
  const owing = new Map<IdeaId, Owed>();

  const readableOf = (w: Written, job: LessonState | null): Readable => readable(job, w.opener, w.points);
  const owedOf = (idea: IdeaId, kept: LessonRead | null): Owed | null => {
    const o = owing.get(idea);
    return o && kept?.id === o.lesson ? o : null;
  };

  const progressOf = (idea: IdeaId, job: LessonState | null, kept: LessonRead | null = null): Progress | null => {
    // A first lesson is kept before its first bank is written: whole, and the learner reads on while the questions
    // come.
    if (job?.phase === "ready" && job.step === "questions")
      return kept ? { cards: kept.cards.length, of: kept.cards.length, done: true } : null;
    const w = written.get(idea);
    if (!w || job?.phase !== "writing") return null;
    const r = readableOf(w, job);
    return { cards: r.cards.length, of: r.of, done: r.done };
  };

  /**
   * Where Next goes from a card of the kept lesson, and what showing it counts for; `owed` when it comes back for its
   * check.
   */
  const goOn = (
    idea: IdeaId,
    kept: LessonRead,
    index: number,
    owed: { folded: boolean } | null,
  ): Pick<CardMove, "owed" | "then" | "read"> => {
    const o = owedOf(idea, kept);
    const to = owed !== null ? (o?.after ?? index + 1) : index + 1;
    const then = o && o.list.length > 0 ? "check" : to < kept.cards.length ? "card" : "end";
    return { owed: owed ? (owed.folded ? "folded" : "open") : null, then, read: !owed?.folded };
  };

  /** A card of the kept lesson (nothing when no lesson is kept). */
  const card = (
    idea: IdeaId,
    kept: LessonRead | null,
    index: number,
    owed: { folded: boolean } | null,
    check = true,
  ): CardMove | Stay => (kept ? { to: "card", kept, index, ...goOn(idea, kept, index, owed), check } : STAY);

  /** The learner's place in the lesson being written, drawn; what is on screen is remembered as read. */
  const draw = (idea: IdeaId, job: LessonState | null): DraftMove | Stay => {
    const w = written.get(idea);
    // Kept: the reading is settled against it next, from where the learner is now.
    if (!w || job?.phase === "ready") return STAY;
    const progress = progressOf(idea, job);
    const base = { to: "draft" as const, job, progress, shown: null, opener: null };
    if (job?.phase === "failed")
      return { ...base, step: { kind: "writing", waiting: waitAt(w.draft), read: readSoFar(w.draft) } };
    const r = readableOf(w, job);
    const s = showing(w.draft, r);
    w.draft = seen(w.draft, s);
    const shown = { ready: w.ready };
    if (s.kind === "opener") {
      return {
        ...base,
        shown,
        opener: { guess: w.guess, problem: s.opener.kind === "problem" ? s.opener.text : null },
        step: { kind: "opener", opener: s.opener, cards: r.of, whole: r.openerWhole },
      };
    }
    // An opener that asks nothing is the top of the first card: read with it, and shown alone while the card is still
    // to come.
    const top =
      r.opener &&
      !openerAsks(r.opener.kind) &&
      (s.kind === "card" ? s.index === 0 : s.waiting.for === "card" && s.waiting.index === 0)
        ? r.opener
        : null;
    if (top) w.draft = seen(w.draft, { kind: "opener", opener: top });
    if (s.kind === "waiting") {
      if (top)
        return {
          ...base,
          shown,
          step: { kind: "card", index: 0, of: r.of, about: !r.done, text: "", then: "card", opener: top, coming: true },
        };
      // Nothing of the first card's opener yet: the wait for the lesson to begin.
      const waiting =
        s.waiting.for === "card" && s.waiting.index === 0 && !r.opener ? { for: "opener" as const } : s.waiting;
      return { ...base, step: { kind: "writing", waiting, read: readSoFar(w.draft) } };
    }
    return {
      ...base,
      shown,
      step: {
        kind: "card",
        index: s.index,
        of: r.of,
        about: !r.done,
        text: s.text,
        then: s.index + 1 < r.of || !r.done ? "card" : "end",
        opener: top,
        coming: false,
      },
    };
  };

  /**
   * On from the learner's place in the lesson being written, once from the step on screen (a second press before it is
   * drawn would pass a card never shown). While it is written, the new place is drawn. Once it is kept, with the news
   * of it still on the way, nothing is drawn but the press is not lost: settling the reading against the kept lesson,
   * which that news brings, puts the learner at the new place. Once failed, the failure says where they are.
   */
  const forwardDraft = (idea: IdeaId, at: At): DraftMove | Stay => {
    const w = written.get(idea);
    const job = at.job;
    if (!w || (job?.phase !== "writing" && job?.phase !== "ready")) return STAY;
    const p = w.draft.place;
    const onPlace =
      at.step.kind === "opener"
        ? p.at === "opener"
        : at.step.kind === "card" && p.at === "card" && p.index === at.step.index;
    if (!onPlace) return STAY;
    w.draft = forward(w.draft, readableOf(w, job));
    return draw(idea, job);
  };

  /**
   * Past the last card: the checks still owed, then Explain it (the first guess is read with it, not beside the
   * lesson).
   */
  const afterCards = (idea: IdeaId, kept: LessonRead | null): Walk => {
    const owed = owedOf(idea, kept)?.list.shift();
    if (owed) return card(idea, kept, owed.index, { folded: owed.folded });
    owing.delete(idea);
    return { to: "explain" };
  };

  /**
   * The kept lesson from its beginning: its opener, if it asks for something, else its first card (which the opener
   * tops).
   */
  const fromTop = (idea: IdeaId, kept: LessonRead): OpenerMove | CardMove =>
    openerAsks(kept.opener.kind)
      ? { to: "opener", kept }
      : { to: "card", kept, index: 0, ...goOn(idea, kept, 0, null), check: true };

  const start = (idea: IdeaId, at: At): Walk => {
    // An opening still being written cannot be passed: the learner would leave a problem they have not seen whole.
    if (at.step.kind === "opener" && !at.step.whole) return STAY;
    if (!at.kept) return forwardDraft(idea, at);
    return card(idea, at.kept, 0, null);
  };

  return {
    begin(idea, from) {
      if (!from.kept) {
        // None yet for this idea (or only the one it was split from): it is written, and read as it comes, from where
        // the learner was.
        const had = written.get(idea);
        // After a failure the lesson is written afresh, its opening problem perhaps another: the reading and the guess
        // start again.
        const fresh = !had || from.job?.phase === "failed";
        const opener = openerFor(from.kind);
        written.set(
          idea,
          fresh
            ? { draft: startFor(opener), guess: "", opener, points: from.points, ready: from.ready }
            : { ...had, ready: from.ready },
        );
        return { to: "write", show: draw(idea, from.job) };
      }
      // It was written while the learner was away from it: what they read then is settled first.
      const kept = from.kept;
      if (written.has(idea)) return { to: "settle", kept };
      if (from.progress === null || from.progress.lesson !== kept.id) return fromTop(idea, kept);
      // The card the lesson was left at, or the first.
      const left = from.progress.card;
      const index = Math.max(
        0,
        kept.cards.findIndex((c) => c.card === left),
      );
      return { to: "card", kept, index, ...goOn(idea, kept, index, null), check: true };
    },

    start,

    next(idea, at) {
      const step = at.step;
      if (step.kind === "opener") return start(idea, at);
      if (step.kind !== "card") return STAY;
      // A first card whose own text is still to come cannot be passed: the learner would skip it.
      if (step.draft) return step.coming ? STAY : forwardDraft(idea, at);
      // Checks owed by cards read as the lesson was written come first, in order; then on from where the learner was.
      const o = owedOf(idea, at.kept);
      const owed = o?.list.shift();
      if (owed) return card(idea, at.kept, owed.index, { folded: owed.folded });
      const to = step.owed !== null && o ? o.after : step.index + 1;
      owing.delete(idea);
      if (to < step.of) return card(idea, at.kept, to, null);
      // The last card: Explain it.
      return afterCards(idea, at.kept);
    },

    teaching(idea, kept, point) {
      const at = kept.cards.findIndex((c) => c.keyPoints.includes(point));
      return card(idea, kept, Math.max(0, at), null);
    },

    moved(idea, at) {
      if (!written.has(idea)) return { to: "news", job: at.job, progress: progressOf(idea, at.job, at.kept) };
      if (at.job?.phase === "ready" && onDraft(at.step)) return { to: "settle" };
      if (at.job === null && onDraft(at.step)) return { to: "gone" };
      if (onDraft(at.step)) return draw(idea, at.job);
      return { to: "news", job: at.job, progress: progressOf(idea, at.job, at.kept) };
    },

    settle(idea, step, kept) {
      const w = written.get(idea);
      if (!w) return null;
      written.delete(idea);
      const done = settleDraft(w.draft, { opener: kept.opener.text, cards: kept.cards.map((c) => c.text) });
      // The card the learner is on is written last, as where the lesson was left.
      const here = done.place.at === "card" ? done.place.index : null;
      return {
        read: done.read.filter((i) => i !== here),
        guess: w.guess,
        changed: done.changed,
        owe(unanswered) {
          // On screen still: the card they are reading keeps its place (in its kept words) and owes its check, like
          // those before it.
          const reading = step.kind === "card" && step.draft && step.index === here;
          const behind = done.passed.filter((i) => (here === null ? true : reading ? i <= here : i < here));
          // A card read in other words comes back open, check or not, so the kept words are read; one read as kept
          // comes back folded for its check.
          const list = behind.flatMap((i) => {
            const asKept = done.read.includes(i) || (reading && i === here);
            if (!asKept) return [{ index: i, folded: false }];
            return unanswered(i) ? [{ index: i, folded: true }] : [];
          });
          if (list.length > 0)
            owing.set(idea, { lesson: kept.id, list, after: here === null ? kept.cards.length : here + 1 });
          else owing.delete(idea);
          if (done.place.at === "opener") return fromTop(idea, kept);
          if (here !== null) return card(idea, kept, here, null, !reading);
          return afterCards(idea, kept);
        },
      };
    },

    guess(idea, text) {
      const w = written.get(idea);
      if (!w) return false;
      w.guess = text;
      return true;
    },

    midway(idea) {
      const w = written.get(idea);
      if (!w) return false;
      // Past the opener; for a lesson whose first card is its way in, past what was there before any card was read.
      const p = w.draft.place;
      return openerAsks(w.opener)
        ? p.at !== "opener"
        : p.at === "end" || (p.at === "card" && (p.index > 0 || w.draft.cards[0] != null));
    },

    drop(idea) {
      written.delete(idea);
      owing.delete(idea);
    },

    progress: progressOf,

    sofar(idea, job) {
      const w = written.get(idea);
      return w && job?.phase === "writing" ? readableOf(w, job) : null;
    },
  };
}
