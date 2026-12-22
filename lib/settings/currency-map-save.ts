import { ValidationError } from "@/lib/api/errors";
import { isPlainObject } from "@/lib/utils";

/**
 * Settings stored as a Mongoose Map, written whole.
 *
 * The settings save walks a section down to its leaves and `settings.set()`s
 * each one by dot path. For a Map that is wrong twice over: `settings.set()` of
 * `…maxByCurrency.USD` is silently ignored, whether the Map is empty, holds
 * other currencies, or does not exist yet — so `{ USD: 25 }` was never stored —
 * and a currency removed from the form is simply never mentioned, so it could
 * not be removed at all. The form sends the whole map, so the whole map is what
 * is stored.
 *
 * Every Map-typed setting the admin edits belongs here. A new one left out
 * saves nothing and says nothing.
 */
export const WHOLE_VALUE_SETTINGS_PATHS = new Set([
  "orders.commission.minWithdrawalByCurrency",
  "referral.friendDiscount.maxByCurrency",
  "referral.friendDiscount.minOrderByCurrency",
  "referral.rewardByCurrency",
  "affiliate.perOrderCapByCurrency",
  "affiliate.minPayoutByCurrency",
]);

export function flattenToDotPaths(
  basePath: string,
  value: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  const walk = (prefix: string, current: unknown) => {
    if (WHOLE_VALUE_SETTINGS_PATHS.has(prefix)) {
      out[prefix] = current;
      return;
    }
    if (isPlainObject(current)) {
      for (const [k, v] of Object.entries(current)) {
        walk(`${prefix}.${k}`, v);
      }
      return;
    }
    out[prefix] = current;
  };

  for (const [k, v] of Object.entries(value)) {
    walk(`${basePath}.${k}`, v);
  }

  return out;
}

/**
 * An amount per currency, as the form sends it: `{ USD: 25 }`. Written whole,
 * so what is refused here would otherwise be stored as sent — a bad code could
 * never be matched to an order and a negative amount would reach a coupon.
 * Absent or `null` means nothing set.
 */
export function assertCurrencyAmountMap(value: unknown, label: string): void {
  if (value === undefined || value === null) return;
  if (!isPlainObject(value)) {
    throw new ValidationError(`${label} must be an amount per currency`);
  }
  for (const [code, amount] of Object.entries(value)) {
    if (!/^[A-Z]{3}$/.test(code)) {
      throw new ValidationError(`"${code}" is not a currency code`);
    }
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
      throw new ValidationError(`${label} for ${code} must be a number of 0 or more`);
    }
  }
}
