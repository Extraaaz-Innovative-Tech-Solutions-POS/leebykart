import { NotFoundError } from "@/lib/api/errors";
import { PayPlan } from "@/contracts/mobile/rider/v1/pay-plan";
import { defineRoute } from "@/lib/api-core/registry";
import { getSettings } from "@/models/settings.model";
import { requireActiveRider } from "@/lib/delivery/rider-authz";
import { resolveRiderPayPlan } from "@/lib/delivery/pay-engine";

export const riderPayPlanRoute = defineRoute({
  id: "pay-plan.get",
  method: "GET",
  path: "/pay-plan",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:pay-plan", preset: "lenient" },
  demo: "default",
  output: PayPlan,
  handler: async ({ session }) => {
    const rider = await requireActiveRider(session);
    const settings = await getSettings();
    const plan = resolveRiderPayPlan(settings.riderPay.plans, rider.payPlanId);
    if (!plan) throw new NotFoundError("Pay plan");
    return {
      name: plan.name,
      currency: settings.general.defaultCurrency,
      fixed: plan.fixed,
      commissionPercent: plan.commissionPercent,
      perKm: plan.perKm,
      includedKm: plan.includedKm,
      minimum: plan.minimum ?? undefined,
      maximum: plan.maximum ?? undefined,
    };
  },
});
