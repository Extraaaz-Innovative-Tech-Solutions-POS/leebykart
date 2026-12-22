import { NextResponse } from "next/server";
import * as z from "zod";
import { getSettings } from "@/models";
import { DEFAULT_STORE_NAME } from "@/config/branding.config";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { normalizePhoneNumber } from "@/lib/sms/phone";
import { SMS_PROVIDER_LABELS } from "@/lib/sms/provider-names";
import { smsProviderFor } from "@/lib/sms/providers";
import {
  buildNotificationSmsBody,
  isSmsDeliveryConfigured,
  sendSms,
} from "@/lib/sms/sms";

const TestSmsSchema = z.object({ to: z.string().trim().min(1).max(40) });

/**
 * POST /api/admin/settings/test-sms
 *
 * Sends one real text through the SAVED configuration — the credentials never
 * come back to the browser, so unsaved edits cannot be tested, and the form
 * asks for a save first. The message goes through the outbox like any other,
 * to the provider the number is routed to (`smsProviderFor`), so it also shows
 * up in the delivery log with that provider's verdict. The answer names the
 * provider.
 */
export const POST = withApi(
  {
    auth: "admin",
    // Reaches the provider and is billed, so it is refused on a demo and
    // throttled like the other test actions.
    demo: "block-mutations",
    rateLimit: { action: "admin:settings:test-sms", preset: "strict" },
  },
  async ({ request }) => {
    const { to } = await validateBody(request, TestSmsSchema);
    const settings = await getSettings();

    if (!isSmsDeliveryConfigured(settings)) {
      return NextResponse.json(
        {
          success: false,
          message:
            "SMS is not set up yet. Switch it on, save Twilio or MiM SMS with its credentials and a sender, then try again.",
        },
        { status: 400 },
      );
    }

    const phone = normalizePhoneNumber(to, {
      defaultCountry:
        settings.sms?.defaultCountry || settings.shipping?.origin?.country,
    });
    if (!phone) {
      return NextResponse.json(
        {
          success: false,
          message:
            "That is not a valid phone number. Include the country code, e.g. +8801712345678, or set a default country.",
        },
        { status: 400 },
      );
    }

    // Asked here as well as when sending, so a number no provider takes is
    // answered with the reason before a row is written for it.
    const route = smsProviderFor(settings, phone);
    if (!route.provider) {
      return NextResponse.json(
        { success: false, message: route.reason },
        { status: 400 },
      );
    }
    const provider = SMS_PROVIDER_LABELS[route.provider];

    const result = await sendSms({
      to: phone,
      body: buildNotificationSmsBody({
        storeName: settings.general?.storeName?.trim() || DEFAULT_STORE_NAME,
        message: "This is a test message. Your SMS notifications are working.",
      }),
      category: "sms-test",
      settings,
    });

    if (result.status !== "sent") {
      return NextResponse.json(
        {
          success: false,
          message:
            result.error ||
            `${provider} did not accept the message. Check the SMS delivery log for details.`,
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      success: true,
      message: `Test SMS sent to ${phone} through ${provider}.`,
      // The number as it was read and who took it, for the settings page to
      // say in its own words.
      data: { to: phone, provider: route.provider },
    });
  },
);
