/**
 * Splits and merges: the offers a Space makes, the proposal the learner reads,
 * and what happens on yes. One store of work in progress that the workspace
 * holds and the UI draws, like `spaces.ts`.
 *
 * Hides:
 * - that **the model proposes and the learner says yes**: `propose` drafts a
 *   plan (or, for a merge, works one out with no model) and only shows it;
 *   nothing is written until `accept`. A stopped, failed or refused plan writes
 *   nothing;
 * - that the plan names things by their place and this module turns it into ids;
 * - that the record's own `splitIdea`, `mergeIdeas`, `splitArea` and
 *   `splitSpace` move evidence, schedule and bank with the key points (and
 *   notes follow), so nothing here copies or recomputes any of it, and levels
 *   are recomputed by `learningOf` from the points each idea now has. The
 *   proposal says, from `size.ts`, what each level will be, and whether a merge
 *   lowers one, before the learner accepts;
 * - that what the learner wrote is kept: the first part of a split of an idea
 *   or area the learner made keeps their title and words, as the proposal showed
 *   them; renamed or reworded elsewhere since, the proposal is stale and nothing is written;
 * - that new ideas' lessons are regenerated, prepared ahead (`regenerate`,
 *   a seam: the old text stays readable, marked stale, until the new one
 *   arrives), and a new Space may be put in a folder named for the old one
 *   (`folder`, the window's own business);
 * - which offers were dismissed: `offers.json` in the device folder, for 30 days.
 *
 * What a caller may rely on: no method throws; a failure is in the state and
 * the record is as it was; one proposal at a time; `accept` of a proposal that
 * is not ready does nothing, and nor do `cancel` and `propose` while a yes is
 * being written: the write cannot be stopped, so its proposal stays until it
 * says how it went.
 */
import type { AreaId, IdeaId, KeyPointId, SpaceId } from "../ids";
import type { Drafting } from "../drafting";
import { RecordError } from "../record/context";
import {
  dismiss,
  mergeLevels,
  offers as offersOf,
  parseDismissed,
  serializeDismissed,
  splitLevels,
  type Dismissed,
  type Offer,
  type Proposable,
} from "../learning/size";
import type { Level } from "../learning/levels";
import type { DeviceFiles } from "../port";
import type { LearningRecord } from "../record/record";
import { UNSORTED, ideaIn, type AreaView, type SpaceState } from "../record/replay";
import type { Rules } from "../learning/rules";
import { workError, type Refusals, type WorkError } from "../learner-message";
import { DEVICE_FILES } from "../device/device-files";
import { commit } from "./commit";

export type { Offer, Proposable } from "../learning/size";

const DISMISSED = DEVICE_FILES.offers;

/** One part of a proposal, in words the learner reads. */
interface ProposalPart {
  readonly title: string;
  /** The key points, ideas or areas that go into it, as the learner knows them. */
  readonly items: readonly string[];
  /** The level an idea part will show at once; null for areas and Spaces. */
  readonly level: Level | null;
}

interface Proposal {
  readonly space: SpaceId;
  readonly offer: Proposable;
  readonly phase: "drafting" | "ready" | "writing" | "failed";
  /** What is being divided or joined: the idea's, area's or Space's title. */
  readonly subject: string;
  readonly parts: readonly ProposalPart[];
  /** A merge: the idea it joins, and whether its level goes down (said before the learner accepts). */
  readonly merge: {
    readonly into: string;
    readonly before: Level;
    readonly after: Level;
    readonly lowers: boolean;
  } | null;
  readonly error: WorkError | null;
}

export interface SplitsState {
  readonly proposal: Proposal | null;
  /** Something to tell once: a split that was written, or one that could not be. */
  readonly notice: string | null;
}

