import "server-only";
import { Types, type ClientSession } from "mongoose";
// Direct model imports, not the `@/models` barrel: the barrel pulls in every
// model in the app (see `lib/finance/post-events.ts`'s own comment on this),
// and `lib/rewards/order-rewards.ts` — which every order-paid/refund-changed
// call site in the app imports — now reaches this file on every request.
import { Affiliate } from "@/models/affiliate.model";
import { Order } from "@/models/order.model";
import { Product } from "@/models/product.model";
import { StaffProfile } from "@/models/staff-profile.model";
import { Vendor } from "@/models/vendor.model";
import { getSettingsLean } from "@/models/settings.model";
import {
  AffiliateCommission,
  AFFILIATE_COMMISSION_STATUS,
  AFFILIATE_COMMISSION_REJECTED_REASON,
  type AffiliateCommissionRejectedReason,
  type IAffiliateCommission,
} from "@/models/affiliate-commission.model";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { ValidationError } from "@/lib/api/errors";
import { touchVendorFinance as touchAffiliateFinance } from "@/lib/finance/operations";
import { effectiveVendorAffiliateRate, type VendorAffiliateSettings } from "@/lib/affiliate/vendor-extra";
import { getDefaultVendorIds } from "@/lib/finance/post-events";
import { LEDGER_BOOK, type LedgerBook } from "@/lib/finance/accounts";
import { isPlatformSettled, type PaymentCustodyOrder } from "@/lib/payments/payment-custody";
import type { CodCustodySubOrder } from "@/lib/payments/cod-collection";
import { quantizeToCurrency, roundMoney } from "@/lib/intl/money";
import {
  afterFinanceCommit,
  financeQuery,
  financeSession,
  financeTransaction,
  inFinanceSession,
} from "@/lib/finance/transaction";
import { rewardableAmount, type RewardableOrderLike } from "@/lib/rewards/rewardable-amount";
import { refundedMerchandise } from "@/lib/rewards/refunded-merchandise";
import {
  isRewardHoldOver,
  estimatedRewardHoldUntil,
  REWARD_RECHECK_IDLE_MS,
  type RewardHoldOrderLike,
} from "@/lib/rewards/hold";
import {
  affiliateCommissionApprovedPostings,
  affiliateCommissionVendorApprovedPostings,
  affiliateCommissionPostingKey,
} from "@/lib/finance/postings";
import {
  postAffiliateCommissionApproved,
  postAffiliateCommissionAdjustments,
} from "@/lib/finance/post-events";
import {
  computeConsignmentCommission,
  computeConsignmentVendorCommission,
  computeSyncTarget,
  splitPerOrderCap,
  type RateAffiliateLike,
} from "@/lib/affiliate/commission-rate";

/**
 * The affiliate commission engine (P1-2): `createAffiliateCommissions` on a
 * paid order, `syncAffiliateCommissions` on a refund change, and
 * `approveDueCommissions` once the reward hold has passed. See
 * `lib/affiliate/commission-rate.ts` for the pure rate/cap/refund arithmetic
 * this orchestrates.
 */

const ORDER_CREATE_PROJECTION =
  "_id currency createdAt paymentStatus paymentMethod channel stripePaymentIntentId paymentCustody attribution subOrders._id subOrders.vendorId subOrders.status subOrders.subtotal subOrders.commission subOrders.codCollectedBy subOrders.fulfillment subOrders.items.productId subOrders.items.price subOrders.items.quantity subOrders.items.lineDiscount subOrders.items.couponDiscount";

/** The fields `isRewardHoldOver` / `estimatedRewardHoldUntil` read. */
const HOLD_ORDER_PROJECTION =
  "createdAt status paymentStatus paymentMethod channel stripePaymentIntentId paymentCustody preorderOutstandingAmount preorderBalancePaidAt returnTerms items.vendorId items.returnWindowDays subOrders._id subOrders.vendorId subOrders.status subOrders.deliveredAt subOrders.paymentStatus subOrders.codCollectedBy subOrders.fulfillment";

