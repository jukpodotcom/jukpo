/**
 * Sittings: Start (Learn, Review or Practise, and Both), and the visit that follows, as one session the sitting page
 * draws (`state()`) and drives with intents. The page decides nothing: which Space, what Start offers, what comes next,
 * what stuck and what "that's a full visit" offers are all here (and in `learning/sitting.ts`, which this runs).
 *
 * Hides: that a sitting has no plan, only a next step (the planner's `Visit`), asked again after every answer from the
 * record as it stands and from what the sitting has done (which the `Visit` keeps); that its questions and lessons are
 * the idea session of `study.ts`, driven item by item, so a question or a lesson card here is the one the idea page
 * draws and writes the same evidence (with this sitting's id); that a sitting has no length: it runs until the learner
 * stops, and when a full visit is done it says so and waits for Keep going or Finish; that what the sitting has done so
 * far is kept as its plan (`plan`: each of its steps, the one under way last, never a count of what is to come); that
 * the big picture is shown once per device and Space when the record has it at that Space's first Start (if not, it is
 * asked for in the background, for the next Start: a sitting never waits on a model); that the model's reading of typed
 * answers is asked for at the close, in the background, and the close says "still being read" until it is done; and
 * that leaving the page ends the sitting without a word.
 *
 * What a caller may rely on:
 * - `state()` is null when no sitting is under way; otherwise one
 *   `SittingState`, a new object after every change, and `subscribe` is told;
 * - no intent throws: a failure is `state().error`, and what was answered is
 *   in the record;
 * - Stop ends the sitting with its close at any point, and nothing the learner
 *   did is lost; a close that cannot be read is `error` on the closing step, and
 *   Try again or Stop reads it again; the next Start plans again from the record,
 *   and goes on with the half-read lesson;
 * - an intent made after the sitting ended does nothing.
 */
import { newId, type IdeaId, type KeyPointId, type SittingId, type SpaceId } from "../ids";
import { learnerMessage } from "../learner-message";
import { learningOf, type SpaceLearning } from "../learning";
import {
  awayFor,
  canSit,
  chooseSpace,
  closeOf,
  createVisit,
  lessonNext,
  type Close,
  type Context,
  type Intent,
  type Item,
  type KeepGoing,
  type More,
  type Request,
  type Visit,
} from "../learning/sitting";
import type { Rules } from "../learning/rules";
import type { DeviceFiles, RandomPort } from "../port";
import type { LearningRecord, Reading } from "../record/record";
import { ideaIn, type SpaceState } from "../record/replay";
import { isObject } from "../record/schema";
import type { Study } from "./study";
import type { Notice } from "./session";
import { DEVICE_FILES } from "../device/device-files";
import type { Grader } from "./grader";

export type { Close, Intent } from "../learning/sitting";

/** Where the sitting is, for the page. The question or lesson card itself is the idea session's (`Study.state()`). */
type SittingStep =
  /** Choosing, and getting the Space ready. */
  | { readonly kind: "planning" }
  | { readonly kind: "overview"; readonly markdown: string }
  /** A key point just missed: the cards that teach it, before it is asked again. */
  | { readonly kind: "reteach"; readonly idea: string; readonly point: string; readonly cards: readonly string[] }
  /** A review question on an idea: see `Study.state()`. */
  | { readonly kind: "question"; readonly idea: string }
  /** A question asked again, in a new form, after a miss: practice. */
  | { readonly kind: "reask"; readonly idea: string }
  /** Practice on a begun idea (a practice visit, or Keep going's Practise): it counts as any answer does. */
  | { readonly kind: "practice"; readonly idea: string }
  /** A half-read lesson or a new idea's: see `Study.state()`. `recap` is a line of where it was left. */
  | { readonly kind: "lesson"; readonly idea: string; readonly continued: boolean; readonly recap: string | null }
  /** A full visit is done: Keep going (what `more` offers) or Finish (Stop). */
  | { readonly kind: "everything"; readonly more: More; readonly note: string | null }
  /**
   * Stop was pressed: the close is being read. If it cannot be, `error` says so, and Try again (or Stop) reads it
   * again.
   */
  | { readonly kind: "closing" }
  | { readonly kind: "close"; readonly close: Close };

