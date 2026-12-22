import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { decideWithdrawal } from "@/lib/extraaaz/withdrawals";
import { networkRoute } from "@/lib/extraaaz/route";

const DecideSchema = z.object({
  decision: z.enum(["approve", "pay", "reject"]),
  utr: z.string().trim().max(60).optional(),
  note: z.string().trim().max(500).optional(),
});

export const POST = networkRoute<{ id: string }>(
  "withdrawals:decide",
  async ({ request, params, viewer, audit }) => {
    const body = await validateBody(request, DecideSchema);
    await decideWithdrawal(viewer, params.id, body, audit());
    return successResponse({ ok: true }, body.decision === "pay" ? "Marked paid" : body.decision === "approve" ? "Approved" : "Rejected");
  },
  { preset: "strict" },
);
