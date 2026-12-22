import { RiderProfile } from "@/models/rider-profile.model";
import type { IRiderPayPlan } from "@/models/settings.model";
import { resolveRiderPayPlan } from "./pay-engine";

/**
 * The pay plan a rider earns under: their own `payPlanId`, else the store's
 * default plan, else the first plan; null where the store has written none.
 */
export async function planForRider(
  riderId: unknown,
  settings: { riderPay?: { plans?: IRiderPayPlan[] } | null },
): Promise<IRiderPayPlan | null> {
  if (!settings.riderPay?.plans?.length) return null;
  const profile = await RiderProfile.findOne({ userId: riderId })
    .select("payPlanId")
    .lean<{ payPlanId?: string | null } | null>();
  return resolveRiderPayPlan(settings.riderPay?.plans ?? [], profile?.payPlanId);
}
