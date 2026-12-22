import { Wallet, WalletEntryList, WalletEntryListQuery } from "@/contracts/mobile/rider/v1/wallet";
import { defineRoute } from "@/lib/api-core/registry";
import { afterTimeCursor, encodeTimeCursor } from "@/lib/api-core/shop/time-cursor";
import { connectDB } from "@/lib/db";
import { getSettings } from "@/models/settings.model";
import { RiderWalletEntry } from "@/models/rider-wallet-entry.model";
import { requireActiveRider } from "@/lib/delivery/rider-authz";
import { getRiderWallet } from "@/lib/delivery/wallet";
import { walletPeriods } from "@/lib/delivery/earnings";
import { periodBounds, resolveTimeZone } from "@/lib/delivery/periods";
import { riderPayoutView } from "@/lib/delivery/payout-view";
import { payoutBalance } from "@/lib/delivery/payouts";
import { RIDER_PAYOUT_STATUS, RiderPayout, type IRiderPayout } from "@/models/rider-payout.model";
import { RiderProfile, type IRiderPayoutOverride } from "@/models/rider-profile.model";
import { nextPayoutAt, resolvePayoutRules } from "@/lib/delivery/payout-schedule";
import { resolveBalanceFloor, walletStanding } from "@/lib/delivery/top-ups";
import { riderTopUpOffer } from "@/lib/payments/rider-top-up";

export const riderWalletRoute = defineRoute({
  id: "wallet.get",
  method: "GET",
  path: "/wallet",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:wallet", preset: "lenient" },
  demo: "default",
  output: Wallet,
  handler: async ({ session }) => {
    const rider = await requireActiveRider(session);
    await connectDB();
    const [wallet, settings, periods, profile, open, balance] = await Promise.all([
      getRiderWallet(rider.userId),
      getSettings(),
      walletPeriods(rider.userId),
      RiderProfile.findOne({ userId: rider.userId })
        .select("cashLimit minimumBalance payoutOverride")
        .lean<{ cashLimit?: number; minimumBalance?: number; payoutOverride?: IRiderPayoutOverride } | null>(),
      RiderPayout.findOne({ riderId: rider.userId, status: RIDER_PAYOUT_STATUS.REQUESTED })
        .sort({ createdAt: -1 })
        .lean<IRiderPayout | null>(),
      payoutBalance(rider.userId),
    ]);
    // The next scheduled payout, with this rider's own hold, minimum and frequency laid over the store's.
    const rules = resolvePayoutRules(settings.riderPay?.scheduledPayouts, profile?.payoutOverride);
    const timeZone = resolveTimeZone(settings.delivery?.timeZone);
    const nextAt = nextPayoutAt(rules, new Date(), timeZone);
    const currency = wallet.currency || settings.general.defaultCurrency;
    const standing = walletStanding({
      earnings: wallet.earnings,
      cashHeld: wallet.cashHeld,
      currency,
      floor: resolveBalanceFloor(profile?.minimumBalance, settings.riderPay?.wallet?.minimumBalance),
    });
    const topUps = riderTopUpOffer(settings);
    return {
      earnings: wallet.earnings,
      cashHeld: wallet.cashHeld,
      net: standing.balance,
      ...standing,
      ...(topUps ? { topUps } : {}),
      cashLimit: profile?.cashLimit ?? settings.delivery.cashLimit,
      currency,
      today: periods.today,
      thisWeek: periods.thisWeek,
      ...(open ? { openPayout: riderPayoutView(open) } : {}),
      payoutRequests: {
        enabled: Boolean(settings.riderPay?.payoutRequests?.enabled),
        minimum: settings.riderPay?.payoutRequests?.minimum ?? 0,
        available: balance.available,
      },
      ...(nextAt ? { nextPayout: { date: nextAt.toLocaleDateString("en-CA", { timeZone }), minimum: rules.minimum } } : {}),
      payoutAccountMethods: ["bank_transfer", "mobile_wallet"] as Array<"bank_transfer" | "mobile_wallet">,
    };
  },
});

export const riderWalletEntriesRoute = defineRoute({
  id: "wallet.entries.list",
  method: "GET",
  path: "/wallet/entries",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:wallet:entries", preset: "lenient" },
  demo: "default",
  input: WalletEntryListQuery,
  output: WalletEntryList,
  handler: async ({ session, input }) => {
    const rider = await requireActiveRider(session);
    await connectDB();
    const limit = input.limit || 20;
    const query: Record<string, unknown> = { riderId: rider.userId };
    if (input.type) query.type = input.type;
    // The statement's days are the store's own, both ends included.
    if (input.from || input.to) {
      const timeZone = resolveTimeZone((await getSettings()).delivery?.timeZone);
      const range: Record<string, Date> = {};
      if (input.from) range.$gte = periodBounds("day", input.from, timeZone).start;
      if (input.to) range.$lt = periodBounds("day", input.to, timeZone).end;
      query.createdAt = range;
    }
    if (input.cursor) Object.assign(query, afterTimeCursor(input.cursor));

    const rows = await RiderWalletEntry.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => ({
        id: String(row._id),
        type: row.type,
        amount: row.amount,
        currency: row.currency,
        earningsDelta: row.earningsDelta,
        cashHeldDelta: row.cashHeldDelta,
        jobId: row.jobId ? String(row.jobId) : undefined,
        handoverId: row.handoverId ? String(row.handoverId) : undefined,
        note: row.note,
        createdAt: new Date(row.createdAt).toISOString(),
      })),
      nextCursor: rows.length > limit ? encodeTimeCursor(page[page.length - 1]) : null,
    };
  },
});