type OrderForCreate = {
  _id: Types.ObjectId;
  currency?: string;
  createdAt?: Date;
  paymentStatus?: string;
  paymentMethod?: string | null;
  channel?: string | null;
  stripePaymentIntentId?: string | null;
  paymentCustody?: string | null;
  attribution?: {
    affiliateId?: Types.ObjectId;
    rejectedReason?: string;
  };
  subOrders?: Array<{
    _id: Types.ObjectId;
    vendorId: Types.ObjectId;
    status?: string;
    subtotal?: number;
    commission?: number;
    codCollectedBy?: string | null;
    fulfillment?: { method?: string } | null;
    items?: Array<{
      productId?: Types.ObjectId;
      price?: number;
      quantity?: number;
      lineDiscount?: { amount?: number } | null;
      couponDiscount?: number | null;
    }>;
  }>;
};

/** Run `work` joined to `session` when given, else the ambient finance
 * transaction when one is already open, else a fresh one of its own — the
 * same shape `commission-invoices.ts` uses for a function that may be called
 * either from inside an existing money transaction or on its own. */
async function withCommissionTransaction<T>(
  label: string,
  session: ClientSession | undefined,
  work: () => Promise<T>,
): Promise<T> {
  if (session) return inFinanceSession(session, work);
  if (financeSession()) return work();
  return financeTransaction(label, work);
}

/** Every vendor (by this order's non-cancelled consignments) the affiliate's
 * own user owns or is an active staff member of. */
async function insiderVendorIdsForUser(
  userId: unknown,
  vendorIds: string[],
): Promise<Set<string>> {
  if (vendorIds.length === 0) return new Set();
  const [owned, staffed] = await Promise.all([
    financeQuery(Vendor.find({ _id: { $in: vendorIds }, userId }))
      .select("_id")
      .lean<Array<{ _id: Types.ObjectId }>>(),
    financeQuery(
      StaffProfile.find({ userId, isActive: true, vendorIds: { $in: vendorIds } }),
    )
      .select("vendorIds")
      .lean<Array<{ vendorIds?: Types.ObjectId[] }>>(),
  ]);
  const result = new Set<string>(owned.map((vendor) => String(vendor._id)));
  for (const profile of staffed) {
    for (const id of profile.vendorIds || []) result.add(String(id));
  }
  return result;
}

/** One line item's product, as both the platform rate and the vendor rate need it. */
type ProductMeta = { category: string | null; collectionIds: string[] };

/**
 * Every line item's product, reduced to what the two rate calculations need:
 * its category (the platform rate's own lookup) and its collection ids (the
 * vendor rate's — `effectiveVendorAffiliateRate`'s `collectionOverrides`).
 * One query for both, batched across every consignment on the order, the
 * same shape `categoryByProductIdFor` used before P3-2 needed the second
 * field too.
 */
async function productMetaByIdFor(
  subOrders: ReadonlyArray<{ items?: Array<{ productId?: unknown }> }>,
): Promise<Map<string, ProductMeta>> {
  const ids = new Set<string>();
  for (const sub of subOrders) {
    for (const item of sub.items || []) {
      if (item.productId) ids.add(String(item.productId));
    }
  }
  if (ids.size === 0) return new Map();
  const products = await financeQuery(Product.find({ _id: { $in: [...ids] } }))
    .select("category collectionIds")
    .lean<Array<{ _id: Types.ObjectId; category?: Types.ObjectId; collectionIds?: Types.ObjectId[] }>>();
  return new Map(
    products.map((product) => [
      String(product._id),
      {
        category: product.category ? String(product.category) : null,
        collectionIds: (product.collectionIds || []).map(String),
      },
    ]),
  );
}

/**
 * Every non-house vendor on this order's own `affiliate` settings (P3-1),
 * batched the same way `insiderVendorIdsForUser` batches its own vendor
 * read. The house vendor is deliberately never looked up here — see the
 * `isOwn` guard in `createAffiliateCommissionsWork`, which skips the vendor
 * rate entirely for it rather than relying on a house vendor simply never
 * having opted in.
 */
