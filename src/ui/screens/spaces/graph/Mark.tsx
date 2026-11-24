/**
 * An idea's mark: a filled centre inside a ring of four quarter bars with round
 * ends, drawn in a 32-unit box. The lit bars (none for New, up to four for Mastered) take the level's colour (sage from Learned; learning ink), amber
 * when the idea is worth revisiting; unlit bars are `soft` at 27% and a neutral centre is `soft`
 * at 60%. "Next", the one idea to work on, has a peach dot at the ring's edge.
 *
 * What an idea's level is, and which idea is next, is the core's (learning/); here are
 * only the words and colours that go with it, so the mark and the lists that carry its words
 * ("Holding", "Learning", "Next") say the same thing.
 */
import type { AreaView, IdeaId, IdeaView, Level, SpaceLearning, SpaceState } from "../../../../core";
import { LEVEL_WORDS } from "../../../app/words";

/** What a mark says of an idea: its level, whether it is worth revisiting, and whether it is the next new idea. */
export interface Standing {
  readonly level: Level;
  readonly worth: boolean;
  readonly next: boolean;
}

/** An idea's standing, read from the Space's learning. An idea it does not know reads as New. */
export function standingFor(learning: SpaceLearning, idea: IdeaId | string): Standing {
  const s = learning.ideas.get(idea as IdeaId);
  return { level: s?.level ?? "new", worth: s?.worthRevisiting ?? false, next: learning.nextNew === idea };
}

/** The Space's next new idea, with its area, for "Next · …". */
export function nextOf(state: SpaceState, learning: SpaceLearning): { idea: IdeaView; area: AreaView } | null {
  for (const area of state.areas) for (const idea of area.ideas) if (idea.id === learning.nextNew) return { idea, area };
  return null;
}

/** The word beside the mark: "Learned", and for the next new idea "New · next". */
export const standingWord = (s: Standing): string => (s.level === "new" && s.next ? "Next" : LEVEL_WORDS[s.level]);
export const STANDING_COLOUR: Record<Level, string> = { new: "var(--faint)", learning: "var(--ink)", learned: "var(--sage-ink)", holding: "var(--sage-ink)", mastered: "var(--sage-ink)" };
const LIT: Record<Level, string> = { new: "var(--soft)", learning: "var(--learning)", learned: "var(--sage)", holding: "var(--sage)", mastered: "var(--sage)" };
const BARS: Record<Level, number> = { new: 0, learning: 1, learned: 2, holding: 3, mastered: 4 };

const quarter = (cx: number, cy: number, r: number, from: number) => {
  const a = ((from + 14) * Math.PI) / 180;
  const b = ((from + 76) * Math.PI) / 180;
  return `M${cx + r * Math.cos(a)},${cy + r * Math.sin(a)} A${r},${r} 0 0 1 ${cx + r * Math.cos(b)},${cy + r * Math.sin(b)}`;
};

/** The mark centred at (x, y) with the given radius, for use inside an <svg>. */
/** `scale` is the camera's zoom: strokes are drawn in screen pixels, so a mark that is small on screen keeps a legible ring. */
export function MarkAt({ x, y, r, standing, ring, centre, scale = 1 }: { x: number; y: number; r: number; standing: Standing; ring?: "selected" | "match"; centre?: string; scale?: number }) {
  const lit = BARS[standing.level];
  const colour = standing.worth ? "var(--amber)" : LIT[standing.level];
  const w = Math.max(1.3, r * scale * 0.24) / scale;
  return (
    <g data-level={standing.level} data-worth={standing.worth || undefined}>
      {ring && <circle cx={x} cy={y} r={r + w + (ring === "selected" ? 2.2 : 1.6) / scale} fill="none" stroke={ring === "selected" ? "var(--ink)" : "var(--peach)"} strokeWidth={(ring === "selected" ? 1.3 : 0.6) / scale * 2} strokeDasharray={ring === "selected" ? undefined : `${1.5 / scale} ${2 / scale}`} />}
      {[-90, 0, 90, 180].map((d, i) => (
        <path key={d} d={quarter(x, y, r, d)} fill="none" stroke={i < lit ? colour : "var(--soft)"} strokeOpacity={i < lit ? 1 : 0.27} strokeWidth={w} strokeLinecap="round" />
      ))}
      <circle cx={x} cy={y} r={r * 0.34} fill={centre ?? "var(--soft)"} fillOpacity={centre ? 1 : 0.6} />
      {standing.next && <circle cx={x + r * Math.cos(Math.PI / 4)} cy={y - r * Math.sin(Math.PI / 4)} r={Math.max(1.8 / scale, r * 0.26)} fill="var(--peach)" />}
    </g>
  );
}

/** The mark on its own, for a row of a list. */
export function Mark({ standing, size = 18 }: { standing: Standing; size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 32 32" className="shrink-0">
      <MarkAt x={16} y={16} r={12} standing={standing} />
    </svg>
  );
}
