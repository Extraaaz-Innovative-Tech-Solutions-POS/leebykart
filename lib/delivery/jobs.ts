import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { ORDER_STATUS, USER_ROLES } from "@/config/app.config";
import { connectDB, mongoose } from "@/lib/db";
import { runRiderTransaction } from "@/lib/db-transaction";
import { acquireConsignmentBooking } from "@/lib/shipping/consignment-booking";
import { audit } from "@/lib/audit";
import { Order } from "@/models/order.model";
import { User } from "@/models/user.model";
import { InventoryLocation } from "@/models/inventory-location.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { getSettings } from "@/models/settings.model";
import {
  DeliveryJob,
  DELIVERY_JOB_STATUS,
  DELIVERY_FAILURE_REASON,
  type DeliveryFailureReason,
  type IDeliveryJob,
} from "@/models/delivery-job.model";
import { orderActionReason } from "@/lib/orders/order-actions";
import { getDefaultVendorIds } from "@/lib/finance/post-events";
import { LEDGER_BOOK } from "@/lib/finance/accounts";
import { runFinanceOperation } from "@/lib/finance/operations";
import { financeSession, financeWithoutTransaction } from "@/lib/finance/transaction";
import { riderDeliveryEarningsPostings, riderWalletEntryPostings, storeCreditPostings } from "@/lib/finance/postings";
import { cashOnDeliveryDue } from "@/lib/shipping/carriers/build-request";
import { quantizeToCurrency } from "@/lib/intl/money";
import { checkCashChange, issueCashChangeCredit, openCashChangeAccount } from "@/lib/store-credit/cash-change";
import { notifyCustomerOfChange } from "./notify-change";
import { isConsignmentRiderEligible } from "./custody";
import { getMapsService } from "@/lib/maps/service";
import { resolveJobDestination } from "./distance";
import { calculateRiderPay, type PaidDrop } from "./pay-engine";
import { planForRider } from "./rider-plan";
import { riderFeeAmount } from "./top-ups";
import { extraPaySnapshot, payForFailedAttempt } from "./attempt-pay";
import { generateOtp, openOtp, otpHashFor, sealOtp, isOtpResendAllowed, OTP_MAX_ATTEMPTS, OTP_LOCK_MINUTES } from "./otp";
import { moveConsignment } from "./consignment";
import { historyEvent } from "./history";
import { resolveZone } from "./zones";
import { recordWalletEntry } from "./wallet";
import { clearTipHeldFlag } from "./tip-flag";
import { tipOwedAtDelivery } from "./tip-rules";
import {
  notifyCustomerOfFailedAttempt,
  notifyRiderOfCashLimit,
  notifyStoreOfReturn,
  sendDeliveryOtp,
} from "./notify";
import {
  assertConsignmentNotCancelled,
  cancelUnpickedJobIfOrderCancelled,
  isConsignmentCancelled,
  orderCancelledError,
} from "./cancellation";
import { assertDeliveryOn } from "./switch";
import { jobTiming, releaseRiderSlot, triggerDispatch } from "./dispatch-triggers";
import { getRiderWallet } from "./wallet";
import { RIDER_WALLET_ENTRY_TYPE } from "@/models/rider-wallet-entry.model";

/**
 * The delivery job lifecycle (module spec §4–§6, Figure 2): creating a job
 * for a consignment, a rider picking it up, delivering it with the customer's
 * OTP and cash, a failed attempt, and the return once attempts run out.
 *
 * Order, job, pay, cash and rider capacity commit in one finance transaction.
 * Order notifications and COD charge posting follow the commit. Retrying an
 * already delivered job also repairs the order half for older deliveries.
 */

async function requireOpenOrder(orderId: unknown, subOrderIndex: number) {
  const order = await Order.findById(orderId).lean();
  if (!order) throw new NotFoundError("Order");
  const sub = order.subOrders?.[subOrderIndex];
  if (!sub) throw new NotFoundError("Consignment");
  return { order, sub };
}

