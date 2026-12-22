import { LIST_DEFAULT_LIMIT } from "@/contracts/mobile/shop/v1/common";
import {
  Loyalty,
  LoyaltyHistory,
  LoyaltyHistoryQuery,
  type LoyaltyEntry,
} from "@/contracts/mobile/shop/v1/loyalty";
import { defineRoute } from "@/lib/api-core/registry";
import { connectDB } from "@/lib/db";
import { loyaltyHistory, type LoyaltyHistoryRow } from "@/lib/loyalty/history";
import { loyaltyProfileId } from "@/lib/loyalty/redemption";
import { customerLoyaltyView } from "@/lib/loyalty/summary";
import { loyaltyProgramOn } from "@/lib/loyalty/program";
import { toMoney } from "../money";
import { afterTimeCursor, encodeTimeCursor } from "../time-cursor";

/** What a row of the ledger was, in the words of the website's list (/account/points). */
const ENTRY_KINDS: Record<LoyaltyHistoryRow["kind"], string> = {
  order_pending: "earned_pending",
  order_release: "released",
  order_reverse: "taken_back",
  referral: "referral",
  adjustment: "adjusted",
  opening: "carried_over",
  redemption: "spent",
  redemption_release: "given_back",
  redemption_restore: "restored",
  expiry: "expired",
};

/** A ledger row as the contract sends it — never the admin's reason for a manual change. */
export function toLoyaltyEntry(row: LoyaltyHistoryRow): LoyaltyEntry {
  return {
    id: row.id,
    kind: ENTRY_KINDS[row.kind] ?? "adjusted",
    points: row.points,
    state: row.state,
    createdAt: new Date(row.createdAt).toISOString(),
    ...(row.orderNumber ? { orderNumber: row.orderNumber } : {}),
  };
}

/**
 * GET /me/loyalty: what the shopper can spend, what waits, what they owe and
 * the store's rules — the website's own reader (`customerLoyaltyView`), so the
 * app and the checkout agree about the balance.
 */
export const myLoyaltyRoute = defineRoute({
  id: "me.loyalty.get",
  method: "GET",
  path: "/me/loyalty",
  auth: "user",
  cache: { kind: "private" },
  etag: true,
  output: Loyalty,
  handler: async ({ session }) => {
    await connectDB();
    const view = await customerLoyaltyView(session.user.id, { history: 0 });
    return {
      enabled: view.enabled,
      tier: view.balances.tier,
      available: view.balances.available,
      pending: view.balances.pending,
      debt: view.balances.debt,
      tierPoints: view.balances.tierPoints,
      nextTier: view.tier.next,
      tierWindowMonths: view.tier.windowMonths,
      earnBonusPercent: view.tier.bonusPercent,
      expiring: view.expiry.upcoming[0]
        ? {
            points: view.expiry.upcoming[0].points,
            expiresAt: new Date(view.expiry.upcoming[0].expiresAt).toISOString(),
          }
        : null,
      rules: {
        redeemEnabled: view.rules.enabled,
        pointValue: toMoney(view.rules.pointValue, view.currency),
        maxPercent: view.rules.maxPercent,
        minPoints: view.rules.minPoints,
        spendPerPoint: toMoney(view.rules.spendPerPoint, view.currency),
      },
    };
  },
});

/**
 * GET /me/loyalty/history: what moved the points, newest first, from the
 * website's reader (`loyaltyHistory`). Empty while the store has loyalty
 * switched off.
 */
export const myLoyaltyHistoryRoute = defineRoute({
  id: "me.loyalty.history",
  method: "GET",
  path: "/me/loyalty/history",
  auth: "user",
  cache: { kind: "private" },
  etag: true,
  input: LoyaltyHistoryQuery,
  output: LoyaltyHistory,
  handler: async ({ input, session }) => {
    const limit = input.limit ?? LIST_DEFAULT_LIMIT;
    await connectDB();
    const profileId = (await loyaltyProgramOn()) ? await loyaltyProfileId(session.user.id) : null;
    if (!profileId) return { items: [], nextCursor: null };
    const rows = await loyaltyHistory(profileId, {
      limit: limit + 1,
      after: input.cursor ? afterTimeCursor(input.cursor) : undefined,
    });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map(toLoyaltyEntry),
      nextCursor:
        rows.length > limit && last ? encodeTimeCursor({ createdAt: last.createdAt, _id: last.id }) : null,
    };
  },
});
