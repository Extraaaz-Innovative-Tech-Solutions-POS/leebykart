import { Device, DeviceRemoval, RegisterDeviceRequest } from "@/contracts/mobile/rider/v1/devices";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineRoute } from "@/lib/api-core/registry";
import { requireRiderApplicant } from "@/lib/delivery/applicant-access";
import { registerNativeDevice, unregisterNativeDevice } from "@/lib/notifications/push-devices";
import { isExpoPushToken } from "@/lib/notifications/push-native";

/**
 * POST /devices: this install of the Rider app, for push. Registered as the
 * Rider app's (`app: "rider"`), so it hears the rider's delivery
 * notifications (or an applicant's news of their application) and none of the
 * person's own as a shopper. A token is one
 * device: registering it here takes it from whoever had it.
 */
export const riderDeviceRegisterRoute = defineRoute({
  id: "devices.register",
  method: "POST",
  path: "/devices",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:devices:register", preset: "moderate" },
  demo: "default",
  input: RegisterDeviceRequest,
  output: Device,
  handler: async ({ input, session, locale, client }) => {
    const rider = await requireRiderApplicant(session);
    const token = input.token.trim();
    if (!isExpoPushToken(token)) {
      throw new MobileApiError(400, "VALIDATION_ERROR", "This is not an Expo push token.", {
        errors: { token: ["Send the token getExpoPushTokenAsync() gave: ExponentPushToken[…]."] },
      });
    }
    await registerNativeDevice({
      userId: rider.userId,
      role: session.user.role,
      deviceToken: token,
      platform: input.platform,
      locale,
      userAgent: ["Storify Rider app", client.platform, client.appVersion].filter(Boolean).join(" "),
      app: "rider",
      sessionId: session.sessionId,
    });
    return { token, platform: input.platform, locale };
  },
});

/** The token as the app sent it, percent-encoded or not (`[` and `]` are). */
function tokenFromPath(raw: string): string {
  if (!raw.includes("%")) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * DELETE /devices/{token}: the app signs out on this device, which alone stops
 * receiving the rider's notifications. Any signed-in account may call it, a
 * rider whose access was switched off included: signing out must always stop
 * the device's notifications. Open on a demo store for the same reason.
 */
export const riderDeviceUnregisterRoute = defineRoute({
  id: "devices.unregister",
  method: "DELETE",
  path: "/devices/{token}",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:devices:unregister", preset: "moderate" },
  demo: "allow",
  output: DeviceRemoval,
  handler: async ({ params, session }) => ({
    removed: await unregisterNativeDevice(session.user.id, tokenFromPath(params.token).trim()),
  }),
});
