/**
 * Opening areas: an area's ideas drafted and written, whether the learner opens it or has just added it (`addArea`
 * writes the learner's area at once, then opens it as any area is opened).
 *
 * Hides: that a Space's areas are opened one at a time, in a line, so each sees the ideas the one before wrote (the
 * `known` it may build on), one waiting in it showing "queued"; that an area's ideas are written in one change only if
 * the area is still there and empty (if another window opened it meanwhile, the learner is told once, `notice`) and
 * none of their names is one the Space has then (each idea's name is its own: what builds on what is said by name),
 * with the name the reply tidied for an area the learner added (unless another area has it); that a reply with more
 * ideas than an area keeps is cut, and the learner told; and that once the ideas are written the lessons ahead are
 * told of (`areaWritten`) and bridges are proposed.
 */
import { SANE_IDEAS, type Drafting, type IdeaDraft } from "../drafting";
import { line, sentence } from "../drafting/text";
import type { AreaId, SpaceId } from "../ids";
import type { LearningRecord } from "../record/record";
import { commit, refusal } from "./commit";
import type { Job, WorkStore } from "./jobs";
import { ADD_LIMITS, newAreaProblem } from "./names";
import type { Overview } from "./overview";

/** Opening areas, and adding the learner's own. */
export interface AreaWork {
  /** Drafts the ideas of an area and writes them. Does nothing if the area is being opened or already has ideas. */
  openArea(space: SpaceId, area: AreaId): Promise<void>;
  /** Ends an area's draft; nothing is written. */
  stopOpening(area: AreaId): void;
  /**
   * Adds the learner's own area, after the last, with what it should cover, and opens it (its ideas are drafted as for
   * any area, with the same Stop, failure and Try again). Answers the new area, or why nothing was written (the name,
   * or the save).
   */
  addArea(space: SpaceId, words: { title: string; covers: string }): Promise<{ area: AreaId } | { problem: string }>;
}

/**
 * What opening areas is given: the drafts, the record, who hears it change, and who hears an area's ideas written (must
 * not throw).
 */
interface AreaWorkDeps {
  drafting: Drafting;
  record(): LearningRecord | null;
  changed(): Promise<void>;
  areaWritten?(space: SpaceId, area: AreaId): void;
}

