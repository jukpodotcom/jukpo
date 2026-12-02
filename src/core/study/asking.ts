/**
 * The question on screen: putting one to the learner, reading it back from the
 * step that holds it, and changing it while it is still the one shown.
 *
 * Hides: that a question is laid out once for its showing (a tap's order); that
 * its tag, what an answer would count for, is worked out from the rules, the
 * record and the device's own reason for practice (the sitting's, a lesson
 * check's, a note or the lesson's cards on screen, "try again"), in one place
 * for both the tag shown and the claim written (`deviceReason`); that a typed
 * question's unsent words are kept on the device and read back after the writes
 * still under way; that an Ask sits in the step it belongs to (a card, Explain
 * it, a recall, practice, a run) or in a past question looked at again, and is
 * changed through a turn's ticket (turns.ts), never after the screen moved on.
 *
 * What a caller may rely on:
 * - `asking` always gives a blank Ask in the "asking" stage, with its draft;
 * - `setAsk(t, …)` changes the question only while `t` is still its showing;
 * - `askOf` is the question the page shows now: the one looked at, while a past
 *   step is, else the step's;
 * - the device's drafts are written and cleared one after another (`later`,
 *   `clearDraft`), so an older text cannot land after a newer one or after the
 *   clear that an answer made;
 * - a tag that cannot be worked out leaves the question's tag as it was.
 */
import { claim, markPointsOf, unmarked, type AnswerOptions } from "./answers";
import { clearDraft, readDraft, writeDraft } from "../grading";
import type { IdeaId } from "../ids";
import { layoutTap } from "../learning/taps";
import type { Rules } from "../learning/rules";
import type { DeviceFiles, RandomPort } from "../port";
import type { IdeaView, SpaceState } from "../record/replay";
import type { SpaceId } from "../ids";
import type { FillQuestion, Question, TapQuestion, TypedQuestion } from "../types";
import type { Ticket } from "./turns";
import type { Screen } from "./screen";
import type { Ask, Tag } from "./session";
import type { StudyReads } from "./study";

/** What a question starts with, whatever its form: nothing answered yet. */
const UNANSWERED = {
  sent: null,
  typed: null,
  attempt: null,
  counted: null,
  thatsToday: false,
  pending: false,
  reading: false,
  summary: null,
  word: null,
} as const;

export const isTap = (q: Question): q is TapQuestion => q.form === "tap";
export const isTyped = (q: Question): q is TypedQuestion => q.form === "typed";
export const isFill = (q: Question): q is FillQuestion => q.form === "fill";

/** The questions of an idea's bank, once each. */
export const bankOf = (idea: IdeaView): Question[] =>
  idea.keyPoints.flatMap((k) => k.bank).filter((q, i, all) => all.findIndex((o) => o.id === q.id) === i);

/**
 * Which question an answer or a change is about: the step's own, or a past one asked again (`look`), whose answer is
 * practice and leaves the round alone.
 */
export type Where = "step" | "look";

export interface AskingDeps {
  rules(): Rules;
  now(): number;
  random: RandomPort;
  device: DeviceFiles;
  reads: Pick<StudyReads, "recent">;
}

