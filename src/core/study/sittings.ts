/**
 * Sittings: Start (Learn, Review, Practise or Both) and the visit that follows, as one session the sitting page draws
 * (`state()`) and drives with intents. The page decides nothing; the planning is learning/sitting.ts, which this runs.
 *
 * A sitting has no plan and no length, only a next step asked again after every answer; it runs until the learner
 * stops. Its questions and lessons are the idea session of study.ts, so they write the same evidence with this
 * sitting's id. A sitting never waits on a model: the big picture is shown once per device and Space, and typed answers
 * are graded in the background after the close. No intent throws: a failure is `state().error`, and what was answered
 * is in the record. Stop ends the sitting at any point with its close; an intent made after the sitting ended does
 * nothing.
 */
import { newId, type SpaceId } from "../ids";
import { awayFor, chooseSpace, canSit, createVisit, type Intent, type KeepGoing } from "../learning/sitting";
import type { Rules } from "../learning/rules";
import type { DeviceFiles, RandomPort } from "../port";
import type { LearningRecord, Reading } from "../record/record";
import type { Study } from "./study";
import type { Grader } from "./grader";
import { createOverviewsSeen } from "./overviews-seen";
import { candidatesIn, offerIn, type Chosen } from "./sitting-offer";
import { createSittingScreen, type Running, type SittingState } from "./sitting-screen";
import { createSittingSteps } from "./sitting-steps";
import { createFinish } from "./sitting-close";

export type { Close, Intent } from "../learning/sitting";
export type { SittingPart, SittingState } from "./sitting-screen";
export type { Chosen } from "./sitting-offer";

export interface BeginOptions {
  /** The Space to sit in; by default the one `chooseSpace` gives for the intent. */
  readonly space?: SpaceId;
  /** What the learner came for; Both if not said. */
  readonly intent?: Intent;
}

export interface Sittings {
  state(): SittingState | null;
  subscribe(listener: () => void): () => void;
  /** What Start offers in `space`; null if there is nothing to do. */
  chosen(space: SpaceId): Promise<Chosen | null>;
  /**
   * Starts a sitting; false (and nothing started) if no Space has anything to do for the intent. Resolves once its
   * first step is shown, which may wait on a model; `accepted` is told the Space as soon as the sitting is under way so
   * its page can open at once. A Start overtaken by a later Start or a leave does nothing and says true.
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
  /** "This wasn't taught" or "Report an error" on the question the sitting is at: once written the visit goes on. */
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
  /** The idea session a visit drives, item by item. */
  study: Pick<Study, "state" | "subscribe" | "sitting" | "next" | "objections" | "leave">;
  /** The Space's big picture is written if it has none (and the model is there). */
  ensureOverview(space: SpaceId): Promise<void>;
  /** The model's reading of typed answers: what waits is flushed when a sitting closes. */
  grading: Pick<Grader, "flush" | "subscribe">;
}

const DAY = 86_400_000;

export function createSittings(deps: SittingsDeps): Sittings {
  const screen = createSittingScreen(deps);
  const { live, publish, fail } = screen;
  const overviews = createOverviewsSeen(deps.device);
  const steps = createSittingSteps(screen, deps);
  const finish = createFinish(screen, deps);
  const dayStartOf = (now: number): number => {
    const offset = deps.utcOffset(now) * 60_000;
    return Math.floor((now + offset) / DAY) * DAY - offset;
  };

  /** Ends the sitting under way, if any, without a word. */
  const end = async (): Promise<void> => {
    const r = screen.clear();
    if (!r) return;
    await deps.study.leave();
    // Grading is asked for, not waited on: what it could not read waits for the next flush.
    void deps.grading.flush(r.space).catch(() => undefined);
  };

  const sittings: Sittings = {
    state: screen.state,
    subscribe: screen.subscribe,

    async chosen(space) {
      try {
        const reading = await deps.reading();
        return offerIn(await candidatesIn(reading, deps.rules, deps.now()), space);
      } catch {
        return null;
      }
    },

    async begin(options, accepted) {
      // Reserved before anything is awaited: a Start or a leave that comes meanwhile takes a later number.
      const g = screen.reserve();
      let r: Running;
      try {
        await end();
        if (!screen.latest(g)) return true;
        // A sitting is planned from the record as it is now, not as the window last drew it.
        const reading = (await deps.record()?.read()) ?? null;
        const all = await candidatesIn(reading, deps.rules, deps.now());
        if (!screen.latest(g)) return true;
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
        screen.show(r, intent);
        accepted?.(found.id);
        if (!live(g)) return true;
        // A Space's first Start shows its big picture if the record has it; if not, it is asked for and shown at the
        // next.
        if (!(await overviews.has(found.id))) {
          if (found.state.overview) r.overviewToShow = true;
          // Writing the overview is asked for ahead of the next sitting; if it fails, the sitting starts without.
          else void deps.ensureOverview(found.id).catch(() => undefined);
        }
        if (!live(g) || r.closing !== null) return true;
        await steps.advance(g);
      } catch (e) {
        if (screen.current()) fail(g, e);
        else return false;
      }
      return true;
    },

    async next() {
      const r = screen.current();
      const item = r?.item;
      if (!r || !item || r.closing !== null || r.busy) return;
      const g = r.gen;
      // Claimed before the first await, so a double press moves the visit on once.
      r.busy = true;
      try {
        switch (item.kind) {
          case "overview":
            r.visit.done(item);
            await overviews.mark(r.space);
            return await steps.advance(g);
          case "reteach":
            r.visit.done(item);
            return await steps.advance(g);
          case "question":
          case "reask":
          case "practice": {
            const step = deps.study.state()?.step;
            const ask = step && "ask" in step ? step.ask : null;
            if (!ask || ask.stage !== "answered") return;
            r.visit.done(item, ask.question.keyPoints);
            return await steps.advance(g);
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
      const r = screen.current();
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
      // Claimed as Next is: Next while the report is written does not move the visit on twice.
      r.busy = true;
      try {
        const notice = await deps.study.objections.report(what, "question", note, about);
        if (!notice) return;
        // The question is gone from the screen: its step is over, as after Next.
        r.visit.done(item, []);
        await steps.advance(g);
        // Said on the step that came up in its place, as the idea page says it at its head.
        if (screen.going(g)) publish({ notice });
      } catch (e) {
        fail(g, e);
      } finally {
        r.busy = false;
      }
    },

    async keepGoing(choice) {
      const r = screen.current();
      if (!r || r.closing !== null || r.busy || r.item?.kind !== "everything") return;
      r.busy = true;
      r.visit.keepGoing(choice);
      try {
        await steps.advance(r.gen);
      } catch (e) {
        fail(r.gen, e);
      } finally {
        r.busy = false;
      }
    },

    async stop() {
      const r = screen.current();
      if (r) await finish(r.gen);
    },

    async leave() {
      screen.reserve();
      await end();
    },

    async retry() {
      const r = screen.current();
      if (!r) return;
      // A close that could not be read is read again; the visit is not moved on after Stop.
      if (r.closing !== null) return finish(r.gen);
      publish({ error: null });
      const item = r.item;
      try {
        // A lesson that could not be started is opened again: it is still the step on screen, not a new one.
        if (r.lessonFailed && (item?.kind === "continue" || item?.kind === "new")) await steps.openLesson(r, item.idea);
        else await steps.advance(r.gen);
      } catch (e) {
        fail(r.gen, e);
      }
    },
  };

  return sittings;
}
