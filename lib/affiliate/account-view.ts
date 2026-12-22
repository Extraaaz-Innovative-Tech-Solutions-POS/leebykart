/**
 * What the approved affiliate page works out from facts it already holds:
 * which setup steps are left, when the next payout is and where the affiliate
 * stands against it. Plain functions so each rule has one place and a test;
 * no server-only import, because the page is a client component.
 */
import type { AffiliatePayoutMethod } from "@/lib/affiliate/payout-methods";
import { sanitizeAffiliateRedirectPath } from "@/lib/affiliate/redirect-guard";
import { formatCurrency } from "@/lib/intl/money";

export type AffiliateTaxStatus = "not_submitted" | "submitted" | "verified" | "rejected";

export type AffiliateTaxFormType = "bd_tin" | "bd_nid" | "us_w9" | "intl_w8ben";

/** The form types a country implies — Bangladesh offers a choice, the US has its own, everyone else gets one. */
export function taxFormTypesFor(country: string): AffiliateTaxFormType[] {
  const upper = country.trim().toUpperCase();
  if (upper === "BD") return ["bd_tin", "bd_nid"];
  if (upper === "US") return ["us_w9"];
  return ["intl_w8ben"];
}

export type SetupItemKey = "method" | "tax";

/**
 * `waiting`: handed in, the next move is not the affiliate's (a tax form under
 * review) or is a click in an email (a payout method not yet confirmed).
 */
export type SetupItemState = "done" | "todo" | "waiting" | "rejected";

export interface SetupItem {
  key: SetupItemKey;
  state: SetupItemState;
  /** There is something for the affiliate to do about it. */
  needsAction: boolean;
}

export interface AffiliateSetup {
  items: SetupItem[];
  done: number;
  total: number;
  /** Items the affiliate must act on — the count shown on the Payouts tab. */
  open: number;
  /** Everything a payout needs besides money is in place. */
  complete: boolean;
}

/**
 * A payout is only drafted for an affiliate with a confirmed method and, when
 * the store asks for it, verified tax information (lib/affiliate/payouts.ts).
 * Tax is a step only while the store requires it.
 */
export function affiliateSetup(input: {
  payoutMethod: AffiliatePayoutMethod | null;
  /** A method change whose emailed link has not been opened yet. */
  payoutChangePending: boolean;
  requireTaxInfo: boolean;
  taxStatus: AffiliateTaxStatus;
}): AffiliateSetup {
  const items: SetupItem[] = [];

  const methodState: SetupItemState = input.payoutMethod
    ? "done"
    : input.payoutChangePending
      ? "waiting"
      : "todo";
  items.push({ key: "method", state: methodState, needsAction: methodState !== "done" });

  if (input.requireTaxInfo) {
    const taxState: SetupItemState =
      input.taxStatus === "verified"
        ? "done"
        : input.taxStatus === "submitted"
          ? "waiting"
          : input.taxStatus === "rejected"
            ? "rejected"
            : "todo";
    // Under review is ours to finish, not theirs.
    items.push({
      key: "tax",
      state: taxState,
      needsAction: taxState === "todo" || taxState === "rejected",
    });
  }

  const done = items.filter((item) => item.state === "done").length;
  return {
    items,
    done,
    total: items.length,
    open: items.filter((item) => item.needsAction).length,
    complete: done === items.length,
  };
}

/**
 * The next day payouts are drafted: `dayOfMonth` this month while it has not
 * passed, otherwise next month's. The payout run counts its days in UTC
 * (`latestAffiliatePayoutDay`), so this does too, and the date is returned at
 * UTC midnight — format it with `timeZone: "UTC"` or it can slip a day.
 */
export function nextPayoutDate(dayOfMonth: number, now: Date = new Date()): Date {
  // Settings keep 1-28, so no month is ever short of the day.
  const day = Math.min(28, Math.max(1, Math.trunc(dayOfMonth) || 1));
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return now.getUTCDate() <= day
    ? new Date(Date.UTC(year, month, day))
    : new Date(Date.UTC(year, month + 1, day));
}

