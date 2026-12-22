import {
  CustomerLoyalty,
  LOYALTY_ADJUSTMENT_REASONS,
  LOYALTY_TIERS,
  LoyaltyAdjustmentRequest,
} from "@/contracts/mobile/biz/v1/customers";
import { BIZ_ACCESS, grantCan } from "@/lib/api-core/biz/access";
import type { BizWorkspaceGrant } from "@/lib/api-core/biz/actor";
import { bizAppAuditContext } from "@/lib/api-core/biz/audit-context";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineBizRoute } from "@/lib/api-core/registry";
import { toLoyaltyEntry } from "@/lib/api-core/shop/loyalty/routes";
import { ValidationError } from "@/lib/api/errors";
import type { BusinessCustomer } from "@/lib/customers/business-customers";
import { connectDB } from "@/lib/db";
import {
  adjustCustomerLoyalty,
  findLoyaltyProfile,
  readCustomerLoyaltyAdmin,
  type CustomerLoyaltyAdminView,
} from "@/lib/loyalty/customer-loyalty-admin";
import { loyaltyProgramOn } from "@/lib/loyalty/program";
import { requireCustomer } from "./reach";

type Tier = (typeof LOYALTY_TIERS)[number];
const tierOf = (value: string): Tier => ((LOYALTY_TIERS as readonly string[]).includes(value) ? (value as Tier) : "bronze");

/** A store with loyalty switched off has no points to show or change: 404, as `Config.features.loyalty` says. */
async function requireLoyaltyProgram(): Promise<void> {
  if (!(await loyaltyProgramOn())) {
    throw new MobileApiError(404, "NOT_FOUND", "This store does not run loyalty points.");
  }
}

/** The profile a signed-in customer's points live on; a guest has none (404). */
async function loyaltyProfileOf(customer: BusinessCustomer) {
  const profile =
    customer.ref.kind === "account" ? await findLoyaltyProfile({ userId: customer.ref.userId }) : null;
  if (!profile) throw new MobileApiError(404, "NOT_FOUND", "This customer has no loyalty points.");
  return profile;
}

function toCustomerLoyalty(view: CustomerLoyaltyAdminView, workspace: BizWorkspaceGrant): CustomerLoyalty {
  return {
    available: view.balances.available,
    pending: view.balances.pending,
    debt: view.balances.debt,
    tier: tierOf(view.balances.tier),
    tierPoints: view.balances.tierPoints,
    nextTier: view.tier.next ? { tier: tierOf(view.tier.next.tier), pointsNeeded: view.tier.next.pointsNeeded } : null,
    // The store's team reads the reason a change was made by hand; the shopper never does.
    history: view.history.map((row) => ({ ...toLoyaltyEntry(row), ...(row.note ? { note: row.note } : {}) })),
    canAdjust: grantCan(workspace, "ADJUST_LOYALTY"),
  };
}

/**
 * GET /customers/{id}/loyalty: a customer's points, as the website's Loyalty
 * tab reads them (lib/loyalty/customer-loyalty-admin.ts), for a customer this
 * operator can reach (404 otherwise, for a guest, and while the store has
 * loyalty switched off).
 */
export const customerLoyaltyRoute = defineBizRoute({
  id: "customers.loyalty.get",
  method: "GET",
  path: "/customers/{id}/loyalty",
  auth: "user",
  ...BIZ_ACCESS.VIEW_LOYALTY,
  cache: { kind: "private" },
  etag: true,
  rateLimit: { bucket: "biz:customers:read", preset: "lenient" },
  output: CustomerLoyalty,
  handler: async ({ params, session, workspace, scope }) => {
    await connectDB();
    await requireLoyaltyProgram();
    const { customer } = await requireCustomer(params.id, { session, workspace, scope });
    const profile = await loyaltyProfileOf(customer);
    return toCustomerLoyalty(await readCustomerLoyaltyAdmin(String(profile._id), profile), workspace);
  },
});

/**
 * POST /customers/{id}/loyalty: give or take back points by hand, as the
 * website's Loyalty tab does (`adjustCustomerLoyalty`): one ledger entry per
 * Idempotency-Key (the key is the ledger's request id too), and a log entry.
 */
export const customerLoyaltyAdjustRoute = defineBizRoute({
  id: "customers.loyalty.adjust",
  method: "POST",
  path: "/customers/{id}/loyalty",
  auth: "user",
  ...BIZ_ACCESS.ADJUST_LOYALTY,
  cache: { kind: "private" },
  rateLimit: { bucket: "biz:customers:loyalty", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  input: LoyaltyAdjustmentRequest,
  output: CustomerLoyalty,
  reasons: { values: LOYALTY_ADJUSTMENT_REASONS },
  handler: async ({ input, params, session, workspace, scope, client, requestId, locale }) => {
    await connectDB();
    await requireLoyaltyProgram();
    const { customer } = await requireCustomer(params.id, { session, workspace, scope });
    const profileId = String((await loyaltyProfileOf(customer))._id);
    let view: CustomerLoyaltyAdminView | null;
    try {
      view = await adjustCustomerLoyalty({
        profileId,
        points: input.points,
        reason: input.reason,
        countsTowardTier: input.countsTowardTier,
        // Required on this route: the pipeline refuses a request without one.
        requestId: client.idempotencyKey ?? String(requestId),
        actorId: session.user.id,
        auditContext: bizAppAuditContext({
          session,
          client,
          requestId,
          locale,
          method: "POST",
          path: `/customers/${params.id}/loyalty`,
        }),
      });
    } catch (error) {
      if (error instanceof ValidationError) {
        throw new MobileApiError(400, "VALIDATION_ERROR", error.message, {
          reason: "NOT_ENOUGH_POINTS",
          errors: { points: [error.message] },
        });
      }
      throw error;
    }
    if (!view) throw new MobileApiError(404, "NOT_FOUND", "This customer has no loyalty points.");
    return toCustomerLoyalty(view, workspace);
  },
});