export async function createJobForConsignment(params: {
  orderId: unknown;
  subOrderIndex: number;
}): Promise<IDeliveryJob> {
  await connectDB();
  const settings = await getSettings();
  assertDeliveryOn(settings);
  const { order, sub } = await requireOpenOrder(params.orderId, params.subOrderIndex);

  const subStatus = String(sub.status || "");
  if (subStatus !== ORDER_STATUS.PENDING && subStatus !== ORDER_STATUS.PROCESSING) {
    throw new ConflictError("This consignment is not ready to dispatch.", { reason: "NOT_DISPATCHABLE" });
  }
  const eligible = await isConsignmentRiderEligible(order, sub);
  if (!eligible) {
    throw new ConflictError("A store rider cannot deliver this consignment.", { reason: "NOT_RIDER_ELIGIBLE" });
  }

  const branchId = sub.fulfillment?.fulfillmentLocationId;
  const branch = branchId
    ? await InventoryLocation.findById(branchId).select("name geo").lean()
    : null;

  // The customer's own pin when they dropped one at checkout (module spec §11); the
  // distance is the road route where the store's map provider has one.
  const destination = await resolveJobDestination({
    branchGeo: branch?.geo,
    pin: order.shippingAddress?.pin ?? null,
    address: order.shippingAddress,
    roadFactor: settings.delivery.roadFactor,
    maps: await getMapsService(settings),
  });

  const codLike = order.paymentMethod === "cod" || order.paymentMethod === "cash_on_delivery";
  const alreadyPaid = String(sub.paymentStatus || order.paymentStatus) === "paid";
  // What the rider collects is what a courier would: this consignment's part of
  // what the shopper was charged — goods after discounts, delivery, tax, duty
  // and the store's service fee, less any store credit (`cashOnDeliveryDue`,
  // the split the ledger posts the cash by). Its goods and delivery at face
  // value left the tax, the coupon and the fee out of the cash in hand.
  // An order stored without a total cannot be split, and is collected at its
  // goods and delivery, as it always was.
  const hasTotal = order.total !== undefined && order.total !== null;
  const amountDue =
    codLike && !alreadyPaid
      ? hasTotal
        ? (cashOnDeliveryDue(
            { ...order, paymentMethod: "cod" } as Parameters<typeof cashOnDeliveryDue>[0],
            sub,
            settings.general?.defaultCurrency || "USD",
          )?.amount ?? 0)
        : Math.max(0, (sub.subtotal || 0) + (sub.shippingCost || 0))
      : 0;

  const defaults = await getDefaultVendorIds();
  const book = defaults.has(String(sub.vendorId)) ? LEDGER_BOOK.OWN : LEDGER_BOOK.MARKETPLACE;
  const zone = resolveZone(settings.delivery.zones, {
    lat: destination.lat,
    lng: destination.lng,
    address: order.shippingAddress,
  });

  try {
    const jobId = new mongoose.Types.ObjectId();
    const job = await runRiderTransaction("delivery.create", async (session) => {
      await acquireConsignmentBooking({ orderId: order._id, subOrderId: sub._id, owner: `rider:${jobId}`, session });
      const [created] = await DeliveryJob.create([{
        _id: jobId,
        orderId: order._id,
        orderNumber: order.orderNumber,
        subOrderId: sub._id,
        subOrderIndex: params.subOrderIndex,
        vendorId: sub.vendorId,
        book,
        branchId: branch?._id,
        branchName: branch?.name,
        status: DELIVERY_JOB_STATUS.UNASSIGNED,
        destination: {
          lat: destination.lat,
          lng: destination.lng,
          source: destination.source,
          addressText: destination.addressText,
        },
        distanceKm: destination.distanceKm,
        distanceSource: destination.distanceSource,
        amountDue,
        currency: order.currency || settings.general.defaultCurrency,
        attemptLimit: settings.delivery.attemptsBeforeReturn,
        ...(zone ? { zoneId: zone.id, zoneName: zone.name } : {}),
        ...jobTiming(order, settings),
        history: [{ at: new Date(), event: "created" }],
      }], { session });
      return created;
    });
    triggerDispatch("job_created", { branchId: branch?._id });
    return job.toObject();
  } catch (error) {
    if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000) {
      throw new ConflictError("This consignment already has a delivery job.", { reason: "JOB_EXISTS" });
    }
    throw error;
  }
}

/**
 * A rider's job action in the audit trail (PLAN §6.3). The subject is the
 * rider, so their Activity tab lists it; a dispatcher's override is the actor
 * when there is one. Never throws: `audit()` swallows its own failure.
 */
async function auditJobAction(
  job: Pick<IDeliveryJob, "_id" | "orderNumber">,
  riderId: unknown,
  summary: string,
  metadata: Record<string, unknown> = {},
  actorId?: unknown,
): Promise<void> {
  await audit(
    actorId ? { userId: String(actorId) } : { userId: String(riderId), userRole: USER_ROLES.RIDER },
    {
      action: "STATUS_CHANGE",
      resource: "deliveryJob",
      resourceId: String(job._id),
      resourceName: job.orderNumber ? String(job.orderNumber) : undefined,
      subjectUserId: String(riderId),
      changes: { summary },
      metadata: { riderId: String(riderId), ...metadata },
    },
  );
}