export interface SplitsApi {
  state(): SplitsState;
  subscribe(listener: () => void): () => void;
  /** Reads `offers.json`; before it, nothing is dismissed. */
  load(): Promise<void>;
  /** The offers a Space stands at now (dismissed ones left out). */
  offers(state: SpaceState): Offer[];
  /** Shows the plan for an offer: drafts it (a split) or works it out (a merge). Nothing is written. */
  propose(space: SpaceId, offer: Proposable): Promise<void>;
  /** The learner says yes. `folder`: for a Space split, put the new Spaces in a folder named for the old one. */
  accept(options?: { folder?: boolean }): Promise<void>;
  /**
   * Ends the draft or closes the proposal; nothing is written. While a yes is being written it does nothing (see
   * above).
   */
  cancel(): void;
  /** Not now: the offer is not made again for 30 days. */
  dismiss(offer: Offer): Promise<void>;
  dismissNotice(): void;
}

interface SplitsDeps {
  drafting: Drafting;
  record(): LearningRecord | null;
  device: DeviceFiles;
  now(): number;
  utcOffset(at: number): number;
  /** The record changed: read it again. */
  changed(): Promise<void>;
  /**
   * New ideas (or an idea that took points) whose lesson should be written again, prepared ahead; the saved text stays
   * readable and stale until then. Asked for after the change is written, never waited on. Not wired until lessons
   * exist.
   */
  regenerate?(space: SpaceId, ideas: readonly IdeaId[]): void;
  /** A new folder named `name` holding these Spaces, after the old Space's place. */
  folder?(name: string, spaces: readonly SpaceId[]): void;
}

const STALE = "This changed on another device. Ask again?";

const GONE = "That is no longer there, or can no longer be changed, so nothing was changed.";
/** The record's refusals, in the learner's words. */
const REFUSED: Refusals = { stale: STALE, "not-found": GONE, "read-only": GONE };

/**
 * Whether a Space can be offered "Split this Space": it has more than one area the learner can see as a part (Unsorted
 * is not one).
 */
export const canSplitSpace = (state: SpaceState): boolean => state.areas.filter(isRealArea).length > 1;

/** The entry at `at`; the plans this reads were checked against their lists, so a miss is a bug, not a case. */
function entryAt<T>(list: readonly T[], at: number): T {
  const entry = list[at];
  if (entry === undefined) throw new Error(`No entry ${at} among ${list.length}.`);
  return entry;
}

const pickAt = <T>(list: readonly T[], at: readonly number[]): T[] => at.map((n) => entryAt(list, n));

const isRealArea = (area: AreaView): area is AreaView & { readonly id: AreaId } => area.id !== UNSORTED;

/**
 * What `accept` writes, worked out when the proposal was made: names and ids only. It writes the change, and resolves
 * with what only adds to it (`commit`'s follow: a sentence for the learner on what it could not do, or null), which
 * can fail without undoing the change.
 */
type Writer = (options: { folder?: boolean }) => Promise<() => Promise<string | null>>;

const LINKS_LOST = "The order the new ideas build on one another could not be saved.";
const STYLE_LOST = "The colour and icon could not be copied to the new Spaces.";
const DONE = "Done. Nothing you answered was lost.";
/** A change with nothing added to it. */
const NOTHING_MORE = async (): Promise<null> => null;

