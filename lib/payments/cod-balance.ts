import "server-only";

import { Order, Shipment, Vendor } from "@/models";
import { isPlatformCollectedCod } from "@/lib/payments/cod-collection";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import { ValidationError } from "@/lib/api/errors";
import { quantizeToCurrency } from "@/lib/intl/money";
import { codBalanceGatewayRefsOf } from "@/lib/payments/gateway-refs";
import {
  chargeTransactionInput,
  finalizeCapturedOrder,
  type FinalizeCapturedOrderParams,
  type PendingOrderDocument,
} from "@/lib/payments/finalize-order";

/**
 * The rest of a cash-on-delivery order sold with an advance, paid online
 * before it leaves — "pay the rest now" (lib/payments/cod-advance.ts).
 *
 * It rides the store's own pay link (lib/payments/order-pay.ts): the same
 * page, signed link, gateways and verifications, so nothing about taking the
 * money is new. What is new is what it settles. Not the order's first
 * payment — the advance was that — but its balance, recorded beside it under
 * `codBalancePayment` with the gateway's own references, so the advance's are
 * never overwritten and a refund can draw on either. The order is then paid
 * in full and its parcels go out prepaid: no courier collects anything.
 *
 * Only while every parcel is still in the store and none was booked with a
 * courier — once booked, the courier carries the amount to collect, and
 * taking it online too would collect it twice.
 */

type CodBalanceShape = {
  _id?: unknown;
  status?: string | null;
  paymentStatus?: string | null;
  paymentMethod?: string | null;
  codAdvance?: { amount?: number | null; paidAt?: Date | string | null } | null;
  codBalanceAmount?: number | null;
  codBalancePayment?: { paidAt?: Date | string | null } | null;
  subOrders?: Array<{ status?: string | null } | null> | null;
};

const IN_THE_STORE = [ORDER_STATUS.PENDING, ORDER_STATUS.PROCESSING] as string[];

/**
 * Whether the rest of this order may be paid online now: an advance order,
 * part paid, nothing called off or out of the store, the rest not yet paid.
 * Read off the order alone; `assertCodBalanceUnbooked` asks the couriers.
 */
export function isCodBalancePayable(order: CodBalanceShape | null | undefined): boolean {
  if (!order) return false;
  if (String(order.paymentMethod || "").toLowerCase() !== "cod") return false;
  if (!(Number(order.codAdvance?.amount) > 0) || !order.codAdvance?.paidAt) return false;
  if (order.paymentStatus !== PAYMENT_STATUS.PARTIALLY_PAID) return false;
  if (order.codBalancePayment?.paidAt) return false;
  if (!IN_THE_STORE.includes(String(order.status || ""))) return false;
  const subs = (order.subOrders || []).filter(Boolean) as Array<{ status?: string | null }>;
  // A parcel called off had its share given back; what is left to pay is no
  // longer the balance at checkout, so its doors collect as agreed.
  if (subs.some((sub) => !IN_THE_STORE.includes(String(sub.status || "")))) return false;
  return Number(order.codBalanceAmount) > 0;
}

/** The rest of the order, as the courier would have collected it. */
export function codBalanceDue(order: CodBalanceShape & { currency?: string | null }, currency?: string): number {
  return quantizeToCurrency(
    Math.max(0, Number(order.codBalanceAmount) || 0),
    String(order.currency || currency || "USD").toUpperCase(),
  );
}

/**
 * Whether a pay link's payment has nothing left to record on this order: it
 * is paid — or, sold cash on delivery with an advance, its rest was paid
 * online. Not merely "a payment is recorded": such an order is part paid
 * from the advance on, and its rest is exactly what the link collects.
 */
export function isPayLinkPaymentRecorded(order: CodBalanceShape | null | undefined): boolean {
  if (!order) return false;
  const status = String(order.paymentStatus || "");
  const advance =
    String(order.paymentMethod || "").toLowerCase() === "cod" &&
    Number(order.codAdvance?.amount) > 0 &&
    Boolean(order.codAdvance?.paidAt);
  if (advance) return Boolean(order.codBalancePayment?.paidAt) || status === PAYMENT_STATUS.PAID;
  return (
    [
      PAYMENT_STATUS.PAID,
      PAYMENT_STATUS.PARTIALLY_PAID,
      PAYMENT_STATUS.REFUNDED,
      PAYMENT_STATUS.PARTIALLY_REFUNDED,
    ] as string[]
  ).includes(status);
}

/**
 * Whether a seller other than the store collects part of this order's cash at
 * their own door. Then the rest is never paid online: paid to the store, the
 * seller's parcel would have nothing left to collect while the books — and the
 * seller's commission bill — say the seller holds that money. By the stamp
 * each parcel was sold with, the store's own parcels aside.
 */
