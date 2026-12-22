import { NextResponse } from "next/server";
import { getSettings } from "@/models";
import { withApi } from "@/lib/api/handler";
import { checkPlausibleConnection } from "@/lib/analytics/plausible";
import type { PlausibleCheckFailure } from "@/lib/analytics/plausible-config";

/**
 * Each failure in plain English, for logs and API callers. The settings page
 * words them itself from `code` (`admin.settings.analytics.plausible.test.*`).
 */
const FAILURES: Record<PlausibleCheckFailure, { status: number; message: string }> = {
  noDomain: { status: 400, message: "Save the site domain first." },
  noServer: { status: 400, message: "Save your Plausible server address first." },
  unreachable: {
    status: 502,
    message: "Could not reach Plausible. Check the server address and that the server is running.",
  },
  keyOrDomain: {
    status: 400,
    message: "Plausible refused the API key for this domain. Check the key, and that the domain matches the site in Plausible exactly.",
  },
  plan: {
    status: 400,
    message: "This Plausible plan has no Stats API. Move to the Business plan, or remove the key — visits are still counted.",
  },
  locked: {
    status: 400,
    message: "Plausible has locked this site because its subscription is not active.",
  },
  rateLimited: {
    status: 429,
    message: "Plausible is limiting requests from this key. Try again in a few minutes.",
  },
  notPlausible: {
    status: 502,
    message: "That address answered, but not as Plausible. Check the server address.",
  },
  failed: { status: 502, message: "Plausible returned an error. Try again later." },
};

/**
 * POST /api/admin/settings/test-plausible
 *
 * Checks the SAVED Plausible settings — the API key never comes back to the
 * browser, so unsaved edits cannot be tested and the form asks for a save
 * first. Reads only; Plausible's answer is never echoed, just named.
 */
export const POST = withApi(
  {
    auth: "admin",
    demo: "block-mutations",
    rateLimit: { action: "admin:settings:test-plausible", preset: "strict" },
  },
  async () => {
    const settings = await getSettings();
    const result = await checkPlausibleConnection(settings.analytics);

    if (!result.ok) {
      const { status, message } = FAILURES[result.reason];
      return NextResponse.json(
        { success: false, message, code: result.reason },
        { status },
      );
    }
    return NextResponse.json({
      success: true,
      message:
        result.mode === "stats"
          ? `Connected. ${result.visitors} visitors in the last 30 days.`
          : "The tracking script loads. Add an API key to see visitors in Storify.",
      data: result,
    });
  },
);
