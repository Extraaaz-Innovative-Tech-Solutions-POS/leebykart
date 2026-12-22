import { ADMIN_AREA_PERMISSIONS as A } from "@/config/team-permissions.config";
import { formatCurrency } from "@/lib/intl/money";
import {
  createNotification,
  notifyOrderCustomerOfDelivery,
  notifyTeamMembers,
} from "@/lib/notifications/notifications";
import { NotificationType } from "@/models/notification.model";
import { getSettings } from "@/models/settings.model";
import { customerLocale, deliveryCopy, formatWhen, riderLocale } from "./copy";
import { resolveTimeZone } from "./periods";

/**
 * Every message the delivery module sends (module spec §13). The customer's
 * and the rider's are written in their own language from the `delivery`
 * namespace (copy.ts); the customer's go through the order notification system,
 * which finds a guest as well as an account and sends by email, text and app
 * as the store has them set up; the team's go to whoever holds the permission
 * to act on them. A notification never fails the change that caused it.
 */

const firstNameOf = (name?: string | null) => (name ?? "").trim().split(/\s+/)[0] ?? "";

/**
 * The customer told that their rider is on the way, with the delivery code, at
 * pickup and on a resend (module spec §5). It reaches the customer on every
 * channel the store can send on, whatever the Order updates matrix says: a
 * cash parcel cannot be handed over without the code.
 */
export async function sendDeliveryOtp(params: {
  orderId: unknown;
  orderNumber?: string | null;
  code: string;
  /** The rider's name; only their first name is ever sent. */
  riderName?: string | null;
  customerUserId?: string | null;
  /** A resend of the code for the same trip rather than the pickup. */
  resend?: boolean;
  /** The same code again, as the rider reaches the door (`remindJobOtp`). */
  reminder?: boolean;
  /** A cash job of a registered customer, in a store that takes change into the wallet: say so beside the code. */
  changeOffered?: boolean;
  /** Tells this send from the last: the pickup time, or the resend count. */
  occurrence: string;
}): Promise<void> {
  try {
    const locale = await customerLocale(params.customerUserId);
    const say = await deliveryCopy(locale);
    const rider = firstNameOf(params.riderName);
    const values = { order: params.orderNumber ?? "", code: params.code, rider };
    const group = params.resend
      ? "customer.codeResent"
      : params.reminder
        ? "customer.atDoor"
        : "customer.onTheWay";
    const hint = params.changeOffered ? ` ${say("customer.changeHint")}` : "";
    await notifyOrderCustomerOfDelivery({
      orderId: String(params.orderId),
      event: "on_the_way",
      type: NotificationType.DELIVERY_OTP,
      title: say(`${group}.title`),
      message:
        (params.resend
          ? say("customer.codeResent.message", values)
          : say(rider ? `${group}.message` : `${group}.messageAnon`, values)) + hint,
      smsMessage: say(`${group}.sms`, values),
      occurrence: params.occurrence,
    });
  } catch (error) {
    console.error("Failed to send the delivery code", params.orderId, error);
  }
}

/**
 * The rider's own notifications, in the Rider app (its `/rider/…` link makes
 * them the Rider app's alone: notification-app.ts): a job assigned to them, by
 * a dispatcher or auto-assign, opens that job; a job taken off them opens the
 * job list, as the job is no longer theirs to open.
 */
export async function notifyRiderOfJob(params: {
  riderId: unknown;
  /**
   * `cancelled`: the order was cancelled before pickup, and the job is gone.
   * `order_cancelled`: it was cancelled while the rider has the parcel, so
   * they should bring it back; sent once per job however often it is raised.
   */
  event: "assigned" | "unassigned" | "cancelled" | "order_cancelled";
  job: { _id: unknown; orderNumber?: string | null; branchName?: string | null };
}): Promise<void> {
  try {
    const say = await deliveryCopy(await riderLocale(params.riderId));
    const values = { order: params.job.orderNumber ?? "", branch: params.job.branchName ?? "" };
    const withBranch = Boolean(params.job.branchName);
    const jobLink = `/rider/jobs/${String(params.job._id)}`;
    const copy = {
      assigned: {
        title: say("rider.assigned.title"),
        message: say(withBranch ? "rider.assigned.messageAt" : "rider.assigned.message", values),
        link: jobLink,
      },
      unassigned: {
        title: say("rider.unassigned.title"),
        message: say("rider.unassigned.message", values),
        link: "/rider/jobs",
      },
      cancelled: {
        title: say("rider.cancelled.title"),
        message: say("rider.cancelled.message", values),
        link: "/rider/jobs",
      },
      order_cancelled: {
        title: say("rider.orderCancelled.title"),
        message: say(withBranch ? "rider.orderCancelled.messageAt" : "rider.orderCancelled.message", values),
        link: jobLink,
      },
    }[params.event];
    await createNotification({
      userId: String(params.riderId),
      type: NotificationType.DELIVERY_JOB,
      ...copy,
      ...(params.event === "order_cancelled"
        ? { dedupe: { type: NotificationType.DELIVERY_JOB, title: copy.title, link: copy.link } }
        : {}),
    });
  } catch (error) {
    console.error("Failed to notify the rider about a delivery job", params.job._id, error);
  }
}