export async function sellerCollectsPartOfRest(orderId: unknown): Promise<boolean> {
  const order = await Order.findById(orderId)
    .select("subOrders.vendorId subOrders.status subOrders.codCollectedBy subOrders.fulfillment.method")
    .lean<{
      subOrders?: Array<{
        vendorId?: unknown;
        status?: string | null;
        codCollectedBy?: string | null;
        fulfillment?: { method?: string } | null;
      } | null> | null;
    } | null>();
  const sellerHeld = (order?.subOrders || []).filter(
    (sub): sub is NonNullable<typeof sub> =>
      Boolean(sub) && sub!.status !== ORDER_STATUS.CANCELLED && !isPlatformCollectedCod(sub),
  );
  if (sellerHeld.length === 0) return false;
  const own = await Vendor.find({
    _id: { $in: sellerHeld.map((sub) => sub.vendorId).filter(Boolean) },
    isDefault: true,
  })
    .select("_id")
    .lean<Array<{ _id: unknown }>>();
  const ownIds = new Set(own.map((vendor) => String(vendor._id)));
  return sellerHeld.some((sub) => !ownIds.has(String(sub.vendorId)));
}

/**
 * Refused once a courier label was bought — the courier already carries the
 * amount to collect — and where a seller collects part of the rest themselves.
 */
export async function assertCodBalanceUnbooked(order: CodBalanceShape): Promise<void> {
  if (!isCodBalancePayable(order)) return;
  if (await Shipment.exists({ orderId: order._id, "purchase.state": "purchased" })) {
    throw new ValidationError(
      "This order was already booked with a courier, who will collect the rest on delivery.",
    );
  }
  if (await sellerCollectsPartOfRest(order._id)) {
    throw new ValidationError(
      "A seller collects the cash for part of this order at their own door, so the rest is paid on delivery.",
    );
  }
}

/** The gateway columns a balance payment keeps for itself, out of what a verifier sets. */
const BALANCE_REFERENCE_FIELDS = [
  "paypalOrderId",
  "paypalCaptureId",
  "sslcommerzTranId",
  "sslcommerzBankTranId",
  "bkashPaymentId",
  "bkashTrxId",
  "bkashMerchantInvoiceNumber",
  "paymatePaymentId",
  "paymateTranId",
  "razorpayOrderId",
  "razorpayPaymentId",
  "paystackReference",
  "paystackTransactionId",
  "pesapalOrderTrackingId",
  "pesapalMerchantReference",
  "pesapalConfirmationCode",
  "paymentFee",
  "paymentFeeCurrency",
  "paymentFeeRate",
] as const;

/**
 * Settle a pay-link payment: an advance order's balance, or — for any other
 * order — its first payment, exactly as before (`finalizeCapturedOrder`).
 */
export async function finalizePayLinkPayment(
  params: FinalizeCapturedOrderParams,
): Promise<{ orderId: string; orderNumber: string; alreadyPaid: boolean }> {
  const order = await params.findOrder({});
  if (order && isCodBalancePayable(order as unknown as CodBalanceShape)) {
    return settleCodBalancePayment(order, params);
  }
  // The rest is paid already. The same payment settling a second time (the
  // shopper's return and the gateway's webhook) has nothing more to do; a
  // second payment for it — another tab, another gateway — is the order's
  // duplicate, judged against the rest's own payment, never the advance's.
  const paidBalance = (order as unknown as { codBalancePayment?: { paidAt?: unknown; paymentId?: string } | null } | null)
    ?.codBalancePayment;
  if (order && paidBalance?.paidAt) {
    if (params.onAlreadyPaid) {
      await params
        .onAlreadyPaid({
          _id: order._id,
          orderNumber: order.orderNumber,
          paymentId: paidBalance.paymentId || "",
        } as unknown as PendingOrderDocument)
        .catch((error: unknown) => console.error("Failed to handle a second payment of an order's rest:", error));
    }
    return { orderId: String(order._id), orderNumber: String(order.orderNumber || ""), alreadyPaid: true };
  }
  return finalizeCapturedOrder(params);
}

