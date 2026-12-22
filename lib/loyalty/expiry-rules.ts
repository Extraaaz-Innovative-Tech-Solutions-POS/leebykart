/**
 * When loyalty points expire, with no database in sight.
 *
 * Deliberately free of `server-only`, like lib/loyalty/redeem.ts: the account
 * page words "your points expire after a year" from the same rule the sweep
 * applies.
 *
 * Expiry is per lot — each time points became spendable — and counted from the
 * day they did: a lot granted on 1 March with a 365-day rule ends a year later,
 * whatever the customer did in between. It is off until the store turns it on,
 * and turning it on touches only points granted afterwards: a balance that was
 * there first (the opening lot) and the lots granted before keep no end date.
 */

export const DEFAULT_LOYALTY_EXPIRY_DAYS = 365;
export const MIN_LOYALTY_EXPIRY_DAYS = 1;
export const MAX_LOYALTY_EXPIRY_DAYS = 3650;

/** How long before a lot ends its owner is told, in days; 0 for no reminder. */
export const DEFAULT_LOYALTY_EXPIRY_REMINDER_DAYS = 30;
export const MAX_LOYALTY_EXPIRY_REMINDER_DAYS = 365;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The store settings the rule reads — `orders` in the settings document. */
export interface LoyaltyExpirySettingsLike {
  loyaltyExpiryEnabled?: boolean | null;
  loyaltyExpiryDays?: number | null;
  loyaltyExpiryReminderDays?: number | null;
}

export interface LoyaltyExpiryPolicy {
  /** Whether points granted from now on end after `days`. */
  enabled: boolean;
  /** How long a lot lasts, from the day it was granted. */
  days: number;
  /** How long before the end the owner is told; 0 for never. */
  reminderDays: number;
}

const whole = (value: unknown, fallback: number, min: number, max: number): number => {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
};

/** The store's rule, with a default for anything missing or unusable. */
export function loyaltyExpiryPolicy(
  orders: LoyaltyExpirySettingsLike | null | undefined,
): LoyaltyExpiryPolicy {
  const days = whole(
    orders?.loyaltyExpiryDays,
    DEFAULT_LOYALTY_EXPIRY_DAYS,
    MIN_LOYALTY_EXPIRY_DAYS,
    MAX_LOYALTY_EXPIRY_DAYS,
  );
  return {
    enabled: orders?.loyaltyExpiryEnabled === true,
    days,
    // A reminder at or after the end is no reminder.
    reminderDays: Math.min(
      days - 1,
      whole(
        orders?.loyaltyExpiryReminderDays,
        DEFAULT_LOYALTY_EXPIRY_REMINDER_DAYS,
        0,
        MAX_LOYALTY_EXPIRY_REMINDER_DAYS,
      ),
    ),
  };
}

/** When points granted at `grantedAt` end, or undefined when they never do. */
export function lotExpiresAt(policy: LoyaltyExpiryPolicy, grantedAt: Date): Date | undefined {
  if (!policy.enabled) return undefined;
  return new Date(grantedAt.getTime() + policy.days * DAY_MS);
}

/** The first moment a lot ending at `expiresAt` is close enough to be reminded of. */
export function reminderStartsAt(policy: LoyaltyExpiryPolicy, expiresAt: Date): Date | null {
  if (policy.reminderDays <= 0) return null;
  return new Date(expiresAt.getTime() - policy.reminderDays * DAY_MS);
}
