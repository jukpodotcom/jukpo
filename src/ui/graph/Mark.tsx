/**
 * An idea's mark: a filled centre inside a ring of four quarter bars with round
 * ends, drawn in a 32-unit box. The lit bars take the standing's colour (holding
 * sage; learning ink); unlit bars are `soft` at 27% and a neutral centre is `soft`
 * at 60%. "Next", the one idea to work on, has a peach dot at the ring's edge.
 *
 * What an idea's standing is, and which idea is next, is the core's (standing.ts); here are
 * only the words and colours that go with it, so the mark and the lists that carry its words
 * ("Holding", "Learning", "Next") say the same thing.
 */
import { nextIdea, standingOf, type Standing } from "../../core";

export type { Standing };
export { nextIdea, standingOf };

export const STANDING_WORD: Record<Standing, string> = { holding: "Holding", learning: "Learning", next: "Next", none: "Not started" };
export const STANDING_COLOUR: Record<Standing, string> = { holding: "var(--sage-ink)", learning: "var(--ink)", next: "var(--ink)", none: "var(--faint)" };
const LIT: Record<Standing, string> = { holding: "var(--sage)", learning: "var(--learning)", next: "var(--soft)", none: "var(--soft)" };

const quarter = (cx: number, cy: number, r: number, from: number) => {
  const a = ((from + 14) * Math.PI) / 180;
  const b = ((from + 76) * Math.PI) / 180;
  return `M${cx + r * Math.cos(a)},${cy + r * Math.sin(a)} A${r},${r} 0 0 1 ${cx + r * Math.cos(b)},${cy + r * Math.sin(b)}`;
};

/** The mark centred at (x, y) with the given radius, for use inside an <svg>. */
/** `scale` is the camera's zoom: strokes are drawn in screen pixels, so a mark that is small on screen keeps a legible ring. */
export function MarkAt({ x, y, r, standing, ring, centre, scale = 1 }: { x: number; y: number; r: number; standing: Standing; ring?: "selected" | "match"; centre?: string; scale?: number }) {
  const lit = standing === "holding" ? 4 : standing === "learning" ? 2 : 0;
  const w = Math.max(1.3, r * scale * 0.24) / scale;
  return (
    <g>
      {ring && <circle cx={x} cy={y} r={r + w + (ring === "selected" ? 2.2 : 1.6) / scale} fill="none" stroke={ring === "selected" ? "var(--ink)" : "var(--peach)"} strokeWidth={(ring === "selected" ? 1.3 : 0.6) / scale * 2} strokeDasharray={ring === "selected" ? undefined : `${1.5 / scale} ${2 / scale}`} />}
      {[-90, 0, 90, 180].map((d, i) => (
        <path key={d} d={quarter(x, y, r, d)} fill="none" stroke={i < lit ? LIT[standing] : "var(--soft)"} strokeOpacity={i < lit ? 1 : 0.27} strokeWidth={w} strokeLinecap="round" />
      ))}
      <circle cx={x} cy={y} r={r * 0.34} fill={centre ?? "var(--soft)"} fillOpacity={centre ? 1 : 0.6} />
      {standing === "next" && <circle cx={x + r * Math.cos(Math.PI / 4)} cy={y - r * Math.sin(Math.PI / 4)} r={Math.max(1.8 / scale, r * 0.26)} fill="var(--peach)" />}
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