async function vendorAffiliateByVendorIdFor(
  vendorIds: string[],
): Promise<Map<string, { affiliate?: VendorAffiliateSettings | null }>> {
  if (vendorIds.length === 0) return new Map();
  const vendors = await financeQuery(Vendor.find({ _id: { $in: vendorIds } }))
    .select("affiliate")
    .lean<Array<{ _id: Types.ObjectId; affiliate?: VendorAffiliateSettings | null }>>();
  return new Map(vendors.map((vendor) => [String(vendor._id), vendor]));
}

/**
 * One row per consignment of a paid, affiliate-attributed order — called from
 * `onOrderPaid`. Only when the order's attribution names an affiliate with no
 * `rejectedReason`; a suspended (or otherwise not-approved) affiliate still
 * gets its rows, each created straight into `rejected`, so the row exists for
 * the dashboard and nothing double-creates it once the affiliate is later
 * reinstated. Idempotent on `key` (`orderId:subOrderId`).
 */
export async function createAffiliateCommissions(orderId: string): Promise<number> {
  return withCommissionTransaction("affiliate:create-commissions", undefined, () =>
    createAffiliateCommissionsWork(orderId),
  );
}

async function createAffiliateCommissionsWork(orderId: string): Promise<number> {
  const order = await financeQuery(Order.findById(orderId))
    .select(ORDER_CREATE_PROJECTION)
    .lean<OrderForCreate | null>();
  if (!order?.attribution?.affiliateId) return 0;
  if (order.attribution.rejectedReason) return 0;
  if (!["paid", "partially_refunded", "refunded"].includes(order.paymentStatus ?? "")) return 0;

  const affiliate = await financeQuery(Affiliate.findById(order.attribution.affiliateId))
    .select("userId status customRate group")
    .lean<{ _id: Types.ObjectId; userId: Types.ObjectId; status: string; customRate?: number | null; group?: string } | null>();
  if (!affiliate) return 0;

  const liveSubOrders = (order.subOrders || []).filter(
    (sub) => sub && sub.status !== "cancelled",
  );
  if (liveSubOrders.length === 0) return 0;

  // Idempotent re-entry: if any row for this order already exists, every row
  // that would be created already was (they are all created together).
  const already = await financeQuery(
    AffiliateCommission.countDocuments({ orderId: order._id }),
  );
  if (already > 0) return 0;

  const settings = await getAffiliateSettings();
  if (!settings.enabled) return 0;
  const currency = (order.currency || "USD").toUpperCase();
  const defaultVendorIds = await getDefaultVendorIds();
  const vendorIds = [...new Set(liveSubOrders.map((sub) => String(sub.vendorId)))];
  const insiderVendorIds = await insiderVendorIdsForUser(affiliate.userId, vendorIds);
  const productMetaById = await productMetaByIdFor(liveSubOrders);
  const categoryByProductId = new Map(
    [...productMetaById].map(([id, meta]) => [id, meta.category]),
  );
  // Skipped entirely (no query) when the admin's own kill switch is off —
  // P3-1's own review pass flagged this as the one thing every caller of
  // `effectiveVendorAffiliateRate` must check for itself, since the function
  // deliberately takes no settings argument. A vendor's stored `affiliate`
  // settings are never touched by this switch, so without this guard a
  // vendor who opted in while it was on would keep earning the vendor-funded
  // share forever after an admin turned the whole feature off.
  const vendorAffiliateByVendorId = settings.vendorExtra.enabled
    ? await vendorAffiliateByVendorIdFor(vendorIds.filter((id) => !defaultVendorIds.has(id)))
    : new Map<string, { affiliate?: VendorAffiliateSettings | null }>();
  const orderCreatedAt = order.createdAt ?? new Date();
  const custody: PaymentCustodyOrder = {
    paymentMethod: order.paymentMethod,
    channel: order.channel,
    stripePaymentIntentId: order.stripePaymentIntentId,
    paymentCustody: order.paymentCustody,
  };

  const isApproved = affiliate.status === "approved";
  const isSuspended = affiliate.status === "suspended";
  const rateAffiliate: RateAffiliateLike = { customRate: affiliate.customRate, group: affiliate.group };

  type Draft = {
    key: string;
    subOrderId: Types.ObjectId;
    vendorId: Types.ObjectId;
    book: LedgerBook;
    baseAmount: number;
    platformSettled: boolean;
    rawAmount: number;
    weightedRatePercent: number;
    vendorRawAmount: number;
    vendorWeightedRatePercent: number;
    rejectedReason?: AffiliateCommissionRejectedReason;
  };
  const drafts: Draft[] = [];

  for (const sub of liveSubOrders) {
    const vendorId = String(sub.vendorId);
    const isOwn = defaultVendorIds.has(vendorId);
    const book: LedgerBook = isOwn ? LEDGER_BOOK.OWN : LEDGER_BOOK.MARKETPLACE;
    const key = `${String(order._id)}:${String(sub._id)}`;
    // The platform's own courier, or a gateway, settles to the platform; the
    // store's own sale always does (there is no vendor to have taken the
    // cash instead). Frozen here, exactly as `book` is, for P3-2's two claim
    // paths to read later without re-deriving custody from the order again.
    const platformSettled = isOwn || isPlatformSettled(custody, sub as CodCustodySubOrder);

    const baseAmount = quantizeToCurrency(
      rewardableAmount(order as RewardableOrderLike, { vendorId: sub.vendorId }),
      currency,
    );

    let rejectedReason: AffiliateCommissionRejectedReason | undefined;
    if (!isApproved) {
      rejectedReason = isSuspended
        ? AFFILIATE_COMMISSION_REJECTED_REASON.AFFILIATE_SUSPENDED
        : AFFILIATE_COMMISSION_REJECTED_REASON.AFFILIATE_NOT_APPROVED;
    } else if (insiderVendorIds.has(vendorId)) {
      rejectedReason = AFFILIATE_COMMISSION_REJECTED_REASON.OWN_PRODUCTS;
    }

    if (rejectedReason) {
      drafts.push({
        key, subOrderId: sub._id, vendorId: sub.vendorId, book, baseAmount, platformSettled,
        rawAmount: 0, weightedRatePercent: 0, vendorRawAmount: 0, vendorWeightedRatePercent: 0, rejectedReason,
      });
      continue;
    }

    const { rawAmount, weightedRatePercent } = computeConsignmentCommission({
      sub,
      isOwn,
      categoryByProductId,
      affiliate: rateAffiliate,
      settings,
    });

    // The vendor-funded extra (P3-1/P3-2) only ever applies to a marketplace
    // vendor's own consignment — the house store has nobody to fund it out
    // of their own commission, so it is never even looked up for `isOwn`.
    let vendorRawAmount = 0;
    let vendorWeightedRatePercent = 0;
    if (!isOwn) {
      const vendor = vendorAffiliateByVendorId.get(vendorId);
      if (vendor?.affiliate) {
        const rateByProductId = new Map<string, number>();
        for (const item of sub.items || []) {
          if (!item.productId) continue;
          const productId = String(item.productId);
          if (rateByProductId.has(productId)) continue;
          const meta = productMetaById.get(productId);
          rateByProductId.set(
            productId,
            effectiveVendorAffiliateRate(vendor, productId, meta?.collectionIds ?? null, orderCreatedAt),
          );
        }
        const vendorCalc = computeConsignmentVendorCommission({ sub, rateByProductId });
        vendorRawAmount = vendorCalc.rawAmount;
        vendorWeightedRatePercent = vendorCalc.weightedRatePercent;
      }
    }

    drafts.push({
      key, subOrderId: sub._id, vendorId: sub.vendorId, book, baseAmount, platformSettled,
      rawAmount, weightedRatePercent, vendorRawAmount, vendorWeightedRatePercent,
    });
  }

  // The per-order cap (`perOrderCapByCurrency`) applies to the PLATFORM's own
  // share only — the vendor-funded extra is the vendor's own money, not the
  // platform's, so it is never capped or counted against this cap.
  const rawAmountsByKey = Object.fromEntries(
    drafts.filter((draft) => !draft.rejectedReason).map((draft) => [draft.key, draft.rawAmount]),
  );
  const cappedByKey = splitPerOrderCap(rawAmountsByKey, settings.perOrderCapByCurrency, currency);

  const now = new Date();
  // When each row should clear its hold, stamped now rather than at the next
  // hourly release pass: a COD order's commission is created as it is
  // delivered, and until that pass the affiliate read "Waiting for delivery"
  // on an order already delivered.
  const [holdOrder, storeSettings] = await Promise.all([
    financeQuery(Order.findById(order._id))
      .select(HOLD_ORDER_PROJECTION)
      .lean<(RewardHoldOrderLike & { _id: Types.ObjectId }) | null>(),
    getSettingsLean(),
  ]);
  const docs = drafts.map((draft) => {
    const platformAmount = draft.rejectedReason ? 0 : (cappedByKey[draft.key] ?? 0);
    const vendorAmount = draft.rejectedReason
      ? 0
      : quantizeToCurrency(Math.max(0, draft.vendorRawAmount), currency);
    return {
      key: draft.key,
      affiliateId: affiliate._id,
      orderId: order._id,
      subOrderId: draft.subOrderId,
      vendorId: draft.vendorId,
      book: draft.book,
      currency,
      baseAmount: draft.baseAmount,
      refundedBase: 0,
      platformRate: draft.rejectedReason ? 0 : draft.weightedRatePercent,
      vendorRate: draft.rejectedReason ? 0 : draft.vendorWeightedRatePercent,
      platformAmount,
      vendorAmount,
      originalPlatformAmount: platformAmount,
      originalVendorAmount: vendorAmount,
      amount: roundMoney(platformAmount + vendorAmount),
      postedAmount: 0,
      platformSettled: draft.platformSettled,
      vendorFeePayoutId: null,
      vendorFeeInvoiceId: null,
      approvalPostings: [],
      holdUntil:
        !draft.rejectedReason && holdOrder
          ? (estimatedRewardHoldUntil(holdOrder, storeSettings, draft.vendorId) ?? null)
          : null,
      nextCheckAt: holdOrder ? (estimatedRewardHoldUntil(holdOrder, storeSettings, draft.vendorId) ?? now) : now,
      status: draft.rejectedReason
        ? AFFILIATE_COMMISSION_STATUS.REJECTED
        : AFFILIATE_COMMISSION_STATUS.PENDING,
      rejectedReason: draft.rejectedReason,
      events: [
        {
          at: now,
          kind: draft.rejectedReason ? "rejected" : "created",
          note: draft.rejectedReason,
        },
      ],
    };
  });

  return insertCommissionRows(docs);
}