export function createSplits(deps: SplitsDeps): SplitsApi {
  let state: SplitsState = { proposal: null, notice: null };
  let dismissed: Dismissed = {};
  let stop: (() => void) | null = null;
  let writer: Writer | null = null;
  /** The generation of the proposal: a reply that comes after it was cancelled is ignored. */
  let epoch = 0;
  const listeners = new Set<() => void>();
  const set = (change: Partial<SplitsState>) => {
    state = { ...state, ...change };
    for (const l of listeners) l();
  };
  const rules = (): Rules | null => deps.record()?.rules ?? null;

  const base = (space: SpaceId, offer: Proposable, subject: string): Proposal => ({
    space,
    offer,
    phase: "drafting",
    subject,
    parts: [],
    merge: null,
    error: null,
  });
  const fail = (p: Proposal, e: unknown) => set({ proposal: { ...p, phase: "failed", error: workError(e, REFUSED) } });

  async function propose(space: SpaceId, offer: Proposable): Promise<void> {
    const record = deps.record();
    const r = rules();
    if (!record || !r || state.proposal?.phase === "drafting" || state.proposal?.phase === "writing") return;
    const mine = ++epoch;
    stop = null;
    writer = null;
    let opening: Proposal = base(space, offer, "");
    set({ proposal: opening, notice: null });
    try {
      const handle = record.space(space);
      const now = deps.now();
      const current = await handle.state();
      if (mine !== epoch) return;
      const live = () => mine === epoch;

      if (offer.kind === "splitIdea") {
        const idea = ideaIn(current, offer.idea);
        if (!idea) throw new RecordError("not-found", "gone");
        opening = base(space, offer, idea.title);
        set({ proposal: opening });
        const draft = deps.drafting.splitIdea({
          title: idea.title,
          kind: idea.kind,
          afterThis: idea.afterThis,
          points: idea.keyPoints.map((k) => k.text),
          why: offer.why,
        });
        stop = draft.stop;
        const plan = await draft.result;
        if (!live()) return;
        const groups: KeyPointId[][] = plan.parts.map((p) => pickAt(idea.keyPoints, p.points).map((k) => k.id));
        const levels = splitLevels(idea, groups, r, now);
        // The idea's own words are the learner's if they wrote it: the first part keeps them.
        const mine1 = idea.by === "learner";
        const named = plan.parts.map((p, i) => ({ ...p, title: i === 0 && mine1 ? idea.title : p.title }));
        const parts: ProposalPart[] = named.map((p, i) => ({
          title: p.title,
          items: pickAt(idea.keyPoints, p.points).map((k) => k.text),
          level: entryAt(levels, i),
        }));
        writer = async () => {
          const ids = await handle.outline.splitIdea(
            idea.id,
            named.map((p, i) => ({
              title: p.title,
              kind: p.kind,
              afterThis: i === 0 && mine1 && idea.afterThis !== "" ? idea.afterThis : p.afterThis,
              keyPoints: entryAt(groups, i),
            })),
            {
              expect: { [idea.id]: idea.keyPoints.map((k) => k.id) },
              ...(mine1 ? { keeps: { [idea.id]: { title: idea.title, afterThis: idea.afterThis } } } : {}),
            },
          );
          // Each part builds on the one before it (the order the points are best learned in). If a link cannot be
          // written the split stands (undoing it is not possible), and the learner is told rather than shown a finished
          // split.
          return async () => {
            let linksLost = false;
            for (const [i, id] of ids.entries()) {
              const before = ids[i - 1];
              if (before !== undefined)
                await handle.outline.setBuildsOn(id, before).catch(() => void (linksLost = true));
            }
            deps.regenerate?.(space, ids);
            return linksLost ? LINKS_LOST : null;
          };
        };
        set({ proposal: { ...opening, phase: "ready", parts } });
        return;
      }

      if (offer.kind === "mergeIdea") {
        const small = ideaIn(current, offer.idea);
        const into = ideaIn(current, offer.into);
        if (!small || !into) throw new RecordError("not-found", "gone");
        const level = mergeLevels(small, into, r, now);
        opening = base(space, offer, small.title);
        writer = async () => {
          await handle.outline.mergeIdeas([small.id], into.id, {
            expect: { [small.id]: small.keyPoints.map((k) => k.id), [into.id]: into.keyPoints.map((k) => k.id) },
          });
          return async () => (deps.regenerate?.(space, [into.id]), null);
        };
        set({
          proposal: {
            ...opening,
            phase: "ready",
            parts: [
              {
                title: into.title,
                items: [...into.keyPoints, ...small.keyPoints].map((k) => k.text),
                level: level.after,
              },
            ],
            merge: { into: into.title, ...level },
          },
        });
        return;
      }

      if (offer.kind === "splitArea") {
        const area = current.areas.find((a) => a.id === offer.area);
        if (!area) throw new RecordError("not-found", "gone");
        opening = base(space, offer, area.title);
        set({ proposal: opening });
        const draft = deps.drafting.splitArea({
          space: current.title,
          title: area.title,
          ideas: area.ideas.map((i) => i.title),
        });
        stop = draft.stop;
        const plan = await draft.result;
        if (!live()) return;
        const mine1 = area.by === "learner";
        const named = plan.parts.map((p, i) => ({ ...p, title: i === 0 && mine1 ? area.title : p.title }));
        writer = async () => {
          await handle.outline.splitArea(
            offer.area,
            named.map((p, i) => ({
              title: p.title,
              afterThis: i === 0 && mine1 && area.afterThis !== "" ? area.afterThis : p.afterThis,
              ideas: pickAt(area.ideas, p.ideas).map((x) => x.id),
            })),
            {
              expect: { [area.id]: area.ideas.map((x) => x.id) },
              ...(mine1 ? { keeps: { [area.id]: { title: area.title, afterThis: area.afterThis } } } : {}),
            },
          );
          return NOTHING_MORE;
        };
        set({
          proposal: {
            ...opening,
            phase: "ready",
            parts: named.map((p) => ({
              title: p.title,
              items: pickAt(area.ideas, p.ideas).map((x) => x.title),
              level: null,
            })),
          },
        });
        return;
      }

      // splitSpace
      const areas = current.areas.filter(isRealArea);
      opening = base(space, offer, current.title);
      set({ proposal: opening });
      const draft = deps.drafting.splitSpace({
        title: current.title,
        areas: areas.map((a) => ({ title: a.title, ideas: a.ideas.map((i) => i.title) })),
      });
      stop = draft.stop;
      const plan = await draft.result;
      if (!live()) return;
      writer = async (options) => {
        const made = await record.splitSpace(
          space,
          plan.parts.map((p) => ({ title: p.title, areas: pickAt(areas, p.areas).map((a) => a.id) })),
          { expect: areas.map((a) => a.id) },
        );
        // The new Spaces take the old one's colour and icon.
        return async () => {
          let styleLost = false;
          for (const id of made) {
            const style = {
              ...(current.colour ? { colour: current.colour } : {}),
              ...(current.icon ? { icon: current.icon } : {}),
            };
            if (Object.keys(style).length > 0)
              await record
                .space(id)
                .outline.set(id, style)
                .catch(() => void (styleLost = true));
          }
          if (options.folder) deps.folder?.(current.title, made);
          return styleLost ? STYLE_LOST : null;
        };
      };
      set({
        proposal: {
          ...opening,
          phase: "ready",
          parts: plan.parts.map((p) => ({
            title: p.title,
            items: pickAt(areas, p.areas).map((a) => a.title),
            level: null,
          })),
        },
      });
    } catch (e) {
      if (mine !== epoch) return;
      fail(opening, e);
    } finally {
      if (mine === epoch) stop = null;
    }
  }

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async load() {
      // A file that cannot be read is no dismissals: offers are made again, which costs nothing.
      dismissed = parseDismissed(await deps.device.readText(DISMISSED).catch(() => null));
    },
    offers(space) {
      const r = rules();
      if (!r) return [];
      const now = deps.now();
      return offersOf(space, r, now, dismissed, deps.utcOffset(now));
    },
    propose,
    async accept(options = {}) {
      const p = state.proposal;
      const write = writer;
      if (!p || p.phase !== "ready" || !write) return;
      set({ proposal: { ...p, phase: "writing" } });
      // Once written, what fails after it is said beside "Done", never as a failed split to try again (that would split
      // twice).
      const saved = await commit(() => write(options), deps.changed, { words: REFUSED, follow: (more) => more() });
      if ("refused" in saved) return set({ proposal: { ...p, phase: "failed", error: saved.refused } });
      writer = null;
      set({ proposal: null, notice: saved.warning === null ? DONE : `${DONE} ${saved.warning}` });
    },
    cancel() {
      if (state.proposal?.phase === "writing") return;
      epoch++;
      stop?.();
      stop = null;
      writer = null;
      if (state.proposal) set({ proposal: null });
    },
    async dismiss(offer) {
      const r = rules();
      if (!r) return;
      dismissed = dismiss(dismissed, offer, deps.now(), r);
      // Remembering is a courtesy: a device that cannot write offers.json asks again next time.
      await deps.device.writeText(DISMISSED, serializeDismissed(dismissed)).catch(() => undefined);
      await deps.changed();
    },
    dismissNotice() {
      set({ notice: null });
    },
  };
}
