/**
 * The independent check of a lesson: another reading of a fact's or a procedure's lesson against its key points, once
 * per lesson, its verdict written in the record (a failure freezes the idea; what follows is the lesson cache's
 * policy).
 *
 * Hides: which lessons are checked (a fact's or a procedure's, never checked, and only the lesson the idea shows, not
 * one still arriving); that the check is always prepared ahead, whoever asked for the lesson (it waits for Prepare
 * ahead, and its calls never go first); that one check runs per idea at a time (the lesson's job and its upkeep both
 * ask: the second is told it did not fail); and that a check that could not be made is not written but asked for again
 * after a pause (`retry`, which the caller keeps across a restart).
 *
 * What a caller may rely on: `run` never throws, and says whether the check failed (false for one not made); `due`
 * reads the state alone; once its Space is forgotten (or its job stopped) a check writes nothing and does not wait out
 * a pause.
 */
import type { IdeaId, SpaceId } from "../ids";
import { ideaIn, type IdeaView } from "../record/replay";
import type { SpaceHandle } from "../record/space";
import type { Teaching } from "../teaching";
import type { Backoff } from "./backoff";
import { textOf, turn, type Work } from "./lesson-calls";

/** The lesson's job, when it is the one asking: the check ends with it and shows in its state. */
export interface CheckOwner {
  stopped(): boolean;
  /** The check's call is made: the job's Stop ends it. */
  onCall(stop: () => void): void;
  /** The check started (true) or is over (false). */
  checking(on: boolean): void;
}

export interface Checks {
  /** Checks the idea's lesson if one is `due`: false if it passed, was not made, or was ended. */
  run(space: SpaceId, handle: SpaceHandle, idea: IdeaId, owner: CheckOwner | null): Promise<boolean>;
  /** Whether the idea's lesson owes a check that may be asked for now. */
  due(idea: IdeaView): boolean;
  /** The Space is gone: its checks under way are ended. */
  forgetSpace(space: SpaceId): void;
}

interface ChecksDeps {
  teaching: Teaching;
  /** Whether Prepare ahead is on. */
  aheadOn(): Promise<boolean>;
  /** The check's calls, in the waiting line: never asked for, as near as its idea is. */
  workOf(space: SpaceId, idea: IdeaId, stopped: () => boolean, onCall: (stop: () => void) => void): Work;
  /** Checks that could not be made, by idea. */
  retry: Backoff<IdeaId>;
  /** The record changed: read it again. */
  changed(): Promise<void>;
}

export function createChecks(deps: ChecksDeps): Checks {
  /** Checks under way, by idea, each with its Space and its stop, so its Space going ends it, whoever asked. */
  const checking = new Map<IdeaId, { space: SpaceId; stopped: boolean; stop: () => void }>();

  const due = (idea: IdeaView): boolean =>
    !!idea.lesson &&
    !idea.lesson.checked &&
    (idea.kind === "fact" || idea.kind === "procedure") &&
    deps.retry.ready(idea.id);

  async function once(
    space: SpaceId,
    handle: SpaceHandle,
    ideaId: IdeaId,
    owner: CheckOwner | null,
    under: { stopped: boolean; stop: () => void },
  ): Promise<boolean> {
    const idea = ideaIn(await handle.state(), ideaId);
    const lesson = idea?.lesson;
    if (!idea || !lesson || !due(idea)) return false;
    const read = await textOf(handle, ideaId);
    if (!read || read.lesson.id !== lesson.id) return false;
    owner?.checking(true);
    const ended = () => under.stopped || !!owner?.stopped();
    try {
      const work = deps.workOf(space, ideaId, ended, (stop) => {
        under.stop = stop;
        owner?.onCall(stop);
      });
      const { value, by } = await turn(work, () =>
        deps.teaching.check(
          {
            idea: { title: idea.title, kind: idea.kind },
            about: { space: handle.id, idea: ideaId },
            points: idea.keyPoints.map((k) => ({ id: k.id, text: k.text })),
            lesson: [read.text.opener, ...read.text.cards].join("\n\n"),
          },
          lesson.by,
          work,
        ),
      );
      if (ended()) return false;
      await handle.evidence.recordCheck({
        idea: ideaId,
        lesson: lesson.id,
        by,
        ok: value.verdict.ok,
        independent: value.independent,
        ...(value.verdict.keyPoints.length > 0 ? { keyPoints: [...value.verdict.keyPoints] } : {}),
        ...(value.verdict.why ? { why: value.verdict.why } : {}),
      });
      deps.retry.clear(ideaId);
      await deps.changed();
      return !value.verdict.ok;
    } catch {
      // Ended (its Space went): nothing is written, and nothing waits.
      if (ended()) return false;
      // A check that could not be made is not written; it is asked for again after a pause.
      deps.retry.failed(ideaId);
      return false;
    } finally {
      owner?.checking(false);
    }
  }

  return {
    async run(space, handle, idea, owner) {
      if (!(await deps.aheadOn())) return false;
      if (checking.has(idea)) return false;
      const under = { space, stopped: false, stop: () => {} };
      checking.set(idea, under);
      try {
        return await once(space, handle, idea, owner, under);
      } finally {
        checking.delete(idea);
      }
    },
    due,
    forgetSpace(space) {
      for (const under of checking.values()) {
        if (under.space !== space) continue;
        under.stopped = true;
        under.stop();
      }
    },
  };
}
