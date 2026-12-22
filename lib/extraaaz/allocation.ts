import "server-only";

import { Types } from "mongoose";
import { Product } from "@/models/product.model";
import { Vendor } from "@/models/vendor.model";
import { InventoryLocation } from "@/models/inventory-location.model";
import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import { syncSupplierStock } from "@/lib/extraaaz/catalogue";
import { allocateLines, pincodeOf, type AllocationLine, type WarehouseStock } from "@/lib/extraaaz/logistics-core";
import { timeline } from "@/lib/extraaaz/orders";

type StockRow = { locationId: unknown; quantity?: number };
type ProductStock = {
  _id: Types.ObjectId;
  vendorId: Types.ObjectId;
  stock?: number;
  locationInventory?: StockRow[];
  variants?: Array<{ _id?: unknown; stock?: number; locationInventory?: StockRow[] }>;
};

/** Stock held without a warehouse sits at a virtual location named after the supplier. */
const vendorLocation = (supplierVendorId: string) => `vendor:${supplierVendorId}`;

const stockKey = (productId: unknown, variantId?: string | null) => (variantId ? `${productId}:${variantId}` : String(productId));

function rowsFor(product: ProductStock, variantId?: string | null): { rows: StockRow[] | null; stock: number } {
  if (variantId) {
    const variant = product.variants?.find((v) => String(v._id) === variantId);
    return { rows: variant?.locationInventory?.length ? variant.locationInventory : null, stock: variant?.stock ?? 0 };
  }
  return { rows: product.locationInventory?.length ? product.locationInventory : null, stock: product.stock ?? 0 };
}

/**
 * Pick a warehouse for every line (FR-20), take the stock, and lay out one
 * shipment per warehouse. Runs once: the order is claimed by moving it from
 * `received` to `allocated`, and handed back if any line is short.
 */