/** One of the sitting's steps, for its rail: the idea session's own plan is the one `here`'s steps. */
export interface SittingPart {
  readonly kind: "overview" | "reteach" | "revisit" | "reask" | "practice" | "new" | "continue" | "everything";
  /** The idea it is on; "" for the big picture and "a full visit". */
  readonly idea: string;
  readonly state: "done" | "here";
}

export interface SittingState {
  readonly space: SpaceId;
  readonly title: string;
  readonly intent: Intent;
  readonly step: SittingStep;
  /**
   * What the sitting has done, in order, the step under way last; more always follows, as a sitting has no length.
   * Empty at the close.
   */
  readonly plan: readonly SittingPart[];
  /** Something went wrong, for the error state; null if not. */
  readonly error: string | null;
  /**
   * The step is an idea's (a question, or a lesson), which the idea session draws: its plan is the one under the
   * sitting's step.
   */
  readonly ideaUnderWay: boolean;
  /** A sentence to say on the step shown, until the learner moves on: a report's acknowledgement. */
  readonly notice: Notice | null;
}

/** The sitting's steps the idea session draws. */
const IDEA_STEPS: ReadonlySet<SittingStep["kind"]> = new Set(["question", "reask", "practice", "lesson"]);

export interface BeginOptions {
  /** The Space to sit in; by default the one `chooseSpace` gives for the intent. */
  readonly space?: SpaceId;
  /** What the learner came for; Both if not said. */
  readonly intent?: Intent;
}

/** What Start offers in a Space. */
export interface Chosen {
  readonly space: SpaceId;
  readonly title: string;
  /**
   * What Learn would give: the half-finished idea's lesson (`continued`), else the next new idea's; null when there is
   * none.
   */
  readonly learn: { readonly idea: IdeaId; readonly title: string; readonly continued: boolean } | null;
  /** Something is ready to review. */
  readonly review: boolean;
  /** Nothing is ready, and a begun idea has questions to practise: Start offers Practise in Review's place. */
  readonly practice: boolean;
  /** Both has something to do (a lesson or something ready); when not, Practise is the way in. */
  readonly both: boolean;
}

export interface Sittings {
  state(): SittingState | null;
  subscribe(listener: () => void): () => void;
  /** What Start offers in `space`; null if there is nothing to do. */
  chosen(space: SpaceId): Promise<Chosen | null>;
  /**
   * Starts a sitting; false (and nothing started) if no Space has anything to do for the intent. Resolves once its
   * first step is shown, which may wait on a model (a first lesson being written); `accepted` is told the Space as soon
   * as the sitting is under way, before that, so its page can open at once and show the wait itself. A Start that a
   * later Start or a leave overtook while it was planning does nothing (`accepted` is not told), and says true: what
   * the learner asked for last is what they get.
   */
  begin(options: BeginOptions, accepted?: (space: SpaceId) => void): Promise<boolean>;
  /** The learner is done with this step: on to the next. */
  next(): Promise<void>;
  /** At "that's a full visit": more review, another new idea, or practice on today's ideas. */
  keepGoing(choice: KeepGoing): Promise<void>;
  /** Ends the sitting here, with its close. */
  stop(): Promise<void>;
  /** The page was left: the sitting ends, with nothing more said. */
  leave(): Promise<void>;
  /**
   * "This wasn't taught" or "Report an error" on the question the sitting is at (`about`: the question and its answer):
   * once the report is written the question is over, and the visit goes on to its next step, with the report's notice.
   */
  report(
    what: "notTaught" | "error",
    note: string,
    about: Parameters<Study["objections"]["report"]>[3] & object,
  ): Promise<void>;
  /** After an error: plans again. */
  retry(): Promise<void>;
}