async function insertCommissionRows(
  docs: ReadonlyArray<Record<string, unknown>>,
): Promise<number> {
  if (docs.length === 0) return 0;
  try {
    const inserted = await AffiliateCommission.insertMany(docs, {
      ordered: false,
      session: financeSession() ?? undefined,
    });
    return inserted.length;
  } catch (error) {
    const e = error as {
      code?: number;
      writeErrors?: Array<{ code?: number }>;
      insertedDocs?: unknown[];
    };
    const duplicatesOnly =
      e?.code === 11000 ||
      (Array.isArray(e?.writeErrors) &&
        e.writeErrors.length > 0 &&
        e.writeErrors.every((w) => w?.code === 11000));
    if (duplicatesOnly) return e.insertedDocs?.length ?? 0;
    throw error;
  }
}

/**
 * Re-targets every one of an order's rows to its refund state — called from
 * `onOrderRefundsChanged`. A shipping-only refund changes nothing by itself:
 * `refundedMerchandise` only ever counts the merchandise share.
 */
export async function syncAffiliateCommissions(
  orderId: string,
  session?: ClientSession,
): Promise<number> {
  return withCommissionTransaction("affiliate:sync-commissions", session, () =>
    syncAffiliateCommissionsWork(orderId),
  );
}

async function syncAffiliateCommissionsWork(orderId: string): Promise<number> {
  const rows = await financeQuery(
    AffiliateCommission.find({
      orderId,
      status: { $ne: AFFILIATE_COMMISSION_STATUS.REJECTED },
    }),
  ).lean<Array<IAffiliateCommission & { _id: Types.ObjectId }>>();
  if (rows.length === 0) return 0;
  for (const key of [...new Set(rows.map(row => `${row.affiliateId}:${row.currency}`))].sort()) {
    const [affiliateId, currency] = key.split(":");
    await touchAffiliateFinance(affiliateId, currency);
  }

  let touched = 0;
  for (const row of rows) {
    // Unrefunded legacy rows can be upgraded exactly. A previously refunded
    // row without frozen evidence cannot safely reconstruct a historical cap.
    if ((row.originalPlatformAmount == null || row.originalVendorAmount == null) && row.refundedBase > 0) {
      throw new ValidationError("Historical commission baseline is missing. Review its original capped amounts before adjusting this commission.");
    }
    const originalPlatformAmount = row.originalPlatformAmount ?? row.platformAmount;
    const originalVendorAmount = row.originalVendorAmount ?? row.vendorAmount;
    if (row.originalPlatformAmount == null || row.originalVendorAmount == null) {
      await financeQuery(AffiliateCommission.updateOne({ _id: row._id }, { $set: { originalPlatformAmount, originalVendorAmount } }));
    }
    const refundedForVendor = await refundedMerchandise(orderId, { vendorId: row.vendorId });
    const { target, platformTarget, vendorTarget, refundedBase } = computeSyncTarget({
      baseAmount: row.baseAmount,
      platformRate: row.platformRate,
      vendorRate: row.vendorRate,
      originalPlatformAmount,
      originalVendorAmount,
      refundedMerchandiseForVendor: refundedForVendor,
      currency: row.currency,
    });

    if (row.status === AFFILIATE_COMMISSION_STATUS.PENDING) {
      if (target === row.amount && refundedBase === row.refundedBase) continue;
      await financeQuery(
        AffiliateCommission.updateOne(
          { _id: row._id, status: AFFILIATE_COMMISSION_STATUS.PENDING },
          { $set: { amount: target, platformAmount: platformTarget, vendorAmount: vendorTarget, refundedBase } },
        ),
      );
      touched++;
      continue;
    }

    if (row.status === AFFILIATE_COMMISSION_STATUS.REVERSED) {
      if (target > 0) {
        await financeQuery(
          AffiliateCommission.updateOne(
            { _id: row._id, status: AFFILIATE_COMMISSION_STATUS.REVERSED },
            {
              $set: {
                amount: target,
                platformAmount: platformTarget,
                vendorAmount: vendorTarget,
                refundedBase,
                status: AFFILIATE_COMMISSION_STATUS.PENDING,
                holdUntil: null,
              },
              $push: {
                events: {
                  at: new Date(),
                  kind: "pending_again",
                  note: "a reversed refund raised the target back above zero",
                },
              },
            },
          ),
        );
        touched++;
      } else if (refundedBase !== row.refundedBase) {
        await financeQuery(AffiliateCommission.updateOne({ _id: row._id }, { $set: { refundedBase } }));
      }
      continue;
    }

    // approved or paid: the amount always takes the target; a real change
    // posts the signed difference — the platform's own share and the
    // vendor-funded share each under their own event kind and sequence, so
    // the two histories (and the two ledger legs they drive) stay
    // independently replayable even though they are triggered by the same
    // refund.
    const platformDelta = roundMoney(platformTarget - row.platformAmount);
    const vendorDelta = roundMoney(vendorTarget - row.vendorAmount);
    if (platformDelta === 0 && vendorDelta === 0) {
      if (refundedBase !== row.refundedBase) {
        await financeQuery(AffiliateCommission.updateOne({ _id: row._id }, { $set: { refundedBase } }));
      }
      continue;
    }

    const priorPlatformAdjustments = (row.events || []).filter((event) => event.kind === "adjusted").length;
    const priorVendorAdjustments = (row.events || []).filter((event) => event.kind === "vendor_adjusted").length;
    const events: Array<Record<string, unknown>> = [];
    if (platformDelta !== 0) {
      events.push({
        at: new Date(),
        kind: "adjusted",
        delta: platformDelta,
        key: affiliateCommissionPostingKey(row._id, `adj:${priorPlatformAdjustments + 1}`),
      });
    }
    if (vendorDelta !== 0) {
      events.push({
        at: new Date(),
        kind: "vendor_adjusted",
        delta: vendorDelta,
        key: affiliateCommissionPostingKey(row._id, `vendor-adj:${priorVendorAdjustments + 1}`),
      });
    }
    const postedAmount = quantizeToCurrency(
      roundMoney((row.postedAmount || 0) + platformDelta + vendorDelta),
      row.currency,
    );
    await financeQuery(
      AffiliateCommission.updateOne(
        { _id: row._id, status: row.status, amount: row.amount },
        {
          $set: { amount: target, platformAmount: platformTarget, vendorAmount: vendorTarget, refundedBase, postedAmount },
          $push: { events: { $each: events } },
        },
      ),
    );
    touched++;
    const rowId = row._id;
    // Awaited, not fire-and-forget: `financeTransaction` drains every
    // `afterFinanceCommit` effect before it returns, so a caller that awaits
    // `syncAffiliateCommissions` can rely on the ledger write having landed
    // (or having been logged, never silently lost in the background).
    afterFinanceCommit(async () => {
      try {
        await postAffiliateCommissionAdjustments({ _id: rowId });
      } catch (error) {
        console.error("Ledger: failed to post affiliate commission adjustment", rowId, error);
      }
    });
  }

  return touched;
}

