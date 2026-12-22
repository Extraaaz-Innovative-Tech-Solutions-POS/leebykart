import * as z from "zod";
import { ValidationError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { assertCanReadParty, ownWallet, parseParty, walletSummary } from "@/lib/extraaaz/ledger";
import { listWallets, walletAdjustment } from "@/lib/extraaaz/wallets";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

const AdjustSchema = z.object({
  type: z.enum(["licence_fee", "top_up"]),
  party: z.string().min(3),
  amountPaise: z.number().int().positive().optional(),
  reference: z.string().trim().min(3).max(80),
  year: z.number().int().min(2024).max(2100).optional(),
});

export const GET = networkRoute("wallets:read", async ({ request, viewer }) => {
  const requested = parseParty(searchParam(request, "party"));
  const own = ownWallet(viewer);
  const party = requested ?? own;
  if (party) await assertCanReadParty(viewer, party);
  const [summary, wallets] = await Promise.all([
    party ? walletSummary(party) : Promise.resolve(null),
    viewer.scope.level === "vendor" ? Promise.resolve([]) : listWallets(viewer),
  ]);
  return successResponse({ summary, own, wallets });
});

export const POST = networkRoute(
  "wallets:adjust",
  async ({ request, viewer, audit }) => {
    const body = await validateBody(request, AdjustSchema);
    const party = parseParty(body.party);
    if (!party) throw new ValidationError({ party: ["Choose a wallet"] });
    await walletAdjustment(viewer, { ...body, party }, audit());
    return successResponse({ ok: true }, body.type === "licence_fee" ? "Licence fee charged" : "Top-up recorded");
  },
  { preset: "strict" },
);
