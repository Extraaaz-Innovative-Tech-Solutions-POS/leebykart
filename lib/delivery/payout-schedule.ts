import { zonedParts } from "./periods";
import type { IRiderPayoutOverride } from "@/models/rider-profile.model";
import type { IRiderPaySettings, RiderPayoutFrequency } from "@/models/settings.model";

/**
 * When scheduled rider payouts fall due (PLAN §6.1): the weekday or day of
 * month and the cut-off time chosen in Settings → Rider pay, read in the
 * store's time zone. Pure functions of a date and an IANA zone name, so each
 * frequency, zone and daylight saving edge can be tested without a clock.
 *
 * A payout occurrence is the moment the weekday (or day) and cut-off come
 * round. The pay run drafts it when the occurrence is at most `GRACE_MS` old,
 * so an hour or a day the cron missed is made up, and a schedule switched on
 * today does not draft for a date long gone.
 */
export type PayoutScheduleSettings = IRiderPaySettings["scheduledPayouts"];

export interface PayoutRules {
  frequency: RiderPayoutFrequency;
  /** 0 = Sunday. Serves weekly and biweekly. */
  weekday: number;
  /** 1 to 28. Serves monthly. */
  day: number;
  /** "HH:mm" in the store's time zone. */
  cutOff: string;
  minimum: number;
  autoApprove: boolean;
  /** This rider's payouts are held. */
  hold: boolean;
}

export const GRACE_MS = 3 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The store's schedule with one rider's own hold, minimum and frequency laid over it. */
export function resolvePayoutRules(
  schedule: Partial<PayoutScheduleSettings> | undefined,
  override?: IRiderPayoutOverride | null,
): PayoutRules {
  return {
    frequency: override?.frequency ?? schedule?.frequency ?? "off",
    weekday: clamp(Math.trunc(schedule?.weekday ?? 1), 0, 6),
    day: clamp(Math.trunc(schedule?.day ?? 1), 1, 28),
    cutOff: schedule?.cutOff ?? "00:00",
    minimum: override?.minimum ?? schedule?.minimum ?? 0,
    autoApprove: Boolean(schedule?.autoApprove),
    hold: Boolean(override?.hold),
  };
}

function parseCutOff(cutOff: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(cutOff);
  const hour = match ? Number(match[1]) : 0;
  const minute = match ? Number(match[2]) : 0;
  return hour <= 23 && minute <= 59 ? { hour, minute } : { hour: 0, minute: 0 };
}

/** The instant a wall-clock time on a calendar day happens in the zone. */
function localInstant(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (instant: number) => {
    const local = zonedParts(new Date(instant), timeZone);
    const asUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
    return Math.round((asUtc - Math.floor(instant / 1000) * 1000) / 60000);
  };
  const first = guess - offsetAt(guess) * 60000;
  // Settled by asking again at the answer, for a daylight saving switch near the time.
  return new Date(guess - offsetAt(first) * 60000);
}

interface Day {
  year: number;
  month: number;
  day: number;
}

function addDays(from: Day, days: number): Day {
  const moved = new Date(Date.UTC(from.year, from.month - 1, from.day + days));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

const weekdayOf = (d: Day) => new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
const pad = (value: number, width = 2) => String(value).padStart(width, "0");
const dayKey = (d: Day) => `${pad(d.year, 4)}-${pad(d.month)}-${pad(d.day)}`;

function mondayOf(d: Day): Day {
  return addDays(d, -((weekdayOf(d) + 6) % 7));
}

/** Biweekly pays every other Monday-to-Sunday week, counted from the epoch's first Monday. */
function isBiweeklyWeek(monday: Day): boolean {
  return Math.floor(Date.UTC(monday.year, monday.month - 1, monday.day) / (7 * DAY_MS)) % 2 === 0;
}

interface Occurrence {
  at: Date;
  key: string;
}

function keyFor(frequency: "weekly" | "biweekly" | "monthly", day: Day): string {
  if (frequency === "monthly") return `monthly:${pad(day.year, 4)}-${pad(day.month)}`;
  return `${frequency}:${dayKey(mondayOf(day))}`;
}

/** Every occurrence of the schedule on the days around `today`, oldest first. */
function occurrencesAround(rules: PayoutRules, today: Day, timeZone: string, before: number, after: number): Occurrence[] {
  const { hour, minute } = parseCutOff(rules.cutOff);
  const found: Occurrence[] = [];
  if (rules.frequency === "off") return found;
  if (rules.frequency === "monthly") {
    // Months, one back to two ahead of the one `today` is in, are more than the windows reach.
    for (let step = -1; step <= 2; step += 1) {
      const moved = new Date(Date.UTC(today.year, today.month - 1 + step, 1));
      const day = { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: rules.day };
      found.push({ at: localInstant(day.year, day.month, day.day, hour, minute, timeZone), key: keyFor("monthly", day) });
    }
    return found;
  }
  for (let offset = -before; offset <= after; offset += 1) {
    const day = addDays(today, offset);
    if (weekdayOf(day) !== rules.weekday) continue;
    if (rules.frequency === "biweekly" && !isBiweeklyWeek(mondayOf(day))) continue;
    found.push({ at: localInstant(day.year, day.month, day.day, hour, minute, timeZone), key: keyFor(rules.frequency, day) });
  }
  return found;
}

function todayIn(now: Date, timeZone: string): Day {
  const local = zonedParts(now, timeZone);
  return { year: local.year, month: local.month, day: local.day };
}

/**
 * The pay-period key a scheduled payout is drafted for at `now`, or null when
 * none is due: the schedule is off, or the latest occurrence is not yet
 * reached or is older than the grace.
 */
export function dueScheduleKey(rules: PayoutRules, now: Date, timeZone: string): string | null {
  const latest = occurrencesAround(rules, todayIn(now, timeZone), timeZone, 15, 1)
    .filter((occurrence) => occurrence.at.getTime() <= now.getTime())
    .pop();
  if (!latest || now.getTime() - latest.at.getTime() > GRACE_MS) return null;
  return latest.key;
}

/** The next moment, after `now`, a payout is drafted, or null when none will be. */
export function nextPayoutAt(rules: PayoutRules, now: Date, timeZone: string): Date | null {
  if (rules.frequency === "off" || rules.hold) return null;
  const next = occurrencesAround(rules, todayIn(now, timeZone), timeZone, 1, 15).find(
    (occurrence) => occurrence.at.getTime() > now.getTime(),
  );
  return next?.at ?? null;
}