export async function pickupJob(jobId: unknown, riderId: unknown): Promise<IDeliveryJob> {
  await connectDB();
  // An order cancelled since the job was assigned: no pickup, no code sent to
  // the customer. The rider is the one asking, so they are not also notified.
  const waiting = await DeliveryJob.findOne({ _id: jobId, riderId, status: DELIVERY_JOB_STATUS.ASSIGNED })
    .select("orderId subOrderId")
    .lean<Pick<IDeliveryJob, "_id" | "orderId" | "subOrderId"> | null>();
  if (waiting && (await cancelUnpickedJobIfOrderCancelled(waiting, { notifyRider: false }))) {
    throw orderCancelledError();
  }
  const code = generateOtp();
  const sealed = sealOtp(code);
  const pickedUpAt = new Date();
  const job = await DeliveryJob.findOneAndUpdate(
    { _id: jobId, riderId, status: DELIVERY_JOB_STATUS.ASSIGNED },
    {
      $set: {
        status: DELIVERY_JOB_STATUS.PICKED_UP,
        pickedUpAt,
        otpHash: otpHashFor(jobId, code),
        ...(sealed ? { otpCipher: sealed } : {}),
        otpAttempts: 0,
      },
      $unset: { otpLockedUntil: "" },
      $push: { history: historyEvent("picked_up", riderId) },
    },
    { new: true },
  );
  if (!job) throw new ConflictError("This job has already changed.", { reason: "JOB_CHANGED" });

  // The parcel leaves with the rider: the order's consignment ships, so the
  // customer's order, the store and the business app all read it as on its way
  // and the delivery can later be recorded (shipped -> delivered). The order
  // code may refuse: a gateway order that was never paid, an address the store
  // is waiting to confirm. Then the parcel stays, and the job goes back.
  try {
    await moveConsignment(job, ORDER_STATUS.SHIPPED, { path: `/jobs/${String(job._id)}/pickup`, quiet: true });
  } catch (error) {
    await DeliveryJob.updateOne(
      { _id: jobId, riderId, status: DELIVERY_JOB_STATUS.PICKED_UP },
      {
        $set: { status: DELIVERY_JOB_STATUS.ASSIGNED, otpAttempts: 0 },
        $unset: { pickedUpAt: "", otpHash: "", otpCipher: "" },
      },
    );
    const reason = orderActionReason(error);
    if (reason && reason !== "order_state_changed" && error instanceof Error) {
      throw new ConflictError(error.message, { reason: "ORDER_NOT_READY", orderReason: reason });
    }
    throw error;
  }

  const order = await Order.findById(job.orderId).select("customerId guestEmail").lean();
  const contact = order ? await resolveOrderContact(order) : null;
  const rider = await User.findById(riderId).select("name").lean<{ name?: string } | null>();
  await sendDeliveryOtp({
    orderId: job.orderId,
    orderNumber: job.orderNumber,
    code,
    riderName: rider?.name,
    customerUserId: contact?.customerUserId,
    changeOffered: await changeOfferedFor(job, contact?.customerUserId),
    occurrence: String(pickedUpAt.getTime()),
  });
  await auditJobAction(job, riderId, `Picked up order ${job.orderNumber}.`, { event: "picked_up" });
  return job.toObject();
}

/**
 * Whether the code message should say that change can go into the customer's
 * wallet: a cash job, a registered customer, and the store has it switched on.
 */
async function changeOfferedFor(job: Pick<IDeliveryJob, "amountDue">, customerUserId?: string | null): Promise<boolean> {
  if (!customerUserId || !(job.amountDue > 0)) return false;
  return Boolean((await getSettings()).storeCredit?.cashChange?.enabled);
}

/**
 * The rider is at the door (the Rider app's deliver screen opened): the
 * customer is sent the job's code again, the same code, so it is in front of
 * them when the rider asks for it. The code sent at pickup can be hours old by
 * then. Once per trip, the pickup or a later attempt after a failed one: the
 * trip is claimed on the job before anything is sent, so opening the screen
 * again, or twice at once, sends one message. With no readable copy of the
 * code (no encryption key), a new code is made and sent instead, as a resend
 * does. A job that needs no code sends nothing.
 */
export async function remindJobOtp(jobId: unknown, riderId: unknown): Promise<{ sent: boolean }> {
  await connectDB();
  const open = { _id: jobId, riderId, status: { $in: [DELIVERY_JOB_STATUS.PICKED_UP, DELIVERY_JOB_STATUS.FAILED_ATTEMPT] } };
  const job = await DeliveryJob.findOne(open).select("+otpCipher");
  if (!job) throw new NotFoundError("Job");
  await assertConsignmentNotCancelled(job);
  const settings = await getSettings();
  if (settings.delivery.otpRequiredFor !== "all" && !(job.amountDue > 0)) return { sent: false };

  const trip = `${job.pickedUpAt ? new Date(job.pickedUpAt).getTime() : ""}:${(job.attempts || []).length}`;
  const claimed = await DeliveryJob.findOneAndUpdate(
    { ...open, otpRemindedFor: { $ne: trip } },
    { $set: { otpRemindedFor: trip }, $push: { history: historyEvent("otp_reminded", riderId) } },
    { new: true },
  );
  if (!claimed) return { sent: false };

  let code = openOtp(job.otpCipher);
  if (!code) {
    code = generateOtp();
    const sealed = sealOtp(code);
    await DeliveryJob.updateOne(
      { _id: jobId, riderId },
      {
        $set: { otpHash: otpHashFor(jobId, code), otpAttempts: 0, ...(sealed ? { otpCipher: sealed } : {}) },
        $unset: { otpLockedUntil: "" },
      },
    );
  }

  const order = await Order.findById(job.orderId).select("customerId guestEmail").lean();
  const contact = order ? await resolveOrderContact(order) : null;
  const rider = await User.findById(riderId).select("name").lean<{ name?: string } | null>();
  await sendDeliveryOtp({
    orderId: job.orderId,
    orderNumber: job.orderNumber,
    code,
    riderName: rider?.name,
    customerUserId: contact?.customerUserId,
    changeOffered: await changeOfferedFor(job, contact?.customerUserId),
    reminder: true,
    occurrence: `remind-${trip}`,
  });
  return { sent: true };
}