/**
 * Approves (or reverses) every pending row whose consignment has cleared the
 * reward hold — called inside P0-5's `releaseDueRewards`, the same hourly
 * cron. Rows not yet over the hold just get a fresher `holdUntil` estimate.
 */
export async function approveDueCommissions(
  options: { limit?: number } = {},
): Promise<{ checked: number; approved: number; reversed: number }> {
  const limit = options.limit ?? 500;
  const now = new Date();

  const candidates = await AffiliateCommission.find({
    status: AFFILIATE_COMMISSION_STATUS.PENDING,
    $or: [{ nextCheckAt: { $lte: now } }, { nextCheckAt: null }],
  })
    .select("_id orderId vendorId holdUntil")
    .sort({ nextCheckAt: 1, _id: 1 })
    .limit(limit)
    .lean<Array<{ _id: Types.ObjectId; orderId: Types.ObjectId; vendorId: Types.ObjectId; holdUntil?: Date | null }>>();
  if (candidates.length === 0) return { checked: 0, approved: 0, reversed: 0 };

  const settings = await getSettingsLean();
  const orderIds = [...new Set(candidates.map((candidate) => String(candidate.orderId)))];
  const orders = await Order.find({ _id: { $in: orderIds } })
    .select(HOLD_ORDER_PROJECTION)
    .lean<Array<RewardHoldOrderLike & { _id: Types.ObjectId }>>();
  const orderById = new Map(orders.map((order) => [String(order._id), order]));

  let approved = 0;
  let reversed = 0;
  for (const candidate of candidates) {
    const order = orderById.get(String(candidate.orderId));
    if (!order) {
      await AffiliateCommission.updateOne({ _id: candidate._id, status: AFFILIATE_COMMISSION_STATUS.PENDING },
        { $set: { nextCheckAt: new Date(now.getTime() + REWARD_RECHECK_IDLE_MS) } });
      continue;
    }

    // Vendor-collected paid sales earn commission too. Their fee is collected
    // by commission invoice, rather than waiting for platform cash custody.
    if (!isRewardHoldOver(order, settings, now, candidate.vendorId, { requireCustody: false })) {
      const holdUntil = estimatedRewardHoldUntil(order, settings, candidate.vendorId);
      const nextCheckAt = holdUntil && holdUntil > now ? holdUntil : new Date(now.getTime() + 12 * 60 * 60 * 1000);
      await AffiliateCommission.updateOne(
        { _id: candidate._id, status: AFFILIATE_COMMISSION_STATUS.PENDING },
        { $set: { holdUntil, nextCheckAt } },
      );
      continue;
    }

    const outcome = await approveOneCommission(candidate._id);
    if (outcome === "approved") approved++;
    else if (outcome === "reversed") reversed++;
  }

  return { checked: candidates.length, approved, reversed };
}

