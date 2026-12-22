import "server-only";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { successResponse } from "@/lib/api/response";
import { requestOwnEmailVerification } from "@/lib/auth/auth";

/**
 * POST /api/user/referral/verify-email — the referral page's "Send
 * verification email". `/account/refer` gives a link only to a verified
 * email, and a store that does not require verification never mails one, so
 * the shopper had no way to get there. Only the session's own address, and
 * only a path on this store to come back to (a full URL would be an open
 * redirect in the email).
 */
export const POST = withApi(
  { auth: "user", rateLimit: { action: "referral:verify-email", preset: "strict" } },
  async ({ request, session }) => {
    await connectDB();
    if (session.user.emailVerified) return successResponse({ sent: false });

    const body = (await request.json().catch(() => null)) as { callbackURL?: unknown } | null;
    const requested = typeof body?.callbackURL === "string" ? body.callbackURL : "";
    const callbackURL = requested.startsWith("/") && !requested.startsWith("//") ? requested : "/email-verified";

    await requestOwnEmailVerification(session.user.email, callbackURL);
    return successResponse({ sent: true });
  },
);