export async function resendJobOtp(jobId: unknown, riderId: unknown): Promise<void> {
  await connectDB();
  const job = await DeliveryJob.findOne({
    _id: jobId,
    riderId,
    status: { $in: [DELIVERY_JOB_STATUS.PICKED_UP, DELIVERY_JOB_STATUS.FAILED_ATTEMPT] },
  });
  if (!job) throw new NotFoundError("Job");
  await assertConsignmentNotCancelled(job);
  if (!(await isOtpResendAllowed(jobId))) {
    throw new ConflictError("Too many codes sent for this job — try again later.", { reason: "OTP_RESEND_LIMIT" });
  }
  const code = generateOtp();
  const sealed = sealOtp(code);
  await DeliveryJob.updateOne(
    { _id: jobId, riderId },
    {
      $set: { otpHash: otpHashFor(jobId, code), otpAttempts: 0, ...(sealed ? { otpCipher: sealed } : {}) },
      // A copy of the old code must not outlive the code.
      $unset: { otpLockedUntil: "", ...(sealed ? {} : { otpCipher: "" }) },
      $inc: { otpResendCount: 1 },
      $push: { history: historyEvent("otp_resent", riderId) },
    },
  );

  const order = await Order.findById(job.orderId).select("customerId guestEmail").lean();
  const contact = order ? await resolveOrderContact(order) : null;
  const rider = await User.findById(riderId).select("name").lean<{ name?: string } | null>();
  await sendDeliveryOtp({
    orderId: job.orderId,
    orderNumber: job.orderNumber,
    code,
    riderName: rider?.name,
    customerUserId: contact?.customerUserId,
    changeOffered: await changeOfferedFor(job, contact?.customerUserId),
    resend: true,
    occurrence: `resend-${(job.otpResendCount || 0) + 1}`,
  });
}

async function recordAttempt(
  jobId: unknown,
  riderId: unknown,
  input: { reason: DeliveryFailureReason; note?: string; retryAt?: Date },
): Promise<IDeliveryJob> {
  const current = await DeliveryJob.findOne({ _id: jobId, riderId }).select("currency").lean<{ currency?: string } | null>();
  const pay = await extraPaySnapshot(riderId, current?.currency || "USD", "attempt");
  const job = await DeliveryJob.findOneAndUpdate(
    {
      _id: jobId,
      riderId,
      status: { $in: [DELIVERY_JOB_STATUS.PICKED_UP, DELIVERY_JOB_STATUS.FAILED_ATTEMPT] },
      $expr: {
        $lt: [
          { $size: { $ifNull: ["$attempts", []] } },
          { $ifNull: ["$attemptLimit", 1] },
        ],
      },
    },
    {
      $push: {
        attempts: { at: new Date(), reason: input.reason, note: input.note, retryAt: input.retryAt, pay },
        history: historyEvent("attempt_failed", riderId, input.reason),
      },
      $set: { status: DELIVERY_JOB_STATUS.FAILED_ATTEMPT },
    },
    { new: true },
  );
  if (!job) throw new ConflictError("This job has changed or its delivery attempts are exhausted. Refresh the job before continuing.", { reason: "JOB_CHANGED" });

  await payForFailedAttempt(job, job.attempts.length);

  const order = await Order.findById(job.orderId).select("customerId guestEmail").lean();
  if (order) {
    const contact = await resolveOrderContact(order);
    await notifyCustomerOfFailedAttempt({
      orderId: job.orderId,
      orderNumber: job.orderNumber,
      reason: input.reason,
      canRetry: job.attempts.length < job.attemptLimit,
      retryAt: input.retryAt ?? null,
      attemptNumber: job.attempts.length,
      customerUserId: contact.customerUserId,
    });
  }
  return job.toObject();
}

export async function failJob(
  jobId: unknown,
  riderId: unknown,
  input: { reason: DeliveryFailureReason; note?: string; retryAt?: string },
): Promise<IDeliveryJob> {
  await connectDB();
  // A failed attempt at the door of an order that no longer exists would tell
  // the customer a delivery they cancelled had failed. The parcel goes back.
  const open = await DeliveryJob.findOne({
    _id: jobId,
    riderId,
    status: { $in: [DELIVERY_JOB_STATUS.PICKED_UP, DELIVERY_JOB_STATUS.FAILED_ATTEMPT] },
  })
    .select("orderId subOrderId")
    .lean<Pick<IDeliveryJob, "orderId" | "subOrderId"> | null>();
  if (open) await assertConsignmentNotCancelled(open);
  const attempted = await recordAttempt(jobId, riderId, {
    reason: input.reason,
    note: input.note,
    retryAt: input.retryAt ? new Date(input.retryAt) : undefined,
  });
  // The job stays with the rider (it ends in a delivery or a return), so no slot is released.
  triggerDispatch("job_failed", { branchId: attempted.branchId });
  await auditJobAction(
    attempted,
    riderId,
    `Delivery attempt ${attempted.attempts.length} failed for order ${attempted.orderNumber}.`,
    { event: "attempt_failed", reason: input.reason },
  );
  return attempted;
}

