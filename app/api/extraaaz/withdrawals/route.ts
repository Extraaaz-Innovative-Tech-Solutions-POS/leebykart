import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { requireActive } from "@/lib/extraaaz/access";
import { listWithdrawals, requestWithdrawal } from "@/lib/extraaaz/withdrawals";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

const RequestSchema = z.object({ amountPaise: z.number().int().positive() });

export const GET = networkRoute("withdrawals:list", async ({ request, viewer }) => {
  return successResponse({ withdrawals: await listWithdrawals(viewer, searchParam(request, "status")) });
});

export const POST = networkRoute(
  "withdrawals:request",
  async ({ request, viewer, audit }) => {
    requireActive(viewer);
    const { amountPaise } = await validateBody(request, RequestSchema);
    return successResponse({ withdrawal: await requestWithdrawal(viewer, amountPaise, audit()) }, "Withdrawal requested", 201);
  },
  { preset: "strict" },
);