export function createAsking(screen: Screen, deps: AskingDeps) {
  /** Draft writes go one after another, so an older text cannot land last. */
  let drafts: Promise<void> = Promise.resolve();
  /** How many questions have been put to the learner: each showing's own number (`Asked.shown`). */
  let showings = 0;
  const later = (job: () => Promise<void>): Promise<void> => (drafts = drafts.then(job));

  /**
   * Seam (reads): the one place the device's own reason for practice is worked out, for the tag and for the claim
   * written.
   */
  const deviceReason = (
    space: SpaceId,
    idea: IdeaId,
    inLesson: boolean,
    again = false,
  ): { practice: AnswerOptions["practice"]; until: number | null; minutes: number | null } => {
    // Try again on a question already answered: a re-ask, practice whatever else holds.
    if (again) return { practice: "reAsk", until: null, minutes: null };
    if (inLesson) return { practice: "inLesson", until: null, minutes: null };
    // A sitting's own reason (a re-ask, a recall right after the lesson) comes before what was read.
    if (screen.work?.sit?.practice) return { practice: screen.work.sit.practice, until: null, minutes: null };
    const recent = deps.reads.recent(space, idea);
    if (!recent) return { practice: undefined, until: null, minutes: null };
    return { practice: "notesOpen", until: recent.until, minutes: Math.floor((deps.now() - recent.at) / 60_000) };
  };

  /** Seam (cold): what an answer to `question` would count for now. */
  const tagOf = (state: SpaceState, idea: IdeaId, question: Question, inLesson: boolean, again = false): Tag => {
    const { session } = screen;
    if (!session) throw new Error("A tag is asked for with no session open.");
    const d = deviceReason(session.space, idea, inLesson, again);
    const c = claim(state, deps.rules(), deps.now(), idea, question, d.practice ? { practice: d.practice } : {});
    return {
      counts: c.counts === "cold",
      why: c.why,
      again: c.why === "notesOpen" ? d.until : c.again,
      minutes: c.why === "notesOpen" ? d.minutes : null,
      inMinutes:
        c.why === "notesOpen" && d.until !== null ? Math.max(1, Math.ceil((d.until - deps.now()) / 60_000)) : null,
    };
  };

  /** A question put to the learner: laid out once, with its tag and, for a typed one, the draft kept for it. */
  const asking = async (
    state: SpaceState,
    idea: IdeaId,
    question: Question,
    inLesson: boolean,
    again = false,
  ): Promise<Ask> => {
    const tag = tagOf(state, idea, question, inLesson, again);
    if (isTap(question))
      return {
        ...UNANSWERED,
        shown: ++showings,
        form: "tap",
        question,
        tag,
        layout: layoutTap(question, deps.random),
        stage: "asking",
        tap: null,
      };
    if (isFill(question))
      return { ...UNANSWERED, shown: ++showings, form: "fill", question, tag, stage: "asking", fill: null };
    // Asked again: the unsent words of the step's own question are not these. Otherwise, after the drafts still being
    // written: a learner who leaves as they type and comes straight back finds every word.
    const draft = again ? "" : await drafts.then(() => readDraft(deps.device, idea, question.id));
    return { ...UNANSWERED, shown: ++showings, form: "typed", question, tag, draft, markPoints: [], stage: "asking" };
  };

  /**
   * The typed answer this device sent in practice and the learner left unmarked (no model could read it): marking goes
   * on where it stopped.
   */
  const unmarkedAsk = (view: IdeaView, device: string): Ask | null => {
    const u = unmarked(view, device);
    if (!u) return null;
    const counted = { counts: u.counts === "cold", why: u.why };
    return {
      ...UNANSWERED,
      shown: ++showings,
      form: "typed",
      question: u.question,
      tag: { ...counted, again: null, minutes: null, inMinutes: null },
      draft: "",
      markPoints: markPointsOf(view, u.question),
      stage: "marking",
      sent: u.sent,
      attempt: u.attempt,
      counted,
    };
  };

  /** Puts an Ask back into the step that holds it. */
  const withAsk = (ask: Ask) => {
    const step = screen.session?.step;
    if (!step) return null;
    switch (step.kind) {
      case "card":
        return { ...step, ask };
      case "explain":
        return { ...step, ask };
      case "recall":
        return { ...step, ask };
      case "practice":
        return { ...step, ask };
      case "know":
        return { ...step, ask };
      default:
        return null;
    }
  };
  const stepAsk = (): Ask | null => {
    const step = screen.session?.step;
    return step && "ask" in step ? step.ask : null;
  };
  /** The question looked at again: asked once more, or as it was answered. */
  const lookAsk = (): Ask | null => {
    const look = screen.session?.look;
    return look?.kind === "question" ? (look.again ?? look.answered) : null;
  };
  /** Every question the page draws: the step's, the checks answered above it, and a past one looked at. */
  const screenAsks = (): Ask[] => {
    const step = screen.session?.step;
    return [
      ...(step && "ask" in step && step.ask ? [step.ask] : []),
      ...(step?.kind === "card" ? step.answered : []),
      ...(screen.session?.look?.kind === "question"
        ? [screen.session.look.again, screen.session.look.answered].flatMap((a) => a ?? [])
        : []),
    ];
  };
  /** The question on screen: the one looked at, while a past step is. */
  const askOf = (): Ask | null => (screen.session?.look ? lookAsk() : stepAsk());
  const inLessonStep = (): boolean =>
    screen.session?.step.kind === "card" ||
    screen.session?.step.kind === "explain" ||
    screen.session?.step.kind === "recall";

  /**
   * Changes the question on screen, if `t` is still its turn: `change` is given the Ask as it is now and returns it
   * unchanged to change nothing.
   */
  const setAsk = (t: Ticket, change: (now: Ask) => Ask, where: Where = "step"): void => {
    const now = where === "look" ? lookAsk() : stepAsk();
    if (!t.live() || !now) return;
    const next = change(now);
    if (next === now) return;
    const look = screen.session?.look;
    if (where === "look") {
      if (look?.kind === "question")
        screen.emit({ look: look.again ? { ...look, again: next } : { ...look, answered: next } });
      return;
    }
    const step = withAsk(next);
    if (step) screen.emit({ step });
  };

  return {
    later,
    clearDraft: (idea: IdeaId): Promise<void> => later(() => clearDraft(deps.device, idea)),
    deviceReason,
    tagOf,
    asking,
    unmarkedAsk,
    stepAsk,
    lookAsk,
    askOf,
    screenAsks,
    inLessonStep,
    setAsk,

    /** The typed draft changed. */
    draft(text: string): void {
      const session = screen.session;
      const ask = askOf();
      if (!session || !ask || ask.form !== "typed" || ask.stage !== "asking") return;
      // A question asked again keeps its words on screen only: the device's draft is the step's own question's.
      if (session.look)
        return setAsk(screen.lookTurns.here(), (now) => (now.form === "typed" ? { ...now, draft: text } : now), "look");
      const { idea, space } = session;
      later(() => writeDraft(deps.device, idea, ask.question.id, text, space));
      setAsk(screen.turns.here(), (now) => (now.form === "typed" ? { ...now, draft: text } : now));
    },

    /** The tag of the question being asked, worked out again (a minute passed, a note opened or closed). */
    async retag(): Promise<void> {
      const c = screen.current();
      const ask = stepAsk();
      if (!c || !ask || ask.stage !== "asking") return;
      const t = screen.turns.here();
      try {
        const r = await screen.read();
        if (!r || !t.live()) return;
        const tag = tagOf(r.state, c.s.idea, ask.question, inLessonStep());
        // Answered while the tag was worked out: the tag it was answered with stays.
        setAsk(t, (now) =>
          now.stage !== "asking" || JSON.stringify(tag) === JSON.stringify(now.tag) ? now : { ...now, tag },
        );
      } catch {
        // A tag that cannot be worked out stays as it was; answering works it out again.
      }
    },
  };
}

export type Asking = ReturnType<typeof createAsking>;