async function approveOneCommission(
  commissionId: Types.ObjectId,
): Promise<"approved" | "reversed" | "skipped"> {
  return financeTransaction("affiliate:approve-commission", async () => {
    const row = await financeQuery(
      AffiliateCommission.findOne({ _id: commissionId, status: AFFILIATE_COMMISSION_STATUS.PENDING }),
    ).lean<(IAffiliateCommission & { _id: Types.ObjectId }) | null>();
    if (!row) return "skipped";
    // Serialize with a ban on the same affiliate document. A legacy or failed
    // ban cleanup cannot turn leftover pending rows into payable earnings.
    const owner = await financeQuery(Affiliate.findOneAndUpdate(
      { _id: row.affiliateId }, { $inc: { __v: 1 } }, { returnDocument: "after" },
    )).select("status").lean<{ status: string } | null>();
    if (!owner || owner.status === "banned") {
      await rejectPendingForAffiliate(String(row.affiliateId));
      return "skipped";
    }
    await touchAffiliateFinance(row.affiliateId, row.currency);

    const now = new Date();
    const order = await financeQuery(Order.findById(row.orderId)).select(HOLD_ORDER_PROJECTION).lean<RewardHoldOrderLike | null>();
    if (!isRewardHoldOver(order, await getSettingsLean(), now, row.vendorId, { requireCustody: false })) return "skipped";

    if (!(row.amount > 0)) {
      await financeQuery(
        AffiliateCommission.updateOne(
          { _id: row._id, status: AFFILIATE_COMMISSION_STATUS.PENDING },
          {
            $set: { status: AFFILIATE_COMMISSION_STATUS.REVERSED, holdUntil: null },
            $push: { events: { at: now, kind: "reversed", note: "the hold passed with nothing left to approve" } },
          },
        ),
      );
      return "reversed";
    }

    // Two legs, one posting group: the platform's own expense
    // (`platformAmount` — NOT the combined `amount`, now that a row can
    // carry a vendor-funded share too) and, from P3-2, the vendor-funded
    // share's own non-cash netting. Both are computed here and stored
    // together in the SAME `approvalPostings` array, so
    // `postAffiliateCommissionApproved`'s replay (which just iterates that
    // array) posts both atomically from one `$set`, with no second ledger
    // write that could land independently of the first.
    const postings = [
      ...affiliateCommissionApprovedPostings(row, row.platformAmount, now),
      ...affiliateCommissionVendorApprovedPostings(row, row.vendorAmount, now),
    ];
    await financeQuery(
      AffiliateCommission.updateOne(
        { _id: row._id, status: AFFILIATE_COMMISSION_STATUS.PENDING },
        {
          $set: {
            status: AFFILIATE_COMMISSION_STATUS.APPROVED,
            postedAmount: row.amount,
            approvalPostings: postings.map((posting) => ({
              date: posting.date,
              debit: posting.debit,
              credit: posting.credit,
              amount: posting.amount,
              key: posting.key,
              note: posting.note,
            })),
            holdUntil: null,
          },
          $push: {
            events: { at: now, kind: "approved", key: postings[0]?.key, delta: row.amount },
          },
        },
      ),
    );
    const rowId = row._id;
    afterFinanceCommit(async () => {
      try {
        await postAffiliateCommissionApproved({ _id: rowId });
      } catch (error) {
        console.error("Ledger: failed to post affiliate commission approval", rowId, error);
      }
    });
    return "approved";
  });
}

/** Every still-pending row of a banned affiliate — P1-1's ban decision. */
export async function rejectPendingForAffiliate(
  affiliateId: string,
  reason: AffiliateCommissionRejectedReason = AFFILIATE_COMMISSION_REJECTED_REASON.AFFILIATE_BANNED,
): Promise<number> {
  const result = await financeQuery(AffiliateCommission.updateMany(
    { affiliateId, status: AFFILIATE_COMMISSION_STATUS.PENDING },
    {
      $set: { status: AFFILIATE_COMMISSION_STATUS.REJECTED, rejectedReason: reason, amount: 0, platformAmount: 0, vendorAmount: 0 },
      $push: { events: { at: new Date(), kind: "rejected", note: reason } },
    },
  ));
  return result.modifiedCount;
}
