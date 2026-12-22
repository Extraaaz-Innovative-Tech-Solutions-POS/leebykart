import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { customerLoyaltyView } from "@/lib/loyalty/summary";

/**
 * The shopper's own loyalty points: what they can spend, what waits to be
 * released, what the store lets points pay for, and what moved them lately.
 */
export const GET = withApi(
  { auth: "user", rateLimit: { action: "user:loyalty", preset: "lenient" } },
  async ({ session }) => {
    await connectDB();
    return successResponse(await customerLoyaltyView(session.user.id));
  },
);
