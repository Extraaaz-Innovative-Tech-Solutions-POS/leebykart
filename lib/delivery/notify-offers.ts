import type { Types } from "mongoose";
import { ADMIN_AREA_PERMISSIONS as A } from "@/config/team-permissions.config";
import { OFFER_PUSH_TYPE } from "@/contracts/mobile/rider/v1/offers";
import { connectDB } from "@/lib/db";
import { createNotification, notifyTeamMembers } from "@/lib/notifications/notifications";
import { withLocalePrefix } from "@/lib/notifications/notification-link";
import { sendNativePush, type NativePushMessage } from "@/lib/notifications/push-native";
import { resolveExpoAccessToken } from "@/lib/settings/credentials";
import { PushSubscription, PushTicket } from "@/models";
import { NotificationType } from "@/models/notification.model";
import { getSettings } from "@/models/settings.model";
import { deliveryCopy, riderLocale } from "./copy";

/**
 * What the offer lifecycle sends (Delivery v2, PLAN §4.1, §4.4). A new offer is
 * an in-app row for the rider and a native push of type `job_offered` carrying
 * `data.jobId` (the contract's `OFFER_PUSH_TYPE`), so the Rider app opens the
 * offer card; the team is told once when a job ran out of riders to ask. A
 * notification never fails the step that caused it.
 */

/** The rider told that a job is offered to them, in their own language. */
export async function notifyRiderOfOffer(params: {
  riderId: unknown;
  job: { _id: unknown; orderNumber?: string | null; branchName?: string | null };
  expiresAt: Date;
}): Promise<void> {
  try {
    const locale = await riderLocale(params.riderId);
    const say = await deliveryCopy(locale);
    const jobId = String(params.job._id);
    const title = say("rider.offered.title");
    const message = say(params.job.branchName ? "rider.offered.messageAt" : "rider.offered.message", {
      order: params.job.orderNumber ?? "",
      branch: params.job.branchName ?? "",
    });
    const link = "/rider/jobs";
    // The row is the in-app record; the push below carries the offer's own type.
    const row = await createNotification({
      userId: String(params.riderId),
      type: NotificationType.DELIVERY_JOB,
      title,
      message,
      link,
      data: { event: "job_offered", jobId, expiresAt: params.expiresAt.toISOString() },
      sendPush: false,
    });
    await pushToRiderApp(String(params.riderId), {
      title,
      body: message,
      link,
      jobId,
      notificationId: row ? String((row as { _id: unknown })._id) : undefined,
    });
  } catch (error) {
    console.error("Failed to notify the rider about an offer", params.job._id, error);
  }
}

/** The push to the rider's installs of the Rider app. Dead installs are retired. */
async function pushToRiderApp(
  riderId: string,
  push: { title: string; body: string; link: string; jobId: string; notificationId?: string },
): Promise<void> {
  await connectDB();
  const devices = (await PushSubscription.find({
    userId: riderId,
    isActive: true,
    platform: { $in: ["ios", "android"] },
    app: "rider",
  })
    .select("_id deviceToken locale")
    .lean()) as unknown as Array<{ _id: Types.ObjectId | string; deviceToken?: string; locale?: string }>;
  const byToken = new Map<string, { _id: Types.ObjectId | string }>();
  const messages: NativePushMessage[] = [];
  for (const device of devices) {
    if (!device.deviceToken) continue;
    byToken.set(device.deviceToken, device);
    messages.push({
      token: device.deviceToken,
      title: push.title,
      body: push.body,
      data: {
        url: withLocalePrefix(push.link, device.locale),
        type: OFFER_PUSH_TYPE,
        jobId: push.jobId,
        notificationId: push.notificationId,
      },
    });
  }
  if (messages.length === 0) return;

  const settings = await getSettings().catch(() => null);
  const tickets = await sendNativePush(messages, { accessToken: resolveExpoAccessToken(settings?.mobileApp?.shop) });
  const accepted = tickets.flatMap((ticket) =>
    ticket.ok && ticket.id ? [{ ticketId: ticket.id, deviceToken: ticket.token }] : [],
  );
  if (accepted.length > 0) await PushTicket.insertMany(accepted, { ordered: false }).catch(() => undefined);
  for (const ticket of tickets) {
    const device = byToken.get(ticket.token);
    if (!device || ticket.ok) continue;
    await PushSubscription.updateOne(
      { _id: device._id },
      ticket.unregistered
        ? { $set: { isActive: false, failedAt: new Date(), failureReason: ticket.error || "Device not registered" } }
        : { $set: { failedAt: new Date(), failureReason: (ticket.error || "Push delivery failed").slice(0, 500) } },
    );
  }
}

/**
 * The people who run dispatch told that a job was offered to as many riders as
 * the store allows (`maxOfferRounds`) and none took it, so someone assigns it.
 * Once per job.
 */
export async function notifyDispatchersDeclinedOut(params: {
  jobId: unknown;
  orderNumber?: string | null;
  branchName?: string | null;
  rounds: number;
}): Promise<void> {
  try {
    const order = params.orderNumber ? `Order #${params.orderNumber}` : "A parcel";
    const where = params.branchName ? ` for ${params.branchName}` : "";
    await notifyTeamMembers({
      permissions: [A.ASSIGN_RIDERS, A.VIEW_DISPATCH],
      type: NotificationType.DELIVERY_JOB,
      title: "A parcel needs a dispatcher",
      message: `${order} was offered to ${params.rounds} rider${params.rounds === 1 ? "" : "s"}${where} and none took it. Assign it to someone.`,
      link: "/admin/dispatch",
      dedupe: { "data.jobId": String(params.jobId), "data.event": "declined_out" },
      data: { jobId: String(params.jobId), event: "declined_out" },
    });
  } catch (error) {
    console.error("Failed to tell the dispatchers a job ran out of riders", params.jobId, error);
  }
}
