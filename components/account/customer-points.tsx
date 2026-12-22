"use client";

import { useLocale, useTranslations } from "next-intl";
import Link from "@/components/language/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useSuspenseResource } from "@/hooks/use-suspense-resource";
import { formatCurrency } from "@/lib/intl/money";
import { resolveCurrency } from "@/lib/intl/currencies";
import { LOYALTY_CLASSES } from "@/lib/theme-colors/status";
import { pointsToAmount } from "@/lib/loyalty/redeem";
import type { CustomerLoyaltyView } from "@/lib/loyalty/summary";

type HistoryRow = CustomerLoyaltyView["history"][number] & { createdAt: string };
/** An order whose points are waiting; over the wire its date is text. */
type WaitingOrder = Omit<CustomerLoyaltyView["waitingOrders"]["orders"][number], "releasesOn"> & {
  releasesOn?: string;
};

/** An expiry within this many days is worth a warning colour, not just a line. */
const SOON_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How far along the way to the next level a customer is, from 0 to 1. */
function progressToNext(tier: CustomerLoyaltyView["tier"]): number {
  if (!tier.next) return 1;
  const floor = tier.tier === "bronze" ? 0 : tier.thresholds[tier.tier];
  const ceiling = tier.thresholds[tier.next.tier as "silver" | "gold" | "platinum"];
  if (ceiling <= floor) return 1;
  return Math.min(1, Math.max(0, (tier.points - floor) / (ceiling - floor)));
}

function money(amount: number, currencyCode: string) {
  const currency = resolveCurrency(String(currencyCode || "").toUpperCase() || "USD");
  return formatCurrency(Number(amount || 0), currency.code, currency.locale);
}

/**
 * The shopper's loyalty points: what they can spend, what is waiting to be
 * released, what the store lets points pay for, and one quiet list of what
 * added to them or took from them. The same figures the checkout works from.
 *
 * Suspends until the first answer — render it inside `<ClientSuspense>`. A
 * failed read shows the empty state.
 */
