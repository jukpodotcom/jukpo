/**
 * The activity grid: 52 weeks of square cells (3 px apart, radius 2) that fill
 * the column's width, weekday names down the left and month names along the top
 * (10 px, muted). An empty day is the text colour mixed into the page at 7% (11%
 * in alternate months); a day with answers or changes takes the Space's colour at
 * four steps. One CSS grid holds labels and cells, so the weekday names stay level
 * with their row at any width. The cells are the core's `activityGrid`:
 * `data-day` and `data-count` say what each one is.
 *
 * Given `onPick`, a day that had something is a button (a day with nothing is
 * not), reached by Tab in the order of the days; its tooltip, and its name for a
 * screen reader, are the date and what happened ("Tue 24 Nov · 12 answers, 3
 * changes"). `picked` is the day shown alone, drawn with a ring and pressed.
 */
import { cx } from "../../../components/cx";
import { activityGrid, activityWords, type ActivityDay } from "../../../../core";
import { Tooltip } from "../../../components/Tooltip";
import { shortDay } from "./days";

const GAP = 3;
const WEEKS = 52;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function ActivityGrid({
  days,
  today,
  colour = "var(--sage)",
  label,
  weeks = WEEKS,
  onPick,
  picked = null,
}: {
  days: readonly ActivityDay[];
  today: string;
  colour?: string;
  label: string;
  weeks?: number;
  onPick?(day: string): void;
  picked?: string | null;
}) {
  const cells = activityGrid(days, today, weeks);
  const peak = Math.max(1, ...cells.map((c) => c.count));
  const step = (n: number) => [45, 63, 82, 100][Math.min(3, Math.floor((n / peak) * 4 - 0.001))] ?? 100;
  const columns = Array.from({ length: weeks }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  return (
    <div
      data-testid="activity"
      role={onPick ? "group" : "img"}
      aria-label={label}
      className="grid w-full"
      style={{ gridTemplateColumns: `26px repeat(${weeks}, minmax(0, 1fr))`, gridTemplateRows: "12px", gap: GAP }}
    >
      {DAYS.map((d, i) => (
        <span
          key={d}
          aria-hidden
          className="self-center text-micro leading-none text-faint"
          style={{ gridColumn: 1, gridRow: i + 2 }}
        >
          {d}
        </span>
      ))}
      {columns.map((week, w) => {
        const first = week.find((c) => c.day.endsWith("-01"));
        return [
          first ? (
            <span
              key={`m${w}`}
              aria-hidden
              className="whitespace-nowrap text-micro leading-none text-faint"
              style={{ gridColumn: w + 2, gridRow: 1 }}
            >
              {MONTHS[Number(first.day.slice(5, 7)) - 1]}
            </span>
          ) : null,
          ...week.map((c, d) => {
            const month = Number(c.day.slice(5, 7));
            const ground = `color-mix(in srgb, var(--ink) ${month % 2 ? 11 : 7}%, var(--page))`;
            const place = {
              gridColumn: w + 2,
              gridRow: d + 2,
              background: c.future
                ? "transparent"
                : c.count > 0
                  ? `color-mix(in srgb, ${colour} ${step(c.count)}%, var(--page))`
                  : ground,
            };
            const words = `${shortDay(c.day)} · ${activityWords(c)}`;
            if (onPick && c.count > 0) {
              const on = picked === c.day;
              return (
                <Tooltip key={c.day} label={words}>
                  <button
                    type="button"
                    data-day={c.day}
                    data-count={c.count}
                    aria-label={words}
                    aria-pressed={on}
                    onClick={() => onPick(c.day)}
                    className={cx(
                      "aspect-square min-w-0 cursor-pointer rounded-cell outline-offset-1",
                      "hover:outline hover:outline-1 hover:outline-soft",
                      "focus-visible:outline-2 focus-visible:outline-ink",
                      "aria-pressed:outline-2 aria-pressed:outline-ink",
                    )}
                    style={place}
                  />
                </Tooltip>
              );
            }
            return (
              <span
                key={c.day}
                data-day={c.day}
                data-count={c.count}
                title={c.future ? undefined : words}
                className="aspect-square rounded-cell"
                style={place}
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
