/**
 * The idea's head: what it offers when the learner is not in a walk, and what
 * to say of where the idea stands beside it.
 *
 * Hides: how the head's one action is chosen (Start, Continue or Practice: the
 * lesson comes first until some of it has been read, and again while the idea
 * has no bank of its own to practise from, whatever else was read), which
 * extras it offers beside it (Practice next to a lesson left halfway, Read
 * lesson, "I already know this") and which ideas it builds on that are not
 * yet Learned. A lesson's quick checks are not a bank: Practice waits for a
 * question that is not a card's own, as the record has it.
 *
 * What a caller may rely on:
 * - `headOf` is a pure reading of the idea as the record has it (and of the
 *   reading's `midway`): it asks nothing and writes nothing;
 * - `toHeadNow` puts the head on screen for the session of generation `g`
 *   (nothing if another idea is open by then), with a notice if one is given;
 * - `practise` is the one answer the head, the lesson's end and the lesson
 *   read again all draw about offering Practice.
 */
import type { IdeaId } from "../ids";
import { pointsShort } from "../learning/bank";
import type { Rules } from "../learning/rules";
import type { SpaceLearning } from "../learning";
import type { SpaceState } from "../record/replay";
import { ideaIn } from "../record/replay";
import { knowRun } from "./practice";
import type { Lessons } from "./lessons";
import type { Reading } from "./reading";
import type { Read, Screen } from "./screen";
import type { Head, IdeaSession } from "./session";

export interface HeadDeps {
  rules(): Rules;
  now(): number;
  lessons: Pick<Lessons, "lessonState">;
}

export function createHead(screen: Screen, deps: HeadDeps, reading: Pick<Reading, "midway">) {
  /** The writing of the open idea's lesson, as the lessons say. */
  const lessonStateOf = () => (screen.session ? deps.lessons.lessonState(screen.session.idea) : null);

  /** The idea's first lesson is kept and its first bank is still being written. */
  const firstBankComing = (idea: IdeaId): boolean => deps.lessons.lessonState(idea)?.step === "questions";

  /** The next idea to work on, for "Next: …". */
  const nextTitle = (state: SpaceState, learning: SpaceLearning, idea: IdeaId): IdeaSession["next"] => {
    const next = learning.nextNew && learning.nextNew !== idea ? ideaIn(state, learning.nextNew) : undefined;
    return next ? { idea: next.id, title: next.title } : null;
  };

  /** The head's one action (Start, Continue or Practice) and what is offered besides. */
  const headOf = (r: Read): Head => {
    const standing = r.learning.ideas.get(r.view.id);
    const hasBank = r.view.keyPoints.some((k) => k.bank.some((q) => q.card === undefined));
    const { lesson } = r.view;
    const readSome = lesson ? r.view.cardReads.some((c) => c.lesson === lesson.id) : false;
    const lessonFirst = !readSome || !!standing?.lesson || !hasBank;
    const level = standing?.level ?? "new";
    const titles = new Map(r.state.areas.flatMap((a) => a.ideas).map((i) => [i.id, i.title] as const));
    const buildsOn = r.view.buildsOn
      .filter((b) => ["new", "learning"].includes(r.learning.ideas.get(b)?.level ?? "new"))
      .flatMap((b) => titles.get(b) ?? []);
    const lessonKept = r.view.lesson !== null;
    if (reading.midway(r.view.id))
      return {
        action: "continue",
        alsoPractice: false,
        practise: false,
        readLesson: false,
        knowIt: false,
        lessonKept,
        buildsOn,
      };
    const action = lessonFirst ? (readSome ? "continue" : "start") : "practice";
    const alsoPractice = lessonFirst && hasBank && readSome;
    return {
      action,
      alsoPractice,
      practise: action === "practice" || alsoPractice,
      readLesson: readSome,
      knowIt:
        hasBank &&
        (level === "new" || level === "learning") &&
        (pointsShort(r.view, deps.now(), deps.rules()) || knowRun(r.view, deps.rules(), deps.now()).to === "run"),
      lessonKept,
      buildsOn,
    };
  };

  /** The head on screen, as the record has it now. */
  const toHeadNow = async (g: number, extra: Partial<IdeaSession> = {}): Promise<void> => {
    const r = await screen.read();
    if (!screen.live(g)) return;
    screen.publish(g, {
      step: { kind: "head" },
      lesson: lessonStateOf(),
      head: r ? headOf(r) : null,
      next: r ? nextTitle(r.state, r.learning, r.view.id) : null,
      take: r?.view.take ?? null,
      notice: null,
      error: null,
      ...extra,
    });
  };

  return { lessonStateOf, firstBankComing, nextTitle, headOf, toHeadNow };
}

export type HeadOf = ReturnType<typeof createHead>;
