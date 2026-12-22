import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError, ValidationError } from "@/lib/api/errors";
import { quoteCashHandover } from "@/lib/delivery/cash-handover";

/**
 * GET /api/admin/riders/[id]/handovers/preview?net=1&amount=… — what a handover
 * would do: the cash to count, the pay it would net and what the rider would
 * still hold (module spec §6, "the amount comes from the system, not from
 * typing").
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:handovers:preview" } },
  async ({ request, params }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Rider");
    const search = request.nextUrl.searchParams;
    const amountText = search.get("amount");
    const amount = amountText === null || amountText === "" ? undefined : Number(amountText);
    if (amount !== undefined && (!Number.isFinite(amount) || amount < 0)) {
      throw new ValidationError({ amount: ["Enter the amount counted."] });
    }
    const net = search.get("net");
    return successResponse(
      await quoteCashHandover({
        riderId: params.id,
        amount,
        net: net === null ? undefined : net === "1" || net === "true",
      }),
    );
  },
);