/**
 * The customer told that a delivery attempt failed, why, and when the next one
 * is (module spec §4): in their account, by email and by text as the Order
 * updates matrix and their own switches allow. Each attempt is its own event.
 */
export async function notifyCustomerOfFailedAttempt(params: {
  orderId: unknown;
  orderNumber?: string | null;
  reason: string;
  /** Another attempt will be made; false means the parcel is going back. */
  canRetry: boolean;
  /** When the rider said they would try again. */
  retryAt?: Date | null;
  /** Which attempt this was (1, 2, …). */
  attemptNumber: number;
  customerUserId?: string | null;
}): Promise<void> {
  try {
    const locale = await customerLocale(params.customerUserId);
    const say = await deliveryCopy(locale);
    const settings = await getSettings();
    const known = ["customer_unreachable", "wrong_address", "refused", "not_enough_cash"].includes(params.reason)
      ? params.reason
      : "other";
    const next = !params.canRetry
      ? say("customer.attemptFailed.nextReturn")
      : params.retryAt
        ? say("customer.attemptFailed.nextRetryAt", {
            when: formatWhen(params.retryAt, locale, resolveTimeZone(settings.delivery?.timeZone)),
          })
        : say("customer.attemptFailed.nextRetry");
    const values = {
      order: params.orderNumber ?? "",
      reason: say(`customer.reason.${known}`),
      next,
    };
    await notifyOrderCustomerOfDelivery({
      orderId: String(params.orderId),
      event: "attempt_failed",
      type: NotificationType.DELIVERY_ATTEMPT,
      title: say("customer.attemptFailed.title"),
      message: say("customer.attemptFailed.message", values),
      smsMessage: say("customer.attemptFailed.sms", values),
      occurrence: String(params.attemptNumber),
      settings,
    });
  } catch (error) {
    console.error("Failed to tell the customer about a failed delivery attempt", params.orderId, error);
  }
}

/**
 * The people who run dispatch told that a parcel came back, so one of them
 * confirms its arrival at the branch (module spec §4): after its attempts ran
 * out, or because its order was cancelled while the rider had it.
 */
export async function notifyStoreOfReturn(params: {
  jobId: unknown;
  orderNumber?: string | null;
  branchName?: string | null;
  attempts: number;
  /** The order was cancelled and the rider brought the parcel back, rather than failing at the door. */
  orderCancelled?: boolean;
}): Promise<void> {
  const order = params.orderNumber ? `Order #${params.orderNumber}` : "A parcel";
  const where = params.branchName ? ` to ${params.branchName}` : "";
  await notifyTeamMembers({
    permissions: [A.ASSIGN_RIDERS, A.VIEW_DISPATCH],
    type: NotificationType.DELIVERY_JOB,
    title: "Parcel returned",
    message: params.orderCancelled
      ? `${order} was cancelled, and its parcel is coming back${where}. Confirm it when it arrives.`
      : `${order} is coming back${where} after ${params.attempts} failed attempt${params.attempts === 1 ? "" : "s"}. Confirm it when it arrives.`,
    link: "/admin/dispatch?status=returned",
    dedupe: { "data.jobId": String(params.jobId), "data.event": "returned" },
    data: { jobId: String(params.jobId), event: "returned" },
  });
}

/**
 * The people who run dispatch told that a job has nobody to take it: no
 * eligible rider is on duty for its branch (module spec §13).
 */
export async function notifyDispatchersNoRider(params: {
  jobId: unknown;
  orderNumber?: string | null;
  branchName?: string | null;
}): Promise<void> {
  const order = params.orderNumber ? `Order #${params.orderNumber}` : "A parcel";
  const where = params.branchName ? ` for ${params.branchName}` : "";
  await notifyTeamMembers({
    permissions: [A.ASSIGN_RIDERS, A.VIEW_DISPATCH],
    type: NotificationType.DELIVERY_JOB,
    title: "A parcel needs a rider",
    message: `${order} is waiting, and no eligible rider is on duty${where}.`,
    link: "/admin/dispatch",
    dedupe: { "data.jobId": String(params.jobId), "data.event": "no_rider" },
    data: { jobId: String(params.jobId), event: "no_rider" },
  });
}

