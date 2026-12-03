/**
 * What every kind of lesson work shares when it calls the teaching module: a call is made in the work's turn and can be
 * ended, and the idea is described to the model in one place.
 *
 * `turn` either throws `Stopped` without calling, or makes the call once. Every builder is pure.
 */
import type { IdeaId, SpaceId } from "../ids";
import type { Work as Calls } from "../models/models";
import type { IdeaView, SpaceState } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { BankPoint, LessonText, LessonWritten, RefillInput } from "../teaching";

/** Work that asks for model calls, and whether it was stopped. */
export interface Work extends Calls {
  readonly stopped: () => boolean;
  /** Told of each call as it is made, so the work's owner can end it. */
  readonly onCall?: (stop: () => void) => void;
}

/** The work was stopped: no call is made, and nothing is written. */
export class Stopped extends Error {}

/** Makes `call` in the work's turn, unless it was stopped (`Stopped`), and tells the work's owner how to end it. */
export async function turn<T>(work: Work, call: () => { result: Promise<T>; stop(): void }): Promise<T> {
  if (work.stopped()) throw new Stopped();
  const made = call();
  work.onCall?.(() => made.stop());
  return made.result;
}

/** A lesson as the filters read it: the opener, then each card. */
export const lessonText = (lesson: {
  readonly opener: { readonly text: string };
  readonly cards: readonly { readonly text: string }[];
}): LessonText => ({ opener: lesson.opener.text, cards: lesson.cards.map((c) => c.text) });

/** The idea's lesson in the record, and its text; null if it has none. */
export async function textOf(handle: SpaceHandle, idea: IdeaId) {
  const lesson = await handle.teaching.lesson(idea);
  return lesson ? { lesson, text: lessonText(lesson) } : null;
}

/** What every bank call is told of the idea (`factsOf`). */
export type Facts = Pick<RefillInput, "space" | "idea" | "lesson" | "about">;

/** What every bank call is told of the idea, and whose work it is (for the model work feed). */
export const factsOf = (state: SpaceState, idea: IdeaView, lesson: LessonText, space: SpaceId): Facts => ({
  space: { title: state.title, contexts: state.contexts },
  idea: { title: idea.title, kind: idea.kind, afterThis: idea.afterThis },
  lesson,
  about: { space, idea: idea.id },
});

/**
 * The key points with their must-haves and wrong answers: from `written` if given (not in the record yet), else the
 * record.
 */
export const pointsOf = (idea: IdeaView, written?: LessonWritten["criteria"]): BankPoint[] =>
  idea.keyPoints.map((k) => {
    if (!written)
      return {
        id: k.id,
        text: k.text,
        mustHaves: k.mustHaves.map((m) => m.text),
        wrongs: k.wrongs.map((w) => ({ text: w.text, why: w.why })),
        // The record names a target's must-haves and wrong answer by id; a bank request names them by place.
        targets: k.targets.map((t) => {
          const guards = k.wrongs.findIndex((w) => w.id === t.guards);
          return {
            kind: t.kind,
            claim: t.claim,
            shows: t.shows.flatMap((m) => {
              const n = k.mustHaves.findIndex((x) => x.id === m);
              return n >= 0 ? [n] : [];
            }),
            ...(guards >= 0 ? { guards } : {}),
          };
        }),
      };
    const c = written.find((x) => x.keyPoint === k.id);
    return {
      id: k.id,
      text: k.text,
      mustHaves: c?.mustHaves ?? [],
      wrongs: c?.wrongs ?? [],
      targets: c?.targets ?? [],
    };
  });

/** Every case an idea's questions have been set in, retired or not. */
export const casesOf = (idea: IdeaView): string[] => [
  ...new Set(idea.keyPoints.flatMap((k) => [...k.casesSeen, ...k.bank.flatMap((q) => (q.case ? [q.case] : []))])),
];