export function CustomerPoints() {
  const t = useTranslations();
  const tr = useFallbackTranslator(t);
  const locale = useLocale();
  const { data } = useSuspenseResource<CustomerLoyaltyView>("/api/user/loyalty");

  const count = (value: number) => Math.abs(value).toLocaleString(locale);
  const date = (value: string | Date) =>
    new Date(value).toLocaleDateString(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });

  if (!data?.enabled) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          {tr("account.pointsOff", "Points aren't available right now.")}
        </CardContent>
      </Card>
    );
  }

  const { balances, rules, currency, tier, expiry } = data;
  const history = data.history as HistoryRow[];
  const waiting = data.waitingOrders ?? { orders: [], more: 0 };
  const waitingOrders = waiting.orders as WaitingOrder[];
  const onePoint = money(pointsToAmount(1, rules, currency), currency);
  const tierName = (name: string) =>
    t.has(`customerProfile.${name}`) ? t(`customerProfile.${name}` as never) : name;
  const nextExpiry = expiry.upcoming[0];
  // The server's "now" is the render's: a lot ending within a month is flagged.
  const expiresSoon =
    nextExpiry !== undefined &&
    new Date(nextExpiry.expiresAt).getTime() - new Date().getTime() < SOON_DAYS * DAY_MS;

  /** Why an order's points are still waiting, and until when. */
  const waitingReason = (order: WaitingOrder) => {
    switch (order.state) {
      case "delivery":
        return tr("account.pointsWaitingDelivery", "Waiting for delivery");
      case "window":
        return tr("account.pointsWaitingWindow", "Ready to spend from {date}", {
          date: order.releasesOn ? date(order.releasesOn) : "",
        });
      case "payment":
        return tr("account.pointsWaitingPayment", "Waiting for the payment to clear");
      default:
        return tr("account.pointsWaitingSoon", "Being released now");
    }
  };

  const describe = (row: HistoryRow) => {
    switch (row.kind) {
      case "order_pending":
        return tr(
          "account.pointsEarnedPending",
          "Earned on an order, yours to spend after delivery and the return window",
        );
      case "order_release":
        return tr("account.pointsReleased", "Ready to spend");
      case "order_reverse":
        return tr("account.pointsTakenBack", "Taken back for a refund");
      case "referral":
        return tr("account.pointsReferral", "Referral reward");
      case "redemption":
        return tr("account.pointsSpent", "Spent on an order");
      case "redemption_release":
        return tr("account.pointsGivenBack", "Given back: the order wasn't paid");
      case "redemption_restore":
        return tr("account.pointsRestored", "Given back with a refund");
      case "opening":
        return tr("account.pointsOpening", "Your balance, carried over");
      case "expiry":
        return tr("account.pointsExpired", "Expired: not used in time");
      default:
        return tr("account.pointsAdjusted", "Adjusted by the store");
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardContent className="space-y-1">
            <p className="text-sm text-muted-foreground">
              {tr("account.pointsAvailable", "Available to spend")}
            </p>
            <p className="text-2xl font-semibold">{count(balances.available)}</p>
            {rules.enabled ? (
              <p className="text-sm text-muted-foreground">
                {tr("account.pointsWorth", "Each point takes {amount} off an order.", {
                  amount: onePoint,
                })}
              </p>
            ) : null}
          </CardContent>
        </Card>
        {balances.pending > 0 ? (
          <Card>
            <CardContent className="space-y-1">
              <p className="text-sm text-muted-foreground">
                {tr("account.pointsWaiting", "Waiting to be released")}
              </p>
              <p className="text-2xl font-semibold">{count(balances.pending)}</p>
              <p className="text-sm text-muted-foreground">
                {tr(
                  "account.pointsWaitingHint",
                  "They're yours to spend after delivery and the return window.",
                )}
              </p>
              {waitingOrders.length > 0 ? (
                <ul className="!mt-3 divide-y divide-border/60 text-sm">
                  {waitingOrders.map((order) => (
                    <li key={order.orderId} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <Link
                          href={`/account/orders/${order.orderId}`}
                          className="font-medium hover:underline"
                        >
                          {tr("account.pointsWaitingOrder", "Order #{number}", {
                            number: order.orderNumber,
                          })}
                        </Link>
                        <p className="text-muted-foreground">{waitingReason(order)}</p>
                      </div>
                      <span className="shrink-0 tabular-nums">+{count(order.points)}</span>
                    </li>
                  ))}
                  {waiting.more > 0 ? (
                    <li className="py-2 text-muted-foreground">
                      {tr("account.pointsWaitingMore", "and {count} more orders", {
                        count: waiting.more,
                      })}
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </CardContent>
          </Card>
        ) : null}
      </div>

      {balances.debt > 0 ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          {tr(
            "account.pointsOwed",
            "You owe {points} points. A refund took back points you had already spent. Your next points pay that off first, and you can't spend points until then.",
            { points: count(balances.debt) },
          )}
        </p>
      ) : null}

      {nextExpiry ? (
        <div
          className={`space-y-1 rounded-md border px-4 py-3 text-sm ${
            expiresSoon
              ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
              : "bg-muted/40 text-muted-foreground"
          }`}
        >
          <p>
            {tr("account.pointsExpiring", "{points} points expire on {date}.", {
              points: count(nextExpiry.points),
              date: date(nextExpiry.expiresAt),
            })}
          </p>
          {expiry.upcoming.slice(1).map((later) => (
            <p key={String(later.expiresAt)}>
              {tr("account.pointsExpiringMore", "Then {points} on {date}.", {
                points: count(later.points),
                date: date(later.expiresAt),
              })}
            </p>
          ))}
        </div>
      ) : null}

      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <p className="text-sm text-muted-foreground">
                {tr("account.pointsTierTitle", "Your level")}
              </p>
              <Badge variant="outline" className={LOYALTY_CLASSES[tier.tier]}>
                {tierName(tier.tier)}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              {tier.next
                ? tr("account.pointsTierNext", "{points} more points to reach {tier}.", {
                    points: count(tier.next.pointsNeeded),
                    tier: tierName(tier.next.tier),
                  })
                : tr("account.pointsTierTop", "You're at the top level.")}
            </p>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressToNext(tier) * 100)}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${Math.round(progressToNext(tier) * 100)}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {tr(
              "account.pointsTierWindow",
              "Counted from the points you earned in the last {months} months.",
              { months: tier.windowMonths },
            )}
            {tier.bonusPercent > 0
              ? ` ${tr("account.pointsTierBonus", "Your level earns {percent}% more points on every order.", {
                  percent: tier.bonusPercent,
                })}`
              : ""}
          </p>
        </CardContent>
      </Card>

      <div className="space-y-1 text-sm text-muted-foreground">
        <p>
          {tr("account.pointsEarnRule", "You earn 1 point for every {amount} you spend.", {
            amount: money(rules.spendPerPoint, currency),
          })}
        </p>
        {rules.enabled ? (
          <p>
            {tr(
              "account.pointsSpendRule",
              "At checkout, points can pay for up to {percent}% of an order's items.",
              { percent: rules.maxPercent },
            )}
            {rules.minPoints > 0
              ? ` ${tr("account.pointsMinimum", "You need at least {points} points to use them.", {
                  points: rules.minPoints.toLocaleString(locale),
                })}`
              : ""}
          </p>
        ) : null}
        {expiry.enabled ? (
          <p>
            {tr("account.pointsExpiryRule", "Points expire {days} days after you earn them.", {
              days: expiry.days,
            })}
          </p>
        ) : null}
      </div>

      {history.length > 0 ? (
        <Card className="gap-0 overflow-hidden py-0">
          <CardContent className="divide-y p-0">
            {history.map((row) => {
              const incoming = row.points >= 0;
              return (
                <div
                  key={row.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate">{describe(row)}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {date(row.createdAt)}
                      {row.orderNumber
                        ? ` · ${tr("account.pointsOrder", "Order {number}", {
                            number: row.orderNumber,
                          })}`
                        : ""}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 font-medium ${
                      incoming && row.state === "available"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-muted-foreground"
                    }`}
                  >
                    {incoming ? "+" : "−"}
                    {count(row.points)}
                  </span>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