export function createAreaWork(
  store: WorkStore,
  deps: AreaWorkDeps,
  overview: Pick<Overview, "proposeBridges">,
): AreaWork {
  const { set, put, show } = store;
  /** The line each Space's areas are opened in, and how many of its areas are running or waiting in it. */
  const lines = new Map<SpaceId, { tail: Promise<void>; waiting: number }>();
  /**
   * Areas the learner has just added, not yet opened: their draft asks for the name tidied. Kept past a stopped or
   * failed draft, until one is written.
   */
  const named = new Set<string>();

  /** An area being opened, or opened, is left alone. */
  function openArea(spaceId: SpaceId, areaId: AreaId): Promise<void> {
    const record = deps.record();
    const had = store.state().opening[areaId];
    if (!record || (had && had.phase !== "failed")) return Promise.resolve();
    const job = store.begin("opening", areaId, spaceId);
    const line = lines.get(spaceId) ?? { tail: Promise.resolve(), waiting: 0 };
    lines.set(spaceId, line);
    show(job, { phase: line.waiting > 0 ? "queued" : "drafting", ideas: [], error: null });
    line.waiting++;
    // One taken out of the line before its turn asks nothing.
    const turn = line.tail.then(() => (store.live(job) ? openNow(record, job, areaId) : undefined));
    line.tail = turn
      .catch(() => undefined)
      .finally(() => {
        if (--line.waiting === 0) lines.delete(spaceId);
      });
    return line.tail;
  }

  /** One area's turn: draft its ideas, then write them in one change. Its job already shows "queued" or "drafting". */
  async function openNow(record: LearningRecord, job: Job<"opening">, areaId: AreaId): Promise<void> {
    const spaceId = job.space;
    const space = record.space(spaceId);
    let ideas: readonly IdeaDraft[] = [];
    let thoughts = "";
    const drafted = () =>
      show(job, { phase: "drafting", ideas, error: null, ...(thoughts !== "" ? { thoughts } : {}) });
    drafted();
    try {
      const before = await space.state();
      const area = before.areas.find((a) => a.id === areaId);
      // gone, or opened meanwhile: the page already shows what is true
      if (!area || area.ideas.length > 0) return show(job, null);
      const everyIdea = before.areas.flatMap((a) => a.ideas);
      const known = everyIdea.map((i) => i.title);
      const titleOf = new Map<string, string>(everyIdea.map((i) => [i.id, i.title]));
      const links = everyIdea.flatMap((i) =>
        i.buildsOn.flatMap((on) => {
          const title = titleOf.get(on);
          return title === undefined ? [] : [[i.title, title] as const];
        }),
      );
      // Asked only if not stopped while the Space was read (or while waiting in line).
      const draft = store.ask(job, () =>
        deps.drafting.ideas(
          {
            space: before.title,
            area: { title: area.title, afterThis: area.afterThis },
            otherAreas: before.areas.filter((a) => a.id !== areaId).map((a) => a.title),
            known,
            links,
            named: named.has(areaId),
          },
          (next) => {
            ideas = next;
            drafted();
          },
          (said) => {
            thoughts = said;
            drafted();
          },
        ),
      );
      if (!draft) return;
      const done = await draft.result;
      if (!store.live(job)) return;
      show(job, { phase: "writing", ideas: done.ideas, error: null });

      // Only now does anything reach the record: one change that checks, inside the record's queue, that the area is
      // still there and empty and that no idea of these names came meanwhile (`unique`: the area fails, naming it, and
      // Try again drafts around it), and takes the tidied name only if no other area has it then (a duplicate: the area
      // keeps the learner's). Once it is written it is the learner's, whatever follows.
      const model = (list: readonly IdeaDraft[]) => list.map((i) => ({ ...i, by: "model" as const }));
      const saved = await commit(
        () =>
          space.outline.addIdeas(areaId, model(done.ideas), {
            ifEmpty: true,
            unique: true,
            backlinks: done.backlinks,
            ...(done.tidied !== null ? { areaTitle: done.tidied } : {}),
          }),
        deps.changed,
      );
      // A Space that went meanwhile has nothing to report.
      if ("refused" in saved) return show(job, { phase: "failed", ideas: [], error: saved.refused });
      if (!store.live(job)) return;
      show(job, null);
      const notices: string[] = [];
      if (saved.written === null)
        notices.push(
          `“${area.title}” was opened or removed somewhere else while it was being drafted, so nothing was written.`,
        );
      else {
        named.delete(areaId);
        // Whether the tidied name was taken is the record's to say: the name it saved. (Unread, the area shows no
        // notice.)
        const name =
          done.tidied === null
            ? null
            : await space.state().then(
                (s) => s.areas.find((a) => a.id === areaId)?.title ?? null,
                () => null,
              );
        if (name !== null && name === done.tidied)
          put("tidied", areaId, { space: spaceId, saved: name, learner: area.title });
        if (done.cut)
          notices.push(
            `“${area.title}” had more ideas than Jukpo keeps in one area; the first ${SANE_IDEAS} are saved. ` +
              "You can split the area from its menu.",
          );
      }
      if (saved.warning !== null) notices.push(saved.warning);
      if (notices.length > 0) set({ notice: notices.join(" ") });
      if (saved.written === null) return;
      deps.areaWritten?.(spaceId, areaId);
      void overview.proposeBridges(record, spaceId, areaId);
    } catch (e) {
      // A stop is the learner's, and a Space that went away has nothing left to say: the area is as it was, not
      // "failed".
      const error = refusal(e);
      show(job, error.code === "STOPPED" ? null : { phase: "failed", ideas: [], error });
    }
  }

  return {
    openArea,
    stopOpening(area) {
      // Ended, unless it is being written: one waiting in line is taken out of it, one drafting is stopped (or, if the
      // model has not been asked yet, asks nothing), and a failure is put away. Nothing it was doing is written.
      const job = store.job("opening", area);
      if (job && store.state().opening[area]?.phase !== "writing") store.end(job);
    },
    async addArea(spaceId, words) {
      const record = deps.record();
      if (!record) return { problem: refusal(null).message };
      const title = line(words.title, ADD_LIMITS.area.name);
      const space = record.space(spaceId);
      const problem = await space.state().then(
        (state) => newAreaProblem(state, title),
        (e: unknown) => refusal(e).message,
      );
      if (problem) return { problem };
      const saved = await commit(
        () =>
          space.outline.addArea(
            { title, afterThis: sentence(words.covers, ADD_LIMITS.area.line), by: "learner" },
            { unique: true },
          ),
        deps.changed,
        {
          // Opened at once, as the learner's "Open" would: the row shows its draft the moment it appears.
          follow: (area) => {
            named.add(area);
            void openArea(spaceId, area);
            return null;
          },
        },
      );
      if ("refused" in saved) return { problem: saved.refused.message };
      if (saved.warning !== null) set({ notice: saved.warning });
      return { area: saved.written };
    },
  };
}
