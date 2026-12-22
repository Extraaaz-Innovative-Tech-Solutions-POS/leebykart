import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { confirmAffiliatePayoutDetailsChange } from "@/lib/affiliate/payout-details";

/**
 * Public, like an email-verification link: the token itself is the
 * credential, so confirming a payout-details change needs no session — the
 * affiliate may be reading this from a different device than the one they
 * requested the change on.
 */
export const GET = withApi(
  { auth: "optional", rateLimit: { action: "affiliate:payout-details:confirm", preset: "lenient" } },
  async ({ request }) => {
    const token = new URL(request.url).searchParams.get("token") || "";
    if (!token) throw new ValidationError("Missing confirmation token");
    await connectDB();
    const result = await confirmAffiliatePayoutDetailsChange(token);
    if (!result) throw new ValidationError("This link is invalid or has expired");
    return successResponse({ confirmed: true, method: result.method });
  },
);
