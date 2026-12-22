import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { RiderWalletEntry } from "@/models/rider-wallet-entry.model";
import { getRiderWallet } from "@/lib/delivery/wallet";

/**
 * GET /api/admin/riders/[id]/wallet — a rider's balances and their latest
 * statement lines (module spec §8), for whoever may see rider pay.
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:wallet" } },
  async ({ params }) => {
    const { id } = params;
    if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Rider");
    await connectDB();
    const [wallet, entries] = await Promise.all([
      getRiderWallet(id),
      RiderWalletEntry.find({ riderId: id })
        .select("type amount currency earningsDelta cashHeldDelta jobId note createdAt")
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);
    return successResponse({ wallet, entries });
  },
);
