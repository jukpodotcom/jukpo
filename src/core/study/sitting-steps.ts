/**
 * How a sitting runs its steps: it asks the visit (learning/sitting.ts) for the next item, shows it, and opens the idea
 * session (study.ts) at its question or lesson, then watches that session to know when a lesson is over.
 *
 * Callers may rely on: a step opened for a sitting that has since stopped or been left is ended again, and a step that
 * cannot be read is left out or said as the page's error, never thrown past `advance`'s caller.
 */
import type { IdeaId, KeyPointId } from "../ids";
import type { Context } from "../learning/sitting";
import type { Rules } from "../learning/rules";
import { ideaIn, type SpaceState } from "../record/replay";
import type { Study } from "./study";
import type { Running, SittingScreen } from "./sitting-screen";

export interface SittingSteps {
  /** Shows the visit's next item as the sitting's step, and starts it, for the sitting of generation `g`. */
  advance(g: number): Promise<void>;
  /** Opens the lesson item's idea session at its lesson; one that could not be started is the sitting's error. */
  openLesson(run: Running, idea: IdeaId): Promise<void>;
}

export interface StepsDeps {
  rules(): Rules;
  now(): number;
  study: Pick<Study, "state" | "subscribe" | "sitting" | "leave">;
}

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

export function createSittingSteps(screen: SittingScreen, deps: StepsDeps): SittingSteps {
  const { going, publish, begun } = screen;
  /**
   * A Stop (or the page being left) came while a step was being opened: what it opened is ended again, if it is the
   * sitting's own idea session.
   */
  const endedMeanwhile = async (r: Running): Promise<void> => {
    const run = screen.current();
    if ((run === null || (run.gen === r.gen && run.closing !== null)) && deps.study.state()?.sitting === r.id)
      await deps.study.leave();
  };

  const openLesson = async (r: Running, idea: IdeaId): Promise<void> => {
    await deps.study.sitting.lesson(r.space, idea, r.id);
    if (!going(r.gen)) return endedMeanwhile(r);
    const s = deps.study.state();
    const failure = s?.sitting === r.id && s.step.kind === "head" ? s.error : null;
    r.lessonFailed = failure !== null;
    if (failure !== null) publish({ error: failure });
  };

  /** A line of where a half-read lesson was left: the first sentence of the card before the one it goes on at. */
  const recapOf = async (r: Running, state: SpaceState, idea: IdeaId): Promise<string | null> => {
    const view = ideaIn(state, idea);
    // A lesson that cannot be read gives no recap.
    const lesson = await screen
      .spaceOf(r)
      ?.teaching.lesson(idea)
      .catch(() => null);
    const progress = view?.progress;
    if (!progress || !lesson) return null;
    const at = lesson.cards.findIndex((c) => c.card === progress.card);
    const before = at > 0 ? lesson.cards[at - 1] : undefined;
    return before ? firstSentence(before.text) : null;
  };

  const advance = async (g: number): Promise<void> => {
    const r = screen.current();
    if (!r || !going(g)) return;
    // A notice is said on one step: moving on ends it.
    if (screen.state()?.notice) publish({ notice: null });
    const got = await screen.read(r);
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
    const handle = screen.spaceOf(r);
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
        // Publishing tells listeners, which may leave or stop: open the idea session only for a sitting still going.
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

  // The lesson item watches the idea session: its return to the head ends the lesson.
  deps.study.subscribe(() => {
    const r = screen.current();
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
      // The lesson is over: the visit goes on, and the idea is not offered again in it.
      if (r.lessonShown) {
        r.visit.done(item);
        r.lessonShown = false;
        void advance(r.gen).catch((e) => screen.fail(r.gen, e));
      }
      return;
    }
    r.lessonShown = true;
  });

  return { advance, openLesson };
}