export async function allocateOrder(orderId: string): Promise<{ allocated: boolean; short: number[] }> {
  const claimed = await NetworkOrder.findOneAndUpdate(
    { _id: orderId, status: "received", exception: null, "shipments.0": { $exists: false } },
    { $set: { status: "allocated" } },
    { new: true },
  ).lean<NetworkOrderRecord>();
  if (!claimed) return { allocated: false, short: [] };

  const suppliers = [...new Set(claimed.lines.map((l) => l.supplierVendorId))].filter((id) => Types.ObjectId.isValid(id));
  const [locations, vendors, products] = await Promise.all([
    InventoryLocation.find({ vendorId: { $in: suppliers }, isActive: { $ne: false }, fulfillsOnlineOrders: { $ne: false } })
      .select("vendorId address fulfillmentPriority")
      .lean<Array<{ _id: Types.ObjectId; vendorId: Types.ObjectId; address?: string; fulfillmentPriority?: number }>>(),
    Vendor.find({ _id: { $in: suppliers } }).select("address").lean<Array<{ _id: Types.ObjectId; address?: { postalCode?: string } }>>(),
    Product.find({ _id: { $in: claimed.lines.map((l) => l.productId) } })
      .select("vendorId stock locationInventory variants._id variants.stock variants.locationInventory")
      .lean<ProductStock[]>(),
  ]);
  const productById = new Map(products.map((p) => [String(p._id), p]));
  const warehouses = new Map<string, WarehouseStock>();
  for (const loc of locations) {
    warehouses.set(String(loc._id), {
      locationId: String(loc._id),
      supplierVendorId: String(loc.vendorId),
      pincode: pincodeOf(loc.address),
      priority: loc.fulfillmentPriority ?? 100,
      stock: {},
    });
  }
  for (const vendor of vendors) {
    warehouses.set(vendorLocation(String(vendor._id)), {
      locationId: vendorLocation(String(vendor._id)),
      supplierVendorId: String(vendor._id),
      pincode: pincodeOf(vendor.address?.postalCode),
      priority: 1000,
      stock: {},
    });
  }

  const lines: AllocationLine[] = claimed.lines.map((line, index) => {
    const key = stockKey(line.productId, line.variantId);
    const product = productById.get(String(line.productId));
    if (product) {
      const { rows, stock } = rowsFor(product, line.variantId);
      if (rows) {
        for (const row of rows) {
          const w = warehouses.get(String(row.locationId));
          if (w) w.stock[key] = row.quantity ?? 0;
        }
      } else {
        const w = warehouses.get(vendorLocation(line.supplierVendorId));
        if (w) w.stock[key] = stock;
      }
    }
    return { index, stockKey: key, supplierVendorId: line.supplierVendorId, quantity: line.quantity };
  });

  const result = allocateLines(lines, [...warehouses.values()], claimed.customer?.address?.pincode ?? null);
  if (result.short.length) {
    const titles = result.short.map((i) => claimed.lines[i]!.title).join(", ");
    await NetworkOrder.updateOne(
      { _id: claimed._id },
      { $set: { status: "received", exception: `Out of stock at every warehouse: ${titles}` } },
    );
    await timeline(claimed._id, "exception", `Allocation is short: ${titles}`);
    return { allocated: false, short: result.short };
  }

  for (const a of result.assignments) await moveStock(claimed.lines[a.index]!, a.locationId!, -claimed.lines[a.index]!.quantity);

  const groups = new Map<string, number[]>();
  for (const a of result.assignments) groups.set(a.locationId!, [...(groups.get(a.locationId!) ?? []), a.index]);
  let shipmentIndex = 0;
  const shipments = [];
  const lineSet: Record<string, unknown> = {};
  for (const [locationId, indexes] of groups) {
    const value = indexes.reduce((s, i) => s + claimed.lines[i]!.unitPricePaise * claimed.lines[i]!.quantity, 0);
    const codPaise = claimed.payment === "cod" ? value + (shipmentIndex === 0 ? claimed.shippingPaise : 0) : 0;
    shipments.push({
      supplierVendorId: claimed.lines[indexes[0]!]!.supplierVendorId,
      locationId,
      pickupPincode: warehouses.get(locationId)?.pincode ?? undefined,
      lineIndexes: indexes,
      weightGrams: indexes.reduce((s, i) => s + (claimed.lines[i]!.weightGrams ?? 500) * claimed.lines[i]!.quantity, 0),
      status: "pending",
      codPaise,
    });
    for (const i of indexes) {
      lineSet[`lines.${i}.locationId`] = locationId;
      lineSet[`lines.${i}.shipmentIndex`] = shipmentIndex;
    }
    shipmentIndex++;
  }
  await NetworkOrder.updateOne({ _id: claimed._id }, { $set: { ...lineSet, shipments } });
  await timeline(claimed._id, "allocated", `Allocated to ${groups.size} warehouse${groups.size > 1 ? "s" : ""}`);
  for (const productId of new Set(claimed.lines.map((l) => String(l.productId)))) await syncSupplierStock(productId);
  return { allocated: true, short: [] };
}

/** Take (negative) or return (positive) a line's units at the warehouse it was allocated to. */
async function moveStock(line: NetworkOrderRecord["lines"][number], locationId: string, delta: number) {
  const doc = await Product.findById(line.productId);
  if (!doc) return;
  const variantIndex = line.variantId ? (doc.get("variants") as Array<{ _id?: unknown }>).findIndex((v) => String(v._id) === line.variantId) : -1;
  const base = variantIndex >= 0 ? `variants.${variantIndex}.` : "";
  if (locationId.startsWith("vendor:")) {
    const current = Number(doc.get(`${base}stock`) ?? 0);
    doc.set(`${base}stock`, Math.max(0, current + delta));
  } else {
    const rows = ((doc.get(`${base}locationInventory`) as StockRow[] | undefined) ?? []).map((r) => ({
      locationId: r.locationId,
      quantity: r.quantity ?? 0,
    }));
    const row = rows.find((r) => String(r.locationId) === locationId);
    if (row) row.quantity = Math.max(0, row.quantity + delta);
    else if (delta > 0) rows.push({ locationId: new Types.ObjectId(locationId), quantity: delta });
    doc.set(`${base}locationInventory`, rows);
  }
  await doc.save();
}

/** Put a shipment's units back on the shelf they came from (RTO received, or a cancellation before dispatch). */
export async function restockLines(order: NetworkOrderRecord, lineIndexes: readonly number[]) {
  for (const i of lineIndexes) {
    const line = order.lines[i];
    if (!line?.locationId) continue;
    await moveStock(line, line.locationId, line.quantity);
  }
  for (const productId of new Set(lineIndexes.map((i) => String(order.lines[i]?.productId)).filter((id) => id !== "undefined"))) {
    await syncSupplierStock(productId);
  }
}