export async function returnJob(jobId: unknown, riderId: unknown): Promise<IDeliveryJob> {
  await connectDB();
  const existing = await DeliveryJob.findOne({ _id: jobId, riderId }).select(
    "status attempts attemptLimit orderId subOrderId",
  );
  if (!existing) throw new NotFoundError("Job");
  // Two ways a parcel goes back: its attempts ran out, or its order was
  // cancelled while the rider had it, and then there is nothing to wait for.
  const inTransit =
    existing.status === DELIVERY_JOB_STATUS.PICKED_UP || existing.status === DELIVERY_JOB_STATUS.FAILED_ATTEMPT;
  const orderCancelled = inTransit && (await isConsignmentCancelled(existing));
  const attemptsRanOut =
    existing.status === DELIVERY_JOB_STATUS.FAILED_ATTEMPT && existing.attempts.length >= existing.attemptLimit;
  if (!orderCancelled && !attemptsRanOut) {
    throw new ConflictError("This job has not reached its failed-attempt limit yet.", {
      reason: "ATTEMPT_LIMIT_NOT_REACHED",
    });
  }
  const job = await runRiderTransaction("delivery.return", async (session) => {
    const returned = await DeliveryJob.findOneAndUpdate(
    { _id: jobId, riderId, status: existing.status },
    {
      $set: { status: DELIVERY_JOB_STATUS.RETURNED, returnedAt: new Date() },
      $unset: { otpCipher: "" },
      $push: { history: historyEvent("returned", riderId, orderCancelled ? "order_cancelled" : undefined) },
    },
    { new: true, session },
  );
    if (returned) await releaseRiderSlot(riderId, session);
    return returned;
  });
  if (!job) throw new ConflictError("This job has already changed.", { reason: "JOB_CHANGED" });
  await notifyStoreOfReturn({
    jobId: job._id,
    orderNumber: job.orderNumber,
    branchName: job.branchName,
    attempts: job.attempts.length,
    orderCancelled,
  });
  triggerDispatch("job_returned", { branchId: job.branchId });
  await auditJobAction(job, riderId, `Returned order ${job.orderNumber} to the store.`, {
    event: "returned",
    ...(orderCancelled ? { reason: "order_cancelled" } : {}),
  });
  return job.toObject();
}

/** A signed-in order's email comes from its customer's `User`; a guest
 *  order carries its own `guestEmail` directly. */
async function resolveOrderContact(order: {
  customerId?: unknown;
  guestEmail?: string | null;
  shippingAddress?: { phone?: string | null; country?: string | null } | null;
}): Promise<{ customerUserId: string | null; email: string | null; phone: string | null; country: string | null }> {
  let email = order.guestEmail ?? null;
  let customerUserId: string | null = null;
  if (order.customerId) {
    const user = await User.findById(order.customerId).select("email").lean<{ email?: string } | null>();
    if (user) {
      customerUserId = String(order.customerId);
      email = user.email ?? email;
    }
  }
  return {
    customerUserId,
    email,
    phone: order.shippingAddress?.phone ?? null,
    country: order.shippingAddress?.country ?? null,
  };
}


/**
 * Marks the order's consignment delivered, if it is not already, taking it
 * through any step it has not been through (a parcel the store never moved to
 * shipped). Safe to call twice.
 *
 * The store's own rider is the store's courier, and the cash the rider took
 * is the store's collection: a cash order whose last parcel this was is
 * settled paid here. The order code settles it itself only when the sellers
 * collect their own cash (`vendorDeliverySettlesCod`); where the store
 * collects, the courier's delivery is the confirmation. Claim-based, so a
 * second call settles nothing twice.
 */
async function ensureOrderConsignmentDelivered(job: IDeliveryJob): Promise<void> {
  await moveConsignment(job, ORDER_STATUS.DELIVERED, { path: `/jobs/${String(job._id)}/deliver` });
  const { settleCodOnDelivery } = await import("@/lib/orders/cod-collection");
  await settleCodOnDelivery(job.orderId);
}

/** How far back a parcel of the same order still counts as the same drop. */
const DROP_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * What the rider was already paid for earlier parcels of this order (module
 * spec §7, "One drop, one fixed part"): the fixed and distance parts are paid
 * once for a drop, the commission on each parcel, and the plan's minimum and
 * maximum apply to the drop as a whole.
 */
async function paidDropOf(job: Pick<IDeliveryJob, "_id" | "orderId" | "riderId">): Promise<PaidDrop | undefined> {
  const query = DeliveryJob.find({
    orderId: job.orderId,
    riderId: job.riderId,
    status: DELIVERY_JOB_STATUS.DELIVERED,
    _id: { $ne: job._id },
    // Together means on the same trip: a parcel of the same order the rider
    // delivered days ago was a drop of its own.
    deliveredAt: { $gte: new Date(Date.now() - DROP_WINDOW_MS) },
  }).select("pay");
  const session = financeSession();
  if (session) query.session(session);
  const earlier = await query.lean<Array<{ pay?: { amount: number; breakdown: { fixed: number; commission: number; distance: number } } }>>();
  const paid = earlier.filter((entry) => entry.pay);
  if (paid.length === 0) return undefined;
  return {
    paid: paid.reduce((sum, entry) => sum + entry.pay!.amount, 0),
    fixedAndDistance: paid.reduce((sum, entry) => sum + entry.pay!.breakdown.fixed + entry.pay!.breakdown.distance, 0),
    commission: paid.reduce((sum, entry) => sum + entry.pay!.breakdown.commission, 0),
  };
}

export interface DeliverJobInput {
  otp?: string;
  cashCollected?: number;
  /** What the customer handed over, when it was more than is due (cash change). */
  cashReceived?: number;
  /**
   * Of the change, the part the rider adds to the customer's store wallet: held
   * as cash like the rest, issued as store credit. Needs the customer's code.
   */
  changeToWallet?: number;
  recipientName?: string;
  note?: string;
  /** Private storage key of the proof photo, already resolved from the rider's upload. */
  proofPhotoKey?: string;
  /**
   * A dispatcher confirming the delivery without the customer's code, with a
   * written reason (module spec §5). Set by the dispatcher's route, never by
   * the rider's.
   */
  otpOverride?: { by: unknown; reason: string };
}