async function settleCodBalancePayment(
  order: PendingOrderDocument,
  params: FinalizeCapturedOrderParams,
): Promise<{ orderId: string; orderNumber: string; alreadyPaid: boolean }> {
  const shape = order as unknown as CodBalanceShape & { currency?: string; orderNumber?: string };
  await assertCodBalanceUnbooked(shape);
  // Proves the gateway's answer for this order and amount; PayPal and bKash
  // take the money inside it.
  const verification = await params.verify(order);
  const update = (verification.paymentUpdate || {}) as Record<string, unknown>;
  const currency = String(shape.currency || params.settings.general?.defaultCurrency || "USD").toUpperCase();
  const amount = codBalanceDue(shape, currency);
  const gateway = String(update.paymentMethod || params.provider.paymentMethod);
  const now = new Date();
  const references: Record<string, unknown> = {};
  for (const field of BALANCE_REFERENCE_FIELDS) {
    if (update[field] !== undefined && update[field] !== null) references[field] = update[field];
  }
  const balanceIds = {
    ...references,
    ...(gateway === "card" ? { stripePaymentIntentId: verification.paymentId } : {}),
  };

  const claimed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      paymentMethod: "cod",
      paymentStatus: PAYMENT_STATUS.PARTIALLY_PAID,
      "codBalancePayment.paidAt": { $exists: false },
      status: { $in: IN_THE_STORE },
    },
    {
      $set: {
        paymentStatus: PAYMENT_STATUS.PAID,
        "subOrders.$[live].paymentStatus": PAYMENT_STATUS.PAID,
        "subOrders.$[live].paidAt": now,
        codBalancePayment: {
          gateway,
          amount,
          currency,
          paidAt: now,
          paymentId: verification.paymentId,
          ...balanceIds,
        },
      },
      $min: { paidAt: now },
      // Its ids where a gateway's report of a refund or dispute finds them.
      $addToSet: { gatewayRefs: { $each: codBalanceGatewayRefsOf(balanceIds) } },
    },
    { returnDocument: "after", arrayFilters: [{ "live.status": { $ne: ORDER_STATUS.CANCELLED } }] },
  ).lean();

  if (!claimed) {
    const fresh = await Order.findById(order._id)
      .select("orderNumber codBalancePayment.paymentId")
      .lean<{ orderNumber?: string; codBalancePayment?: { paymentId?: string } } | null>();
    if (fresh?.codBalancePayment?.paymentId === verification.paymentId) {
      return { orderId: String(order._id), orderNumber: String(fresh?.orderNumber || ""), alreadyPaid: true };
    }
    // The money came, and the order moved on meanwhile — shipped, cancelled,
    // paid at the door. Held by the store, and a person must decide.
    const { notifyAdminsPaymentAnomaly } = await import("@/lib/notifications/notifications");
    await notifyAdminsPaymentAnomaly({
      title: `${params.provider.label} payment for the rest of an order could not be recorded`,
      message: `Order ${shape.orderNumber}: ${amount.toFixed(2)} ${currency} was paid online for the rest of this cash-on-delivery order (${verification.paymentId}), but the order had changed. Check it and refund the payment if it is not owed.`,
      paymentIntentId: verification.paymentId,
    }).catch((error: unknown) => console.error("Failed to report an unrecorded balance payment:", error));
    throw new ValidationError(
      "This order changed before the payment could be recorded. The store has been told and will sort it out.",
    );
  }

  // What the store credit paid is spent with it (R8); the charge row grows by
  // the balance, and the ledger books the sale now that all of it is in.
  const { settleOrderStoreCredit } = await import("@/lib/store-credit/store-credit");
  await settleOrderStoreCredit(claimed as Parameters<typeof settleOrderStoreCredit>[0]).catch((error) =>
    console.error("Failed to settle store credit on a balance payment:", error),
  );
  // The advance's row keeps the advance's references and fee; the rest gets
  // a row of its own, its gateway's (lib/payments/payment-transactions.ts).
  const { ensureChargeTransaction } = await import("@/lib/payments/payment-transactions");
  await ensureChargeTransaction(
    chargeTransactionInput(claimed as unknown as PendingOrderDocument, currency),
  ).catch((error) => console.error("Failed to record the charge for a balance payment:", error));
  const { postOrderPaidSafely } = await import("@/lib/finance/post-events");
  postOrderPaidSafely(claimed._id);

  const { onOrderPaid } = await import("@/lib/rewards/order-rewards");
  await onOrderPaid(String(claimed._id)).catch((error) =>
    console.error("Failed to award points on a balance payment:", error),
  );
  const { refreshCustomerStatsForOrder } = await import("@/lib/customers/customer");
  await refreshCustomerStatsForOrder(claimed as Parameters<typeof refreshCustomerStatsForOrder>[0]).catch(
    (error) => console.error("Failed to refresh customer stats on a balance payment:", error),
  );

  const { audit } = await import("@/lib/audit");
  const { systemActor } = await import("@/lib/orders/audit-order");
  await audit(params.actor ?? systemActor(), {
    action: "UPDATE",
    resource: "order",
    resourceId: String(claimed._id),
    resourceName: claimed.orderNumber ? `Order #${claimed.orderNumber}` : undefined,
    changes: {
      before: { paymentStatus: PAYMENT_STATUS.PARTIALLY_PAID },
      after: { paymentStatus: PAYMENT_STATUS.PAID },
      fields: ["paymentStatus", "codBalancePayment"],
      summary: `The rest of this cash-on-delivery order, ${amount.toFixed(2)} ${currency}, was paid online through ${params.provider.label}; nothing is collected on delivery`,
    },
    metadata: { transactionId: verification.paymentId },
  }).catch((error: unknown) => console.error("Failed to audit a balance payment:", error));

  return { orderId: String(claimed._id), orderNumber: String(claimed.orderNumber || ""), alreadyPaid: false };
}
