import { COD_COLLECTED_BY } from "@/config/app.config";
import { getDefaultVendorIds } from "@/lib/finance/post-events";
import { liveCarrierShipmentFilter } from "@/lib/orders/delivery-attestation";
import { DeliveryJob, OPEN_DELIVERY_JOB_STATUSES } from "@/models/delivery-job.model";
import { Shipment } from "@/models/shipment.model";
import { consignmentHasPhysicalItems } from "@/lib/shipping/carriers/physical-lines";

/**
 * Whether a store rider may be given this consignment (module spec §4, §20's
 * "custody guard"): "Store riders only take parcels the store is responsible
 * for: the store's own items, and sellers' items that the store delivers and
 * collects payment for. A parcel a seller delivers with their own fleet is
 * refused."
 *
 * There is no `fulfilledBy`/`deliveryMethod` field on a consignment (nothing
 * in this codebase records who physically delivers it — only who holds the
 * MONEY: `codCollectedBy`, frozen at checkout). For a cash-on-delivery
 * consignment that is exactly the signal the spec describes. A PREPAID
 * marketplace consignment has no equivalent flag yet — nothing says whether
 * the seller ships it themselves — so this treats it the same as a
 * cash-on-delivery one: eligible only for the store's own vendor or a
 * `codCollectedBy: "platform"` row. A store that wants its riders to ALSO
 * carry other vendors' prepaid parcels needs a dedicated flag; that is
 * follow-up work, not a gap a default can safely guess past.
 */
export async function isConsignmentRiderEligible(
  order: { _id: unknown; digitalOnly?: boolean | null },
  subOrder: {
    _id: unknown;
    vendorId: unknown;
    codCollectedBy?: string | null;
    fulfillment?: { method?: string | null } | null;
    items?: Array<{ productId?: unknown; variantId?: unknown; customs?: { weight: number; weightUnit: "g" | "kg" | "lb" | "oz" } }>;
  },
): Promise<boolean> {
  if (order.digitalOnly) return false;
  if (subOrder.fulfillment?.method === "pickup") return false;
  if (!(await consignmentHasPhysicalItems({ digitalOnly: false }, subOrder.items ?? []))) return false;

  const defaults = await getDefaultVendorIds();
  const isOwn = defaults.has(subOrder.vendorId ? String(subOrder.vendorId) : "");
  if (!isOwn && String(subOrder.codCollectedBy || "") !== COD_COLLECTED_BY.PLATFORM) return false;

  const hasCarrierLabel = await Shipment.exists(
    liveCarrierShipmentFilter({ orderId: order._id, subOrderId: subOrder._id }),
  );
  return !hasCarrierLabel;
}

/**
 * The consignments of an order a store rider holds: those with a delivery job
 * that is not over (unassigned, assigned, picked up, or between attempts).
 * Carrier automation reads this so it never buys a label for a parcel the
 * store's own rider is carrying. Ids are the consignments' own `_id`s, as
 * strings.
 */
export async function riderHeldSubOrderIds(orderId: unknown): Promise<Set<string>> {
  const jobs = await DeliveryJob.find({ orderId, $or: [
    { status: { $in: OPEN_DELIVERY_JOB_STATUSES } },
    { status: "returned", returnReceivedAt: { $exists: false } },
  ] })
    .select("subOrderId")
    .lean<Array<{ subOrderId: unknown }>>();
  return new Set(jobs.map((job) => String(job.subOrderId)));
}
