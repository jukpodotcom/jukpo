/**
 * The activity grid: 52 weeks of square cells (3 px apart, radius 2) that fill
 * the column's width, weekday names down the left and month names along the top
 * (10 px, muted). An empty day is the text colour mixed into the page at 7% (11%
 * in alternate months); a day with events takes the Space's colour at four steps.
 * One CSS grid holds labels and cells, so the weekday names stay level with their
 * row at any width. The cells are the core's `activityGrid`: `data-day` and
 * `data-count` say what each one is.
 */
import { activityGrid } from "../../../../core";

const GAP = 3;
const WEEKS = 52;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function ActivityGrid({ counts, today, colour = "var(--sage)", label, weeks = WEEKS }: { counts: readonly { day: string; count: number }[]; today: string; colour?: string; label: string; weeks?: number }) {
  const cells = activityGrid(counts, today, weeks);
  const peak = Math.max(1, ...cells.map((c) => c.count));
  const step = (n: number) => [45, 63, 82, 100][Math.min(3, Math.floor((n / peak) * 4 - 0.001))]!;
  const columns = Array.from({ length: weeks }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  return (
    <div data-testid="activity" role="img" aria-label={label} className="grid w-full" style={{ gridTemplateColumns: `26px repeat(${weeks}, minmax(0, 1fr))`, gridTemplateRows: "12px", gap: GAP }}>
      {DAYS.map((d, i) => (
        <span key={d} className="self-center text-micro leading-none text-faint" style={{ gridColumn: 1, gridRow: i + 2 }}>
          {d}
        </span>
      ))}
      {columns.map((week, w) => {
        const first = week.find((c) => c.day.endsWith("-01"));
        return [
          first ? (
            <span key={`m${w}`} className="whitespace-nowrap text-micro leading-none text-faint" style={{ gridColumn: w + 2, gridRow: 1 }}>
              {MONTHS[Number(first.day.slice(5, 7)) - 1]}
            </span>
          ) : null,
          ...week.map((c, d) => {
            const month = Number(c.day.slice(5, 7));
            const ground = `color-mix(in srgb, var(--ink) ${month % 2 ? 11 : 7}%, var(--page))`;
            return (
              <span
                key={c.day}
                data-day={c.day}
                data-count={c.count}
                title={c.future ? undefined : `${c.count} ${c.count === 1 ? "event" : "events"} on ${c.day}`}
                className="aspect-square rounded-cell"
                style={{ gridColumn: w + 2, gridRow: d + 2, background: c.future ? "transparent" : c.count > 0 ? `color-mix(in srgb, ${colour} ${step(c.count)}%, var(--page))` : ground }}
              />
            );
          }),
        ];
      })}
    </div>
  );
}

/** Today on this computer's calendar, "2026-11-22", for a grid that is not given Home's. */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