export async function deliverJob(
  jobId: unknown,
  riderId: unknown,
  input: DeliverJobInput,
): Promise<IDeliveryJob> {
  await connectDB();
  const job = await DeliveryJob.findOne({
    _id: jobId,
    riderId,
    status: { $in: [DELIVERY_JOB_STATUS.PICKED_UP, DELIVERY_JOB_STATUS.FAILED_ATTEMPT] },
  }).select("+otpHash");
  if (!job) {
    const already = await DeliveryJob.findOne({ _id: jobId, riderId, status: DELIVERY_JOB_STATUS.DELIVERED });
    if (already) {
      await ensureOrderConsignmentDelivered(already.toObject());
      return already.toObject();
    }
    throw new NotFoundError("Job");
  }
  // Before the code is checked and before any money moves: delivering a
  // cancelled order would credit the rider and book cash for a sale that was
  // refunded.
  await assertConsignmentNotCancelled(job);

  const settings = await getSettings();
  const otpRequired =
    !input.otpOverride && (settings.delivery.otpRequiredFor === "all" || job.amountDue > 0);

  // "Proof photo: required" (Settings → Delivery) means no delivery without one.
  // A dispatcher confirming without the code has no photo to give.
  if (settings.delivery.proofPhoto === "required" && !input.proofPhotoKey && !input.otpOverride) {
    throw new ConflictError("A photo of the delivered parcel is required.", { reason: "PHOTO_REQUIRED" });
  }

  // Change into the customer's wallet: every rule that can be checked before the
  // code is, so a refusal burns none of the customer's attempts. The code itself
  // is still checked below (`otpRequired`); a dispatcher's override is no code.
  let change = 0;
  let changeCustomerId: string | null = null;
  if (Number(input.changeToWallet) > 0) {
    const changeOrder = await Order.findById(job.orderId).select("customerId").lean<{ customerId?: unknown } | null>();
    const account = changeOrder?.customerId
      ? await User.findById(changeOrder.customerId).select("_id").lean<{ _id: unknown } | null>()
      : null;
    changeCustomerId = account ? String(account._id) : null;
    change = checkCashChange({
      changeToWallet: input.changeToWallet,
      cashReceived: input.cashReceived,
      amountDue: job.amountDue,
      currency: job.currency,
      settings: settings.storeCredit?.cashChange,
      registered: Boolean(changeCustomerId),
      withCode: otpRequired,
    });
  }

  if (otpRequired) {
    if (job.otpLockedUntil && job.otpLockedUntil > new Date()) {
      throw new ConflictError("Too many wrong codes — send a new one.", {
        reason: "OTP_LOCKED",
        attemptsRemaining: 0,
        lockedUntil: job.otpLockedUntil.toISOString(),
      });
    }
    if (!input.otp) {
      throw new ValidationError({ otp: ["Enter the customer's delivery code."] });
    }
    if (otpHashFor(jobId, input.otp) !== job.otpHash) {
      const attempts = (job.otpAttempts || 0) + 1;
      const locked = attempts >= OTP_MAX_ATTEMPTS;
      const lockedUntil = locked ? new Date(Date.now() + OTP_LOCK_MINUTES * 60_000) : undefined;
      await DeliveryJob.updateOne(
        { _id: jobId },
        {
          $set: {
            otpAttempts: attempts,
            ...(lockedUntil ? { otpLockedUntil: lockedUntil } : {}),
          },
        },
      );
      throw new ConflictError(
        locked ? "Too many wrong codes — send a new one." : "That code is wrong.",
        {
          reason: locked ? "OTP_LOCKED" : "WRONG_OTP",
          attemptsRemaining: Math.max(0, OTP_MAX_ATTEMPTS - attempts),
          ...(lockedUntil ? { lockedUntil: lockedUntil.toISOString() } : {}),
        },
      );
    }
  }

  if (job.amountDue > 0 && input.cashCollected !== job.amountDue) {
    // The door's cash does not match what is owed: this is a failed attempt,
    // not a validation error (module spec §6).
    return recordAttempt(jobId, riderId, { reason: DELIVERY_FAILURE_REASON.NOT_ENOUGH_CASH });
  }

  const plan = await planForRider(riderId, settings);
  const order = await Order.findById(job.orderId).select("subOrders total refundedTotal tip").lean();
  const consignment = order?.subOrders?.find(
    (candidate: { _id: unknown }) => String(candidate._id) === String(job.subOrderId),
  );
  // The customer's online tip for this parcel is the rider's in full (module
  // spec §10), booked with the pay in the same transaction.
  const tipOwed = order && consignment ? tipOwedAtDelivery(order, consignment) : 0;

  // The plan's charge on this job (optional, off by default): taken from the rider's earnings with the pay.
  const commission = riderFeeAmount(plan?.riderFee, consignment?.shippingCost || 0, job.currency);

  const deliveredAt = new Date();
  // What the rider holds at the end of the delivery: the sale's cash and the change they keep for the customer's wallet.
  const cashHeldNow = quantizeToCurrency((input.cashCollected ?? 0) + change, job.currency);
  // Set inside the operation's work, which the compiler cannot see.
  let changeLotId = null as string | null;
  if (change > 0 && changeCustomerId) await openCashChangeAccount(changeCustomerId, job.currency);
  const outcome = await runFinanceOperation({
    action: "rider_delivery:deliver",
    riderWrite: true,
    actorId: String(riderId),
    requestKey: String(jobId),
    fingerprint: { jobId: String(jobId), otp: Boolean(input.otp), cashCollected: input.cashCollected ?? null, change },
    work: async () => {
      const session = financeSession();
      // Saving the consignment in this transaction serializes cancellation
      // and sibling deliveries before any pay or cash is recorded.
      await moveConsignment(job, ORDER_STATUS.DELIVERED, { path: `/jobs/${String(job._id)}/deliver` });
      const breakdown = plan
        ? calculateRiderPay(plan, {
            distanceKm: job.distanceKm,
            deliveryCharge: consignment?.shippingCost || 0,
            orderValue: consignment?.subtotal || 0,
            currency: job.currency,
            zoneId: job.zoneId,
          }, await paidDropOf(job))
        : { fixed: 0, commission: 0, distance: 0, total: 0 };
      const updated = await DeliveryJob.findOneAndUpdate(
        { _id: jobId, status: { $in: [DELIVERY_JOB_STATUS.PICKED_UP, DELIVERY_JOB_STATUS.FAILED_ATTEMPT] } },
        {
          $set: {
            status: DELIVERY_JOB_STATUS.DELIVERED,
            active: false,
            deliveredAt,
            ...(job.amountDue > 0 ? { cashCollected: cashHeldNow } : {}),
            // Field by field: the proof may already hold a photo or an override.
            ...(input.recipientName ? { "proof.recipientName": input.recipientName } : {}),
            ...(input.note ? { "proof.note": input.note } : {}),
            ...(input.proofPhotoKey ? { "proof.photoKey": input.proofPhotoKey, "proof.photoAt": deliveredAt } : {}),
            ...(input.otpOverride
              ? { "proof.otpOverride": { reason: input.otpOverride.reason, by: input.otpOverride.by, at: deliveredAt } }
              : {}),
            pay: plan
              ? {
                  amount: breakdown.total,
                  currency: job.currency,
                  planId: plan.id,
                  planVersion: plan.updatedAt,
                  breakdown,
                  book: job.book,
                }
              : undefined,
          },
          // The encrypted copy of the code ends with the job.
          $unset: { otpCipher: "" },
          $push: {
            history: historyEvent(
              "delivered",
              input.otpOverride ? input.otpOverride.by : riderId,
              input.otpOverride
                ? `code overridden: ${input.otpOverride.reason}`
                : change > 0
                  ? `change to wallet: ${change}`
                  : undefined,
            ),
          },
        },
        { new: true, session: session ?? undefined },
      );
      if (!updated) throw new ConflictError("This job has already changed.", { reason: "JOB_CHANGED" });
      await releaseRiderSlot(riderId, session);

      let tipPostings: ReturnType<typeof riderWalletEntryPostings> = [];
      let commissionPostings: ReturnType<typeof riderWalletEntryPostings> = [];
      let changePostings: ReturnType<typeof storeCreditPostings> = [];
      // Inside the finance transaction, or inside a rider operation allowed to run without one.
      if (session || financeWithoutTransaction()) {
        if (breakdown.total > 0) {
          await recordWalletEntry(
            {
              riderId,
              type: RIDER_WALLET_ENTRY_TYPE.DELIVERY_PAY,
              amount: breakdown.total,
              currency: job.currency,
              earningsDelta: breakdown.total,
              cashHeldDelta: 0,
              book: job.book,
              jobId,
              orderId: job.orderId,
              plan: plan
                ? {
                    id: plan.id,
                    version: plan.updatedAt,
                    breakdown: { fixed: breakdown.fixed, commission: breakdown.commission, distance: breakdown.distance },
                  }
                : undefined,
              key: `rider-wallet:${String(jobId)}:pay`,
            },
            session,
          );
        }
        if (commission > 0) {
          const commissionKey = `rider-wallet:${String(jobId)}:commission`;
          const written = await recordWalletEntry(
            {
              riderId,
              type: RIDER_WALLET_ENTRY_TYPE.COMMISSION,
              amount: commission,
              currency: job.currency,
              earningsDelta: -commission,
              cashHeldDelta: 0,
              book: job.book,
              jobId,
              orderId: job.orderId,
              key: commissionKey,
            },
            session,
          );
          if (written.created && written.entryId) {
            commissionPostings = riderWalletEntryPostings({
              key: commissionKey,
              id: written.entryId,
              type: RIDER_WALLET_ENTRY_TYPE.COMMISSION,
              amount: commission,
              currency: job.currency,
              book: job.book,
              occurredAt: deliveredAt,
            });
          }
        }
        if (job.amountDue > 0 && input.cashCollected) {
          await recordWalletEntry(
            {
              riderId,
              type: RIDER_WALLET_ENTRY_TYPE.CASH_COLLECTED,
              amount: cashHeldNow,
              currency: job.currency,
              earningsDelta: 0,
              cashHeldDelta: cashHeldNow,
              jobId,
              key: `rider-wallet:${String(jobId)}:cash`,
            },
            session,
          );
        }
        // The change is cash the rider holds for the store and credit the store
        // owes the customer: the lot and the ledger entry carry the same amount.
        if (change > 0 && changeCustomerId) {
          const lot = await issueCashChangeCredit({
            customerId: changeCustomerId,
            jobId,
            orderId: job.orderId,
            orderNumber: job.orderNumber,
            riderId,
            amount: change,
            currency: job.currency,
            session,
          });
          changeLotId = String(lot._id);
          changePostings = storeCreditPostings({
            kind: "cash_change",
            id: lot._id,
            amount: change,
            currency: job.currency,
            date: deliveredAt,
            ref: job.orderNumber ? String(job.orderNumber) : null,
          });
        }
        if (tipOwed > 0) {
          // The consignment is claimed first: the customer's refund claims it the
          // other way round, so the tip is the rider's or the customer's, never both.
          const claimed = await Order.updateOne(
            {
              _id: job.orderId,
              subOrders: {
                $elemMatch: {
                  _id: job.subOrderId,
                  tip: { $gt: 0 },
                  tipPaidAt: { $exists: false },
                  tipRefundedAt: { $exists: false },
                  tipRefundClaimedAt: { $exists: false },
                },
              },
            },
            { $set: { "subOrders.$.tipPaidAt": deliveredAt } },
            { session },
          );
          if (claimed.modifiedCount) {
            const written = await recordWalletEntry(
              {
                riderId,
                type: RIDER_WALLET_ENTRY_TYPE.TIP,
                amount: tipOwed,
                currency: job.currency,
                earningsDelta: tipOwed,
                cashHeldDelta: 0,
                book: job.book,
                jobId,
                orderId: job.orderId,
                key: `rider-wallet:${String(jobId)}:tip`,
              },
              session,
            );
            if (written.created && written.entryId) {
              tipPostings = riderWalletEntryPostings({
                key: `rider-wallet:${String(jobId)}:tip`,
                id: written.entryId,
                type: RIDER_WALLET_ENTRY_TYPE.TIP,
                amount: tipOwed,
                currency: job.currency,
                book: job.book,
                occurredAt: deliveredAt,
              });
            }
          }
        }
      }

      return {
        result: updated.toObject(),
        postings: [
          ...(breakdown.total > 0
            ? riderDeliveryEarningsPostings({
                _id: jobId,
                riderId,
                book: job.book,
                pay: { amount: breakdown.total, currency: job.currency },
                deliveredAt,
              })
            : []),
          ...tipPostings,
          ...commissionPostings,
          ...changePostings,
        ],
        sourceId: jobId,
        vendorId: job.vendorId,
      };
    },
  });

  const deliveredJob = outcome.data as IDeliveryJob;
  if (tipOwed > 0) await clearTipHeldFlag(job.orderId);
  if (commission > 0) {
    await audit(
      { userId: String(riderId), userRole: USER_ROLES.RIDER },
      {
        action: "COMMISSION_CHARGED",
        resource: "riderWallet",
        resourceId: String(jobId),
        resourceName: deliveredJob.orderNumber ? String(deliveredJob.orderNumber) : undefined,
        subjectUserId: String(riderId),
        changes: { summary: `Charged ${commission} ${job.currency} commission on order ${deliveredJob.orderNumber}.` },
        metadata: { riderId: String(riderId), jobId: String(jobId), planId: plan?.id },
      },
    );
  }
  if (change > 0 && changeCustomerId && changeLotId) {
    await notifyCustomerOfChange({
      customerUserId: changeCustomerId,
      lotId: changeLotId,
      orderId: job.orderId,
      orderNumber: job.orderNumber,
      amount: change,
      currency: job.currency,
    });
  }
  triggerDispatch("job_finished", { branchId: deliveredJob.branchId });
  await ensureOrderConsignmentDelivered(deliveredJob);
  await afterDelivery(riderId, deliveredJob, settings.delivery.cashLimit).catch((error) =>
    console.error("Delivery bookkeeping failed after the delivery", jobId, error),
  );
  await auditJobAction(
    deliveredJob,
    riderId,
    `Delivered order ${deliveredJob.orderNumber}.${change > 0 ? ` Added ${change} ${job.currency} of change to the customer's wallet.` : ""}`,
    {
      event: "delivered",
      ...(input.otpOverride ? { otpOverride: true } : {}),
      ...(change > 0 ? { changeToWallet: change } : {}),
    },
    input.otpOverride?.by,
  );
  return deliveredJob;
}

/**
 * What follows a delivery, none of it part of the delivery itself: when the
 * rider last delivered (auto-assign's tie-break, dispatch.ts), and a reminder
 * to hand cash over once what they hold reaches their limit.
 */
async function afterDelivery(riderId: unknown, job: IDeliveryJob, storeCashLimit: number): Promise<void> {
  const profile = await RiderProfile.findOneAndUpdate(
    { userId: riderId },
    { $set: { lastDeliveredAt: job.deliveredAt ?? new Date() } },
    { new: true },
  )
    .select("cashLimit")
    .lean<{ cashLimit?: number } | null>();
  if (!(job.amountDue > 0)) return;
  const cashLimit = profile?.cashLimit ?? storeCashLimit;
  if (!(cashLimit > 0)) return;
  const wallet = await getRiderWallet(riderId);
  if (wallet.cashHeld >= cashLimit) {
    await notifyRiderOfCashLimit({
      riderId,
      cashHeld: wallet.cashHeld,
      cashLimit,
      currency: wallet.currency || job.currency,
    });
  }
}