interface SittingsDeps {
  record(): LearningRecord | null;
  /**
   * The record as the window last read it: what Start's offer is worked out from, so drawing it reads no Space again.
   */
  reading(): Promise<Reading | null>;
  rules(): Rules;
  now(): number;
  /** Minutes east of UTC at `at`: where the learner's day starts. */
  utcOffset(at: number): number;
  random: RandomPort;
  device: DeviceFiles;
  /**
   * The idea session a visit drives, item by item: it opens a question or a lesson (`sitting`), presses Next and
   * reports on the question on screen for the learner, watches the step drawn (`state`, `subscribe`), and leaves
   * it.
   */
  study: Pick<Study, "state" | "subscribe" | "sitting" | "next" | "objections" | "leave">;
  /** The Space's big picture is written if it has none (and the model is there). */
  ensureOverview(space: SpaceId): Promise<void>;
  /** The model's reading of typed answers: what waits is flushed when a sitting closes. */
  grading: Pick<Grader, "flush" | "subscribe">;
}

const FILE = DEVICE_FILES.sittings;
const DAY = 86_400_000;

/** The first sentence of a card, short enough to be one line. */
function firstSentence(text: string): string {
  const flat = text
    .replace(/[#>*`_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const end = flat.search(/[.!?](\s|$)/);
  const sentence = end >= 0 ? flat.slice(0, end + 1) : flat;
  return sentence.length > 140 ? `${sentence.slice(0, 137).trimEnd()}…` : sentence;
}

interface Running {
  gen: number;
  id: SittingId;
  space: SpaceId;
  title: string;
  request: Request;
  before: SpaceLearning;
  away: number | null;
  dayStart: number;
  overviewToShow: boolean;
  visit: Visit;
  item: Item | null;
  /** The lesson item has begun (its first step has shown), so a return to the head means it is over. */
  lessonShown: boolean;
  /**
   * The lesson item's idea session could not start its lesson: Try again starts it again rather than planning the step
   * anew.
   */
  lessonFailed: boolean;
  /**
   * Where the close is: not asked for (null), being read, failed to read (Try again or Stop reads it again), or shown.
   */
  closing: "reading" | "failed" | "shown" | null;
  /** A press that moves the visit on (Next, Keep going) is under way: a second press is not a second one. */
  busy: boolean;
}

export function createSittings(deps: SittingsDeps): Sittings {
  let run: Running | null = null;
  let session: SittingState | null = null;
  let gen = 0;
  const listeners = new Set<() => void>();
  let seen: Set<string> | null = null;

  const publish = (change: Partial<SittingState>): void => {
    if (!session) return;
    const next = { ...session, ...change };
    session = { ...next, ideaUnderWay: IDEA_STEPS.has(next.step.kind) };
    for (const l of listeners) l();
  };
  /** A new step of the sitting is under way: it joins the plan, and the one before it is done. */
  const begun = (part: Omit<SittingPart, "state"> | null): SittingState["plan"] => {
    const before = (session?.plan ?? []).map((p) => (p.state === "here" ? { ...p, state: "done" as const } : p));
    return part ? [...before, { ...part, state: "here" }] : [];
  };
  const live = (g: number): boolean => run !== null && run.gen === g;
  /** Live, and not closing: nothing may replace the close, or a step after Stop. */
  const going = (g: number): boolean => run !== null && run.gen === g && run.closing === null;
  /**
   * A Stop (or the page being left) came while a step was being opened: what it opened is ended again. Only the
   * sitting's own idea session: by now the learner may have opened another idea, which is not the sitting's to close.
   */
  const endedMeanwhile = async (r: Running): Promise<void> => {
    if ((run === null || (run.gen === r.gen && run.closing !== null)) && deps.study.state()?.sitting === r.id)
      await deps.study.leave();
  };
  const spaceOf = (id: SpaceId) => deps.record()?.space(id) ?? null;

  // ---- what this device has shown --------------------------------------------------------------------

  const overviews = async (): Promise<Set<string>> => {
    if (seen) return seen;
    try {
      // An unreadable file is nothing seen yet: the overview is shown once more.
      const raw: unknown = JSON.parse((await deps.device.readText(FILE).catch(() => null)) ?? "{}");
      const overview = isObject(raw) && Array.isArray(raw.overview) ? raw.overview : [];
      seen = new Set(overview.filter((x): x is string => typeof x === "string"));
    } catch {
      seen = new Set();
    }
    return seen;
  };
  const markOverview = async (space: SpaceId): Promise<void> => {
    const set = await overviews();
    set.add(space);
    // Which overviews were seen is a courtesy kept on this device: if it cannot be written, one is shown again.
    await deps.device.writeText(FILE, JSON.stringify({ overview: [...set] })).catch(() => undefined);
  };

  // ---- reading the Space -----------------------------------------------------------------------------

  const read = async (r: Running): Promise<{ state: SpaceState; learning: SpaceLearning } | null> => {
    const handle = spaceOf(r.space);
    if (!handle) return null;
    const state = await handle.state();
    return { state, learning: learningOf(state, deps.rules(), deps.now()) };
  };

  const dayStartOf = (now: number): number => {
    const offset = deps.utcOffset(now) * 60_000;
    return Math.floor((now + offset) / DAY) * DAY - offset;
  };

  /**
   * Opens the lesson item's idea session at its lesson. A lesson that could not be started (its idea could not be read)
   * is the sitting's error, as a question that could not be loaded is: Try again opens it again.
   */
  const openLesson = async (r: Running, idea: IdeaId): Promise<void> => {
    await deps.study.sitting.lesson(r.space, idea, r.id);
    if (!going(r.gen)) return endedMeanwhile(r);
    const s = deps.study.state();
    const failure = s?.sitting === r.id && s.step.kind === "head" ? s.error : null;
    r.lessonFailed = failure !== null;
    if (failure !== null) publish({ error: failure });
  };

  /** What the sitting's step shows for the next item, and starts it. */
  const advance = async (g: number): Promise<void> => {
    const r = run;
    if (!r || !going(g)) return;
    // A notice is said on one step: moving on ends it.
    if (session?.notice) publish({ notice: null });
    const got = await read(r);
    if (!going(g) || !got) return;
    const rules = deps.rules();
    const ctx: Context = {
      state: got.state,
      learning: got.learning,
      rules,
      now: deps.now(),
      dayStart: r.dayStart,
      request: r.request,
      overviewToShow: r.overviewToShow,
    };
    const item = r.visit.next(ctx);
    r.item = item;
    r.lessonShown = false;
    r.lessonFailed = false;
    const title = (idea: IdeaId): string => ideaIn(got.state, idea)?.title ?? "";
    const handle = spaceOf(r.space);
    if (!handle) throw new Error("The sitting's Space is gone.");
    switch (item.kind) {
      case "overview": {
        // An overview that cannot be read is left out of the sitting's step.
        const markdown = (await handle.teaching.overview().catch(() => null)) ?? "";
        if (!going(g)) return;
        publish({ step: { kind: "overview", markdown }, plan: begun({ kind: "overview", idea: "" }) });
        return;
      }
      case "reteach": {
        const view = ideaIn(got.state, item.idea);
        // A lesson that cannot be read is not re-taught from: the sitting goes on with its questions.
        const lesson = await handle.teaching.lesson(item.idea).catch(() => null);
        if (!going(g)) return;
        const text = view?.keyPoints.find((k) => k.id === item.point)?.text ?? "";
        const cards = (lesson?.cards ?? []).filter((c) => c.keyPoints.includes(item.point)).map((c) => c.text);
        publish({
          step: { kind: "reteach", idea: title(item.idea), point: text, cards: cards.length > 0 ? cards : [text] },
          error: null,
          plan: begun({ kind: "reteach", idea: title(item.idea) }),
        });
        return;
      }
      case "question":
      case "reask":
      case "practice": {
        const points: readonly KeyPointId[] = item.kind === "question" ? item.points : [item.point];
        // A sitting's own reason the answer is practice: asked again in a new form. Practice counts as any answer does.
        const practice = item.kind === "reask" ? ("reAsk" as const) : undefined;
        // The idea session is the sitting's to open: not for a sitting that has ended or closed.
        if (!going(g)) return;
        const sat = await deps.study.sitting.question(r.space, item.idea, {
          sitting: r.id,
          points,
          ...(practice ? { practice } : {}),
        });
        if (!going(g)) return void (await endedMeanwhile(r));
        // A question that could not be loaded is the sitting's error: Try again plans this step again.
        if (sat.to === "failed") return void publish({ error: sat.error });
        if (sat.to === "unavailable") {
          // No question to give: it is passed over, and not asked for again.
          r.visit.done(item, null);
          return advance(g);
        }
        const kind = item.kind;
        publish({
          step: { kind, idea: title(item.idea) },
          error: null,
          plan: begun({ kind: kind === "question" ? "revisit" : kind, idea: title(item.idea) }),
        });
        return;
      }
      case "continue":
      case "new": {
        const recap = item.kind === "continue" ? await recapOf(r, got.state, item.idea) : null;
        if (!going(g)) return;
        publish({
          step: { kind: "lesson", idea: title(item.idea), continued: item.kind === "continue", recap },
          error: null,
          plan: begun({ kind: item.kind, idea: title(item.idea) }),
        });
        // Publishing tells the page's listeners, which may leave or stop: the idea session is opened only for a sitting
        // still going.
        if (!going(g)) return;
        await openLesson(r, item.idea);
        return;
      }
      case "everything": {
        publish({
          step: {
            kind: "everything",
            more: item.more,
            note:
              item.more.newIdea && item.more.manyNewToday
                ? "You have met a few new ideas today. Each one comes back for revisits, so more can wait for " +
                  "another day."
                : null,
          },
          error: null,
          plan: begun({ kind: "everything", idea: "" }),
        });
        return;
      }
    }
  };

  /**
   * A line of where a half-read lesson was left: the first sentence of the card before the one it goes on at (which is
   * shown below it). Null at the first card.
   */
  const recapOf = async (r: Running, state: SpaceState, idea: IdeaId): Promise<string | null> => {
    const view = ideaIn(state, idea);
    // A lesson that cannot be read gives no recap.
    const lesson = await spaceOf(r.space)
      ?.teaching.lesson(idea)
      .catch(() => null);
    const progress = view?.progress;
    if (!progress || !lesson) return null;
    const at = lesson.cards.findIndex((c) => c.card === progress.card);
    const before = at > 0 ? lesson.cards[at - 1] : undefined;
    return before ? firstSentence(before.text) : null;
  };

  // ---- the close -------------------------------------------------------------------------------------

  const closeNow = async (r: Running): Promise<Close> => {
    const got = await read(r);
    if (!got) return { stuck: null, pending: null, moved: [], next: null, practice: [], answered: 0 };
    return closeOf({
      id: r.id,
      state: got.state,
      before: r.before,
      after: got.learning,
      now: deps.now(),
      away: r.away,
    });
  };

  /**
   * Stop: what was on screen ends and the close is read and shown. A close that could not be read is the sitting's
   * error, and this, called again (Try again, or Stop), reads it again; a close being read or shown is not read twice.
   */
  const finish = async (g: number): Promise<void> => {
    const r = run;
    if (!r || !live(g) || r.closing === "reading" || r.closing === "shown") return;
    const first = r.closing === null;
    r.closing = "reading";
    try {
      if (first) {
        r.item = null;
        publish({ step: { kind: "closing" }, error: null, plan: begun(null) });
        // What was on screen ends (and, being a sitting's, is not read until now); the model's reading starts, asked
        // for, and the learner does not wait for it.
        await deps.study.leave();
        if (!live(g)) return;
      } else publish({ error: null });
      const close = await closeNow(r);
      if (!live(g)) return;
      r.closing = "shown";
      publish({ step: { kind: "close", close }, error: null });
    } catch (e) {
      if (!live(g)) return;
      r.closing = "failed";
      publish({ error: learnerMessage(e) });
      return;
    }
    void deps.grading
      .flush(r.space)
      .then(async () => {
        if (!live(g)) return;
        const later = await closeNow(r);
        if (live(g)) publish({ step: { kind: "close", close: later } });
      })
      .catch(() => undefined);
  };

  // ---- the lesson item watches the idea session -----------------------------------------------------

  deps.study.subscribe(() => {
    const r = run;
    const item = r?.item;
    const s = deps.study.state();
    if (
      !r ||
      r.closing !== null ||
      !s ||
      !item ||
      (item.kind !== "continue" && item.kind !== "new") ||
      s.idea !== item.idea
    )
      return;
    const step = s.step;
    if (step.kind === "head") {
      // The lesson is over (its wrap-up done, or reported): the visit goes on, and the idea is not offered again in it.
      if (r.lessonShown) {
        r.visit.done(item);
        r.lessonShown = false;
        void advance(r.gen).catch((e) => fail(r.gen, e));
      }
      return;
    }
    r.lessonShown = true;
  });

  const fail = (g: number, e: unknown): void => {
    if (going(g)) publish({ error: learnerMessage(e) });
  };

  // ---- the intents -----------------------------------------------------------------------------------

  /** Every live Space, the most recently worked in first, with how its ideas stand, from `reading`. */
  const candidates = async (reading: Reading | null) => {
    if (!reading) return [];
    const entries = reading.spaces
      .filter((s) => s.status === "live")
      .sort(
        (a, b) => (b.lastActivity ?? b.created ?? 0) - (a.lastActivity ?? a.created ?? 0) || (a.id < b.id ? -1 : 1),
      );
    const now = deps.now();
    return Promise.all(
      entries.map(async (e) => {
        const state = await reading.state(e.id);
        return { id: e.id, title: e.title, state, learning: learningOf(state, deps.rules(), now) };
      }),
    );
  };

  /** Ends the sitting under way, if any, without a word. */
  const end = async (): Promise<void> => {
    const r = run;
    if (!r) return;
    run = null;
    session = null;
    for (const l of listeners) l();
    await deps.study.leave();
    // Grading is asked for, not waited on: what it could not read waits for the next flush.
    void deps.grading.flush(r.space).catch(() => undefined);
  };

  const sittings: Sittings = {
    state: () => session,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },

    async chosen(space) {
      try {
        const all = await candidates(await deps.reading());
        const found = all.find((c) => c.id === space);
        const both = !!found && canSit(found.learning, "both", found.state);
        if (!found || !(both || canSit(found.learning, "practice", found.state))) return null;
        const lesson = lessonNext(found.state, found.learning);
        const learn = lesson
          ? {
              idea: lesson.idea,
              title: ideaIn(found.state, lesson.idea)?.title ?? "",
              continued: lesson.kind === "continue",
            }
          : null;
        const review = canSit(found.learning, "review", found.state);
        return {
          space: found.id,
          title: found.title,
          learn,
          review,
          practice: !review && canSit(found.learning, "practice", found.state),
          both,
        };
      } catch {
        return null;
      }
    },

    async begin(options, accepted) {
      // Reserved before anything is awaited: a Start or a leave that comes while this one is ending the last sitting or
      // planning takes a later number, and this one then does nothing.
      const g = ++gen;
      let r: Running;
      try {
        await end();
        if (gen !== g) return true;
        // A sitting is planned from the record as it is now, not as the window last drew it.
        const all = await candidates((await deps.record()?.read()) ?? null);
        if (gen !== g) return true;
        const intent = options.intent ?? "both";
        const id = options.space ?? chooseSpace(all, intent);
        const found = all.find((c) => c.id === id);
        if (!found || !canSit(found.learning, intent, found.state)) return false;
        const rules = deps.rules();
        const now = deps.now();
        r = {
          gen: g,
          id: newId("t", deps.random),
          space: found.id,
          title: found.title,
          request: { intent },
          before: found.learning,
          away: awayFor(found.state, rules, now),
          dayStart: dayStartOf(now),
          overviewToShow: false,
          visit: createVisit(),
          item: null,
          lessonShown: false,
          lessonFailed: false,
          closing: null,
          busy: false,
        };
        run = r;
        session = {
          space: found.id,
          title: found.title,
          intent,
          step: { kind: "planning" },
          error: null,
          plan: [],
          ideaUnderWay: false,
          notice: null,
        };
        for (const l of listeners) l();
        accepted?.(found.id);
        if (!live(g)) return true;
        // A Space's first Start shows its big picture if the record has it. If not, it is asked for again (the
        // learner's work, as when the Space was made) and shown at the next Start: a sitting never waits on a model.
        if (!(await overviews()).has(found.id)) {
          if (found.state.overview) r.overviewToShow = true;
          // Writing the overview is asked for ahead of the next sitting; if it fails, the sitting starts without.
          else void deps.ensureOverview(found.id).catch(() => undefined);
        }
        if (!live(g) || r.closing !== null) return true;
        await advance(g);
      } catch (e) {
        if (run) fail(g, e);
        else return false;
      }
      return true;
    },

    async next() {
      const r = run;
      const item = r?.item;
      if (!r || !item || r.closing !== null || r.busy) return;
      const g = r.gen;
      // Claimed before the first await, and held until the move is made (`await` on every return): a double press moves
      // the visit on once.
      r.busy = true;
      try {
        switch (item.kind) {
          case "overview":
            r.visit.done(item);
            await markOverview(r.space);
            return await advance(g);
          case "reteach":
            r.visit.done(item);
            return await advance(g);
          case "question":
          case "reask":
          case "practice": {
            const step = deps.study.state()?.step;
            const ask = step && "ask" in step ? step.ask : null;
            if (!ask || ask.stage !== "answered") return;
            r.visit.done(item, ask.question.keyPoints);
            return await advance(g);
          }
          case "continue":
          case "new": {
            return await deps.study.next();
          }
          case "everything":
            return;
        }
      } catch (e) {
        fail(g, e);
      } finally {
        r.busy = false;
      }
    },

    async report(what, note, about) {
      const r = run;
      const item = r?.item;
      if (
        !r ||
        !item ||
        r.closing !== null ||
        r.busy ||
        (item.kind !== "question" && item.kind !== "reask" && item.kind !== "practice")
      )
        return;
      const g = r.gen;
      // Claimed as Next is: a press of Next while the report is written does not move the visit on a second time.
      r.busy = true;
      try {
        const notice = await deps.study.objections.report(what, "question", note, about);
        if (!notice) return;
        // The question is gone from the screen (and, reported as wrong, from the bank): its step is over, as after
        // Next.
        r.visit.done(item, []);
        await advance(g);
        // Said on the step that came up in its place, as the idea page says it at its head.
        if (going(g)) publish({ notice });
      } catch (e) {
        fail(g, e);
      } finally {
        r.busy = false;
      }
    },

    async keepGoing(choice) {
      const r = run;
      if (!r || r.closing !== null || r.busy || r.item?.kind !== "everything") return;
      r.busy = true;
      r.visit.keepGoing(choice);
      try {
        await advance(r.gen);
      } catch (e) {
        fail(r.gen, e);
      } finally {
        r.busy = false;
      }
    },

    async stop() {
      const r = run;
      if (r) await finish(r.gen);
    },

    async leave() {
      gen++;
      await end();
    },

    async retry() {
      const r = run;
      if (!r) return;
      // A close that could not be read is read again; the visit is not moved on after Stop.
      if (r.closing !== null) return finish(r.gen);
      publish({ error: null });
      const item = r.item;
      try {
        // A lesson that could not be started is opened again: it is still the step on screen, not a new one.
        if (r.lessonFailed && (item?.kind === "continue" || item?.kind === "new")) await openLesson(r, item.idea);
        else await advance(r.gen);
      } catch (e) {
        fail(r.gen, e);
      }
    },
  };

  return sittings;
}
