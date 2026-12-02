/**
 * A day of History in words, as the grid and History's page show it. A day is
 * already the writer's own calendar day ("2026-11-24", history.ts), so it is read
 * in UTC: this computer's zone must not move it. A line's time is the writer's
 * wall clock, from its moment and their offset.
 */
const read = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });

/** "Tue 24 Nov". */
export const shortDay = (day: string): string => read(day, { weekday: "short", day: "numeric", month: "short" });
/** "Tuesday 24 November 2026". */
export const longDay = (day: string): string =>
  read(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
/** "November 2026", from "2026-11". */
export const monthName = (month: string): string => read(`${month}-01`, { month: "long", year: "numeric" });
/** "09:41", the writer's own wall clock. */
export const timeOf = (e: { readonly at: number; readonly tz: number }): string =>
  new Date(e.at + e.tz * 60_000).toISOString().slice(11, 16);