/**
 * The rider reminded to hand their cash over, once a delivery brings what
 * they hold to their cash limit: no cash job is given to them past it
 * (dispatch.ts), so they would otherwise stop getting work with no word why.
 */
export async function notifyRiderOfCashLimit(params: {
  riderId: unknown;
  cashHeld: number;
  cashLimit: number;
  currency: string;
}): Promise<void> {
  try {
    const locale = await riderLocale(params.riderId);
    const say = await deliveryCopy(locale);
    const hour = new Date().toISOString().slice(0, 13);
    await createNotification({
      userId: String(params.riderId),
      type: NotificationType.DELIVERY_JOB,
      title: say("rider.cashLimit.title"),
      message: say("rider.cashLimit.message", {
        held: formatCurrency(params.cashHeld, params.currency, locale),
        limit: formatCurrency(params.cashLimit, params.currency, locale),
      }),
      link: "/rider/cash",
      data: { event: "cash_limit", cashHeld: params.cashHeld, hour },
      dedupe: { "data.event": "cash_limit", "data.cashHeld": params.cashHeld, "data.hour": hour },
    });
  } catch (error) {
    console.error("Failed to remind the rider to hand over cash", params.riderId, error);
  }
}

/**
 * The rider told what became of a payout (module spec §13): paid, or marked as
 * not arrived. In their own language; opens their payouts.
 */
export async function notifyRiderOfPayout(params: {
  riderId: unknown;
  event: "paid" | "failed";
  number: string;
  amount: number;
  currency: string;
}): Promise<void> {
  try {
    const locale = await riderLocale(params.riderId);
    const say = await deliveryCopy(locale);
    const group = params.event === "paid" ? "rider.payoutPaid" : "rider.payoutFailed";
    await createNotification({
      userId: String(params.riderId),
      type: NotificationType.DELIVERY_JOB,
      title: say(`${group}.title`),
      message: say(`${group}.message`, {
        number: params.number,
        amount: formatCurrency(params.amount, params.currency, locale),
      }),
      link: "/rider/payouts",
      dedupe: { "data.event": `payout_${params.event}`, "data.number": params.number },
      data: { event: `payout_${params.event}`, number: params.number },
    });
  } catch (error) {
    console.error("Failed to tell the rider about a payout", params.number, error);
  }
}

/** The rider's receipt for cash a cashier took from them (module spec §13). */
export async function notifyRiderOfCashReceived(params: {
  riderId: unknown;
  handoverId: unknown;
  amount: number;
  netted: number;
  shortage: number;
  currency: string;
}): Promise<void> {
  try {
    const locale = await riderLocale(params.riderId);
    const say = await deliveryCopy(locale);
    const money = (value: number) => formatCurrency(value, params.currency, locale);
    await createNotification({
      userId: String(params.riderId),
      type: NotificationType.DELIVERY_JOB,
      title: say("rider.cashReceived.title"),
      message: say(
        params.shortage > 0
          ? "rider.cashReceived.messageShort"
          : params.netted > 0
            ? "rider.cashReceived.messageNetted"
            : "rider.cashReceived.message",
        { amount: money(params.amount), netted: money(params.netted), shortage: money(params.shortage) },
      ),
      link: "/rider/cash",
      dedupe: { "data.event": "cash_received", "data.handoverId": String(params.handoverId) },
      data: { event: "cash_received", handoverId: String(params.handoverId) },
    });
  } catch (error) {
    console.error("Failed to send the rider their cash receipt", params.handoverId, error);
  }
}

/** The people who pay riders told that a rider asked for a payout (module spec §13). */
export async function notifyPayoutRequested(params: {
  payoutId: unknown;
  number: string;
  riderName?: string;
  amount: number;
  currency: string;
}): Promise<void> {
  await notifyTeamMembers({
    permissions: [A.PAY_RIDERS],
    type: NotificationType.DELIVERY_JOB,
    title: "Payout requested",
    message: `${params.riderName || "A rider"} asked for a payout of ${formatCurrency(params.amount, params.currency)} (${params.number}).`,
    link: "/admin/rider-payouts?status=requested",
    dedupe: { "data.payoutId": String(params.payoutId), "data.event": "payout_requested" },
    data: { payoutId: String(params.payoutId), event: "payout_requested" },
  });
}
