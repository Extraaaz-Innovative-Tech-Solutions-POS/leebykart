import { COD_COLLECTED_BY } from "@/config/app.config";
import { getDefaultVendorIds } from "@/lib/finance/post-events";

/**
 * Whether a cart at checkout will have a parcel a store rider carries (module
 * spec §4, §10, §11) — what the delivery pin being required, and the tip being
 * offered, both turn on. The same custody rule as a consignment that exists
 * (lib/delivery/custody.ts, `isConsignmentRiderEligible`), asked before the
 * order does: not for a pickup or a digital cart, and only for parcels the
 * store is responsible for — its own items, and (cash on delivery) sellers'
 * whose cash the store collects. A parcel that gets a courier's label after
 * the order is placed cannot be known here.
 */
export async function checkoutHasRiderParcels(params: {
  deliveryEnabled: boolean;
  pickup: boolean;
  digitalOnly: boolean;
  /** The order vendor of each line of the cart. */
  vendorIds: readonly string[];
  paymentMethod?: string | null;
  /** `Settings.shipping.codCollectedBy`: who collects cash on delivery for sellers. */
  codCollectedByDefault?: string | null;
}): Promise<boolean> {
  if (!params.deliveryEnabled || params.pickup || params.digitalOnly) return false;
  if (!params.vendorIds.length) return false;
  const own = await getDefaultVendorIds();
  if (params.vendorIds.some((id) => own.has(String(id)))) return true;
  return params.paymentMethod === "cod" && params.codCollectedByDefault === COD_COLLECTED_BY.PLATFORM;
}
