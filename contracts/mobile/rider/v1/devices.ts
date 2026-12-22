/**
 * The Rider app's push token: registered after sign-in, removed at sign-out.
 * Only the device that signs out stops receiving notifications.
 *
 * - After sign-in, and whenever Expo hands the app a new token: POST /devices.
 *   The locale in the path is the device's: a notification's link opens in
 *   it. Register again after the rider changes the app's language.
 * - Before signing out: DELETE /devices/{token}, while the session is still
 *   valid. A rider whose access was switched off can still sign out.
 * - Signing the device out from somewhere else (a password reset, an admin
 *   revoking the session) stops its notifications on the server.
 *
 * A device registered here receives the rider's delivery notifications only;
 * the same person's shopper app on the phone keeps its own.
 *
 * A notification arrives with `data: { url, type, notificationId }`, and `url`
 * is a path with the locale in front (the table is `RIDER_PUSH_LINK_PATTERNS`,
 * links.ts). Every push a rider or applicant can get:
 *
 * | `type` | When | `url` |
 * | --- | --- | --- |
 * | `delivery_job` | A job is assigned to them (a dispatcher, or auto-assign) | `/{locale}/rider/jobs/{id}` |
 * | `delivery_job` | A job is taken off them | `/{locale}/rider/jobs` |
 * | `delivery_job` | A job they had was cancelled before pickup, because its order was | `/{locale}/rider/jobs` |
 * | `delivery_job` | An order is cancelled while they hold its parcel: bring it back | `/{locale}/rider/jobs/{id}` |
 * | `delivery_job` | What they hold reached their cash limit: hand it in to get cash jobs again | `/{locale}/rider/cash` |
 * | `delivery_job` | A cashier received their cash (the receipt) | `/{locale}/rider/cash` |
 * | `delivery_job` | A payout was paid, or marked as not arrived | `/{locale}/rider/payouts` |
 * | `delivery_chat` | The customer of one of their jobs sent a chat message (chat.ts) | `/{locale}/rider/jobs/{id}/chat` |
 * | `job_offered` | A job is offered to them: accept or decline before it expires. `data.jobId` names it (`OFFER_PUSH_TYPE`, offers.ts) | `/{locale}/rider/jobs` |
 * | `rider_application` | Their application was received, needs changes, was approved or was rejected | `/{locale}/rider/application` |
 * | `rider_document` | A document is about to expire or has expired, or a renewal was accepted or rejected | `/{locale}/rider/documents` |
 *
 * `GET /notifications` lists the same news, with the same `link`.
 */
import * as z from "zod";

export const DEVICE_PLATFORMS = ["ios", "android"] as const;
export const DevicePlatform = z.enum(DEVICE_PLATFORMS);
export type DevicePlatform = z.infer<typeof DevicePlatform>;

/** POST /devices */
export const RegisterDeviceRequest = z.object({
  /** Expo's push token, as `getExpoPushTokenAsync()` gives it: `ExponentPushToken[…]`. */
  token: z.string().min(1).max(200),
  platform: DevicePlatform,
});
export type RegisterDeviceRequest = z.infer<typeof RegisterDeviceRequest>;

/** The answer to POST /devices. */
export const Device = z.object({
  token: z.string(),
  platform: DevicePlatform,
  /** The locale its notifications' links open in. */
  locale: z.string(),
});
export type Device = z.infer<typeof Device>;

/** The answer to DELETE /devices/{token}: false when it was not registered (nothing to do). */
export const DeviceRemoval = z.object({
  removed: z.boolean(),
});
export type DeviceRemoval = z.infer<typeof DeviceRemoval>;