export type PayoutOutlook =
  /** A payout is already drawn up or on its way; the money in Approved is in it. */
  | { kind: "in_progress"; amount: number; currency: string }
  /** Earning, but short of the minimum, so the next run would skip them. */
  | { kind: "below_minimum"; date: Date; approved: number; minimum: number; remaining: number }
  /** Approved money, setup done: the next run pays them. */
  | { kind: "scheduled"; date: Date; method: AffiliatePayoutMethod }
  /** Nothing to pay yet, or setup still to finish; `minimum` is 0 once they are past it. */
  | { kind: "upcoming"; date: Date; minimum: number };

/**
 * Where the affiliate stands against the next payout run, in the order the
 * run itself would stop them: a payout already open, then too little approved,
 * then setup not done. A first-day affiliate with nothing approved is not
 * "0% of the way" anywhere — that reads as `upcoming`, the quiet line.
 */
export function payoutOutlook(input: {
  approved: number;
  /** The store's minimum payout in this currency; 0 when it sets none. */
  minimum: number;
  setupComplete: boolean;
  payoutMethod: AffiliatePayoutMethod | null;
  payoutDayOfMonth: number;
  /** A draft or processing payout, if one exists. */
  openPayout?: { amount: number; currency: string } | null;
  now?: Date;
}): PayoutOutlook {
  if (input.openPayout) {
    return { kind: "in_progress", amount: input.openPayout.amount, currency: input.openPayout.currency };
  }

  const date = nextPayoutDate(input.payoutDayOfMonth, input.now);
  const minimum = Math.max(0, input.minimum);

  if (input.approved > 0 && minimum > 0 && input.approved < minimum) {
    return {
      kind: "below_minimum",
      date,
      approved: input.approved,
      minimum,
      remaining: minimum - input.approved,
    };
  }
  if (input.approved > 0 && input.setupComplete && input.payoutMethod) {
    return { kind: "scheduled", date, method: input.payoutMethod };
  }
  return { kind: "upcoming", date, minimum: input.approved >= minimum ? 0 : minimum };
}

/** `•••• 8821` — the end of an identifier, for showing which one without showing it. */
export function maskedTail(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  if (!text) return "";
  return text.length > 4 ? `•••• ${text.slice(-4)}` : "••••";
}

/**
 * A figure the store set, as a person would say it: `$25`, not `$25.00`, but
 * `$25.50` when it has cents. Earnings are always shown exact; this is for
 * policy such as the minimum payout.
 */
export function formatPolicyAmount(amount: number, currency: string, locale: string): string {
  return formatCurrency(
    amount,
    currency,
    locale,
    Number.isInteger(amount) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : undefined,
  );
}

export type AffiliateLinkTarget =
  | { kind: "empty" }
  | { kind: "path"; path: string }
  /** Typed or pasted, but not a page the store can send a visitor to. */
  | { kind: "invalid" };

/**
 * The store page a typed path or a pasted link means, for `/r/CODE?to=`. A
 * full link on this store's own origin is cut down to its path (the field says
 * "or paste a full link"); a link to anywhere else is refused, as is anything
 * the redirect guard would send home instead.
 */
export function affiliateLinkTarget(input: string, origin: string): AffiliateLinkTarget {
  const text = input.trim();
  if (!text) return { kind: "empty" };

  let path = text;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith("//")) {
    try {
      const url = new URL(text.startsWith("//") ? `https:${text}` : text);
      if (url.origin !== origin) return { kind: "invalid" };
      path = `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return { kind: "invalid" };
    }
  } else if (!text.startsWith("/")) {
    path = `/${text}`;
  }

  const safe = sanitizeAffiliateRedirectPath(path);
  return safe ? { kind: "path", path: safe } : { kind: "invalid" };
}
