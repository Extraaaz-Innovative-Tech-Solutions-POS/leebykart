/**
 * Days, weeks and months in the store's delivery time zone (module spec §7,
 * "The daily pay run"): where a target's day begins, which Monday-to-Sunday
 * week a delivery falls in, and which periods are finished. Pure functions of
 * a date and an IANA time zone name, so the pay run can be tested for any
 * zone and date, and run twice for the same moment gives the same answer.
 */
export type PayPeriod = "day" | "week" | "month";

interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** A configured zone, or UTC when it is empty or not one `Intl` knows. */
export function resolveTimeZone(timeZone?: string | null): string {
  if (!timeZone) return "UTC";
  try {
    formatterFor(timeZone);
    return timeZone;
  } catch {
    return "UTC";
  }
}

export function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour === 24 ? 0 : parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

/** Minutes the zone is ahead of UTC at this instant. */
function offsetMinutes(instant: Date, timeZone: string): number {
  const local = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60000);
}

/** The instant a calendar day begins in the zone (its local midnight). */
export function localMidnight(year: number, month: number, day: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day);
  const first = guess - offsetMinutes(new Date(guess), timeZone) * 60000;
  // A zone whose offset changes between the guess and the answer (a daylight
  // saving switch near midnight) is settled by asking again at the answer.
  const second = guess - offsetMinutes(new Date(first), timeZone) * 60000;
  return new Date(second);
}

const pad = (value: number, width = 2) => String(value).padStart(width, "0");
const dayKey = (year: number, month: number, day: number) => `${pad(year, 4)}-${pad(month)}-${pad(day)}`;

/** The calendar day `days` after (or before, if negative) a calendar day. */
function addDays(year: number, month: number, day: number, days: number) {
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

/** Monday on or before a calendar day. */
function mondayOf(year: number, month: number, day: number) {
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(year, month, day, -weekday);
}

/**
 * The key of the period an instant falls in: `2026-10-21` for a day, the
 * Monday's date for a week (`2026-10-19`), `2026-10` for a month.
 */
export function periodKey(period: PayPeriod, instant: Date, timeZone: string): string {
  const local = zonedParts(instant, timeZone);
  if (period === "day") return dayKey(local.year, local.month, local.day);
  if (period === "month") return `${pad(local.year, 4)}-${pad(local.month)}`;
  const monday = mondayOf(local.year, local.month, local.day);
  return dayKey(monday.year, monday.month, monday.day);
}

/** The instants a period begins and (exclusively) ends, from its key. */
export function periodBounds(period: PayPeriod, key: string, timeZone: string): { start: Date; end: Date } {
  const [year, month = 1, day = 1] = key.split("-").map(Number);
  if (period === "month") {
    const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
    return { start: localMidnight(year, month, 1, timeZone), end: localMidnight(next.year, next.month, 1, timeZone) };
  }
  const length = period === "week" ? 7 : 1;
  const end = addDays(year, month, day, length);
  return { start: localMidnight(year, month, day, timeZone), end: localMidnight(end.year, end.month, end.day, timeZone) };
}

/** The key of the period before the one with this key. */
function previousKey(period: PayPeriod, key: string): string {
  const [year, month = 1, day = 1] = key.split("-").map(Number);
  if (period === "month") return month === 1 ? `${pad(year - 1, 4)}-12` : `${pad(year, 4)}-${pad(month - 1)}`;
  const earlier = addDays(year, month, day, period === "week" ? -7 : -1);
  return dayKey(earlier.year, earlier.month, earlier.day);
}

/**
 * The most recent `count` periods that have finished at `now`, newest first.
 * The period `now` falls in is not finished, so it is not among them. A run
 * asks for more than the latest one so a missed run is caught up on the next.
 */
export function closedPeriods(period: PayPeriod, now: Date, timeZone: string, count: number): string[] {
  const keys: string[] = [];
  let key = previousKey(period, periodKey(period, now, timeZone));
  for (let i = 0; i < count; i += 1) {
    keys.push(key);
    key = previousKey(period, key);
  }
  return keys;
}

export function daysInMonth(key: string): number {
  const [year, month] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
