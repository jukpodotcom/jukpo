/**
 * The calendar month of a moment, "2026-11": which log file an event is
 * appended to ("a new month starts a new file"). Hides the civil-date
 * arithmetic, which the core cannot take from `Date` (time is the port's);
 * UTC, so every device names a month the same way.
 */
export function monthOf(at: number): string {
  return dayOf(at).slice(0, 7);
}

/**
 * The calendar day of a moment, "2026-11-22", in the wall clock `offsetMinutes`
 * east of UTC (0: UTC, which is how a log file is named). What History groups
 * by: an event's own offset says what day it was for the person who made it.
 */
export function dayOf(at: number, offsetMinutes = 0): string {
  const days = Math.floor((at + offsetMinutes * 60_000) / 86_400_000);
  // Howard Hinnant's civil_from_days.
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
