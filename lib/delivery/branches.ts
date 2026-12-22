import { connectDB } from "@/lib/db";
import { findDefaultVendorIdReadOnly } from "@/lib/vendors/multi-vendor";
import { InventoryLocation } from "@/models/inventory-location.model";

/**
 * The store's own places that send orders out: where a rider might work, what
 * an applicant may prefer, and what the dispatch board filters its jobs by.
 */
export async function listDeliveryBranches(): Promise<Array<{ id: string; name: string }>> {
  await connectDB();
  const vendorId = await findDefaultVendorIdReadOnly().catch(() => null);
  if (!vendorId) return [];
  const rows = await InventoryLocation.find({ vendorId, isActive: true, fulfillsOnlineOrders: { $ne: false } })
    .sort({ fulfillmentPriority: 1, name: 1 })
    .limit(100)
    .select("name")
    .lean<Array<{ _id: unknown; name: string }>>();
  return rows.map((row) => ({ id: String(row._id), name: row.name }));
}
