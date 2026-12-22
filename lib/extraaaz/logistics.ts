import "server-only";

import { Types } from "mongoose";
import { AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { Vendor } from "@/models/vendor.model";
import { InventoryLocation } from "@/models/inventory-location.model";
import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import { NetworkDispute, type NetworkDisputeRecord, DISPUTE_KINDS, DISPUTE_STATUSES } from "@/models/network/dispute.model";
import type { CarrierProvider } from "@/lib/shipping/carrier-config";
import { delhiveryContext, enabledCarrierProviders, resolveCarrierContext } from "@/lib/shipping/carriers/credentials";
import { getSettings } from "@/models/settings.model";
import { carrierAdapter } from "@/lib/shipping/carriers/registry";
import type { CarrierRateQuote, CarrierShipmentRequest } from "@/lib/shipping/carriers/types";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import { networkAudit } from "@/lib/extraaaz/audit";
import { restockLines } from "@/lib/extraaaz/allocation";
import { codAgeBucket, networkStatusFor, pickCourier, type CourierOption } from "@/lib/extraaaz/logistics-core";
import { sendNetworkEmail, vendorEmail } from "@/lib/extraaaz/notify";
import { loadVisibleOrder, timeline } from "@/lib/extraaaz/orders";
import { rtoBand } from "@/lib/extraaaz/rto-score";
import { postSale, recordCodRemittance, releaseOnDelivery, reverseOrder } from "@/lib/extraaaz/settlement";
import { canSee, scopeFilter } from "@/lib/extraaaz/tree";
import { COURIERS } from "@/lib/extraaaz/policy";

type Shipment = NetworkOrderRecord["shipments"][number] & { _id: Types.ObjectId };

const NETWORK_COURIERS: CarrierProvider[] = [COURIERS.primary, COURIERS.secondary];
const NDR_PATTERN = /(not available|refused|reject|address|incomplete|door locked|reschedul|cod amount|unreachable|not reachable|attempt|consignee)/i;
const FINAL = new Set(["delivered", "rto_delivered", "cancelled"]);

function shipmentsOf(order: NetworkOrderRecord): Shipment[] {
  return (order.shipments ?? []) as Shipment[];
}

function findShipment(order: NetworkOrderRecord, shipmentId: string): Shipment {
  const shipment = shipmentsOf(order).find((s) => String(s._id) === shipmentId);
  if (!shipment) throw new NotFoundError("Shipment");
  return shipment;
}

/** The platform, an organisation on the order's path, or the supplier who holds the stock. */
function assertCanShip(viewer: NetworkViewer, shipment: Shipment) {
  const scope = viewer.scope;
  if (scope.level === "platform" || scope.level === "organisation") return;
  if (scope.vendorKind === "supplier" && scope.vendorId === shipment.supplierVendorId) return;
  throw new AuthorizationError("Only the supplier, its branch, or the platform ships this parcel");
}

function assertNotSupplierOnly(viewer: NetworkViewer, order: NetworkOrderRecord) {
  if (viewer.scope.level === "vendor" && viewer.scope.vendorId !== order.sellerVendorId) {
    throw new AuthorizationError("Only the seller, its branch, or the platform works this order");
  }
}

const by = (viewer: NetworkViewer) => viewer.userId;

// ------------------------------------------------------------------ routing

async function shipFromFor(shipment: Shipment): Promise<CarrierShipmentRequest["shipFrom"]> {
  const vendor = await Vendor.findById(shipment.supplierVendorId)
    .select("storeName address")
    .lean<{ storeName: string; address?: { street?: string; city?: string; state?: string; postalCode?: string; phone?: string } }>();
  const location =
    shipment.locationId && Types.ObjectId.isValid(shipment.locationId)
      ? await InventoryLocation.findById(shipment.locationId).select("name address").lean<{ name?: string; address?: string }>()
      : null;
  return {
    name: vendor?.storeName ?? "Supplier",
    company: vendor?.storeName,
    street1: location?.address || vendor?.address?.street || "",
    city: vendor?.address?.city ?? "",
    state: vendor?.address?.state ?? "",
    postalCode: shipment.pickupPincode || vendor?.address?.postalCode || "",
    country: "IN",
    phone: vendor?.address?.phone,
  };
}

async function shipmentRequest(order: NetworkOrderRecord, shipment: Shipment): Promise<CarrierShipmentRequest> {
  const lines = (shipment.lineIndexes ?? []).map((i) => order.lines[i]!).filter(Boolean);
  const valueRupees = lines.reduce((s, l) => s + l.unitPricePaise * l.quantity, 0) / 100;
  const address = order.customer?.address;
  return {
    reference: `${order.number}-${String(shipment._id).slice(-6)}`,
    orderNumber: order.number ?? String(order._id),
    shipFrom: await shipFromFor(shipment),
    shipTo: {
      name: order.customer?.name || "Customer",
      street1: address?.line1 ?? "",
      street2: address?.line2 ?? undefined,
      city: address?.city ?? "",
      state: address?.state ?? "",
      postalCode: address?.pincode ?? "",
      country: "IN",
      phone: order.customer?.phone ?? undefined,
      email: order.customer?.email ?? undefined,
    },
    parcels: [{ length: 20, width: 15, height: 10, dimensionUnit: "cm", weight: shipment.weightGrams ?? 500, weightUnit: "g" }],
    cod: shipment.codPaise ? { amount: shipment.codPaise / 100, currency: "INR" } : undefined,
    declaredValue: { amount: valueRupees, currency: "INR" },
    items: lines.map((l) => ({ name: l.title, sku: l.sku ?? undefined, quantity: l.quantity, unitPrice: l.unitPricePaise / 100 })),
  };
}

/** Delivered share per courier at a pincode, from the network's own history. */
async function deliveryRates(pincode: string | null | undefined): Promise<Map<string, number>> {
  if (!pincode) return new Map();
  const rows = await NetworkOrder.aggregate<{ _id: { carrier: string; status: string }; n: number }>([
    { $match: { "customer.address.pincode": pincode } },
    { $unwind: "$shipments" },
    { $match: { "shipments.status": { $in: ["delivered", "rto_in_transit", "rto_delivered"] } } },
    { $group: { _id: { carrier: "$shipments.carrier", status: "$shipments.status" }, n: { $sum: 1 } } },
  ]);
  const totals = new Map<string, { ok: number; all: number }>();
  for (const r of rows) {
    const t = totals.get(r._id.carrier) ?? { ok: 0, all: 0 };
    t.all += r.n;
    if (r._id.status === "delivered") t.ok += r.n;
    totals.set(r._id.carrier, t);
  }
  return new Map([...totals].filter(([, t]) => t.all >= 5).map(([c, t]) => [c, t.ok / t.all]));
}

/**
 * Couriers the network may book: those enabled in the store's carrier
 * settings, plus Delhivery whenever its token is configured (it has no
 * settings form; DELHIVERY_API_TOKEN switches it on).
 */
async function networkCouriers(): Promise<Set<CarrierProvider>> {
  const enabled = new Set(await enabledCarrierProviders());
  const settings = await getSettings();
  if (delhiveryContext(settings.shipping?.carriers?.delhivery).delhivery?.token) enabled.add("delhivery");
  return enabled;
}

/** Every network courier's quote for a parcel, with the one the router would pick. */
export async function quoteShipment(viewer: NetworkViewer, orderId: string, shipmentId: string) {
  const order = await loadVisibleOrder(viewer, orderId);
  const shipment = findShipment(order, shipmentId);
  assertCanShip(viewer, shipment);
  const request = await shipmentRequest(order, shipment);
  const enabled = await networkCouriers();
  const quotes: Array<CarrierRateQuote & { error?: string }> = [];
  const errors: Array<{ provider: string; error: string }> = [];
  for (const provider of NETWORK_COURIERS) {
    if (!enabled.has(provider)) continue;
    try {
      const ctx = await resolveCarrierContext({ provider });
      quotes.push(...(await carrierAdapter(provider).getRates(ctx, request)));
    } catch (error) {
      errors.push({ provider, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const rates = await deliveryRates(order.customer?.address?.pincode);
  const options: Array<CourierOption & { quote: CarrierRateQuote }> = quotes.map((q) => ({
    provider: q.provider,
    serviceName: `${q.carrierName} ${q.serviceName}`.trim(),
    amountRupees: q.amount,
    estimatedDays: q.estimatedDays,
    deliveryRate: rates.get(q.carrierName) ?? rates.get(q.provider) ?? null,
    quote: q,
  }));
  const band = rtoBand(order.rtoScore);
  const pick = pickCourier(options, band) as (typeof options)[number] | null;
  return { options, pick, band, errors };
}

/**
 * Book a parcel with the routed courier (or the one the operator chose), post
 * a COD sale now that it ships, and write the AWB back to the seller's store.
 */
export async function shipShipment(
  viewer: NetworkViewer,
  orderId: string,
  shipmentId: string,
  choice: { rateId?: string } = {},
  context?: AuditContext,
) {
  const { options, pick } = await quoteShipment(viewer, orderId, shipmentId);
  const order = await loadVisibleOrder(viewer, orderId);
  if (order.exception) throw new ConflictError(`Clear the exception first: ${order.exception}`);
  if (!["allocated", "shipped", "ndr"].includes(order.status)) throw new ConflictError(`An order that is ${order.status} cannot ship`);
  const shipment = findShipment(order, shipmentId);
  if (shipment.awb) throw new ConflictError("This parcel already has an AWB");
  const chosen = choice.rateId ? options.find((o) => o.quote.rateId === choice.rateId) : pick;
  if (!chosen) throw new ValidationError("No courier can carry this parcel; check the pincodes and courier setup");
  const provider = chosen.quote.provider;
  const ctx = await resolveCarrierContext({ provider });
  const filter = { _id: order._id, "shipments._id": shipment._id };
  let label;
  try {
    label = await carrierAdapter(provider).purchaseLabel(ctx, {
      quote: chosen.quote,
      request: await shipmentRequest(order, shipment),
      idempotencyKey: `norder:${order._id}:${shipment._id}`,
      resume: (shipment.resume as Record<string, string> | undefined) ?? undefined,
      onProgress: async (resume) => {
        await NetworkOrder.updateOne(filter, { $set: { "shipments.$.resume": resume } });
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await NetworkOrder.updateOne(filter, { $set: { "shipments.$.lastError": message.slice(0, 500) } });
    await timeline(order._id, "ship_failed", `${provider} refused the booking: ${message.slice(0, 200)}`, by(viewer));
    throw new ConflictError(message);
  }
  const now = new Date();
  await NetworkOrder.updateOne(filter, {
    $set: {
      "shipments.$.carrier": label.carrierName || provider,
      "shipments.$.carrierService": label.serviceName ?? chosen.serviceName,
      "shipments.$.awb": label.trackingNumber,
      "shipments.$.labelUrl": label.labelUrl,
      "shipments.$.trackingUrl": label.trackingUrl,
      "shipments.$.status": "shipped",
      "shipments.$.rateQuotedPaise": Math.round((label.amount ?? chosen.amountRupees) * 100),
      "shipments.$.shippedAt": now,
      "shipments.$.resume": label.resume,
      "shipments.$.lastError": null,
    },
  });
  await NetworkOrder.updateOne({ _id: order._id, status: { $in: ["allocated"] } }, { $set: { status: "shipped" } });
  await timeline(order._id, "shipped", `Booked with ${label.carrierName || provider}, AWB ${label.trackingNumber}`, by(viewer));
  const fresh = (await NetworkOrder.findById(order._id).lean<NetworkOrderRecord>())!;
  if (fresh.payment === "cod" && !fresh.postedAt) await postSale(fresh);
  const { pushTracking } = await import("@/lib/extraaaz/stores/sync");
  await pushTracking(String(order._id)).catch(() => undefined);
  if (context) {
    await networkAudit(context, {
      action: "UPDATE",
      resource: "networkOrder",
      resourceId: String(order._id),
      resourceName: order.number ?? undefined,
      summary: `Shipped with ${provider}, AWB ${label.trackingNumber}`,
    });
  }
  return { awb: label.trackingNumber, carrier: label.carrierName || provider, labelUrl: label.labelUrl };
}

export interface AdhocParcel {
  reference: string;
  supplierVendorId: string;
  shipTo: { name: string; line1: string; line2?: string; city: string; state: string; pincode: string; phone?: string };
  weightGrams: number;
  declaredPaise: number;
  description: string;
}

/**
 * Book one parcel that is not a network order (a manufacturing dispatch) on
 * the same courier path: cheapest enabled network courier, prepaid.
 */
export async function bookAdhocParcel(parcel: AdhocParcel) {
  const shipFrom = await shipFromFor({ supplierVendorId: parcel.supplierVendorId } as Shipment);
  const request: CarrierShipmentRequest = {
    reference: parcel.reference,
    orderNumber: parcel.reference,
    shipFrom,
    shipTo: {
      name: parcel.shipTo.name,
      street1: parcel.shipTo.line1,
      street2: parcel.shipTo.line2,
      city: parcel.shipTo.city,
      state: parcel.shipTo.state,
      postalCode: parcel.shipTo.pincode,
      country: "IN",
      phone: parcel.shipTo.phone,
    },
    parcels: [{ length: 40, width: 30, height: 30, dimensionUnit: "cm", weight: parcel.weightGrams, weightUnit: "g" }],
    declaredValue: { amount: parcel.declaredPaise / 100, currency: "INR" },
    items: [{ name: parcel.description, quantity: 1, unitPrice: parcel.declaredPaise / 100 }],
  };
  const enabled = await networkCouriers();
  const quotes: CarrierRateQuote[] = [];
  const errors: string[] = [];
  for (const provider of NETWORK_COURIERS) {
    if (!enabled.has(provider)) continue;
    try {
      quotes.push(...(await carrierAdapter(provider).getRates(await resolveCarrierContext({ provider }), request)));
    } catch (error) {
      errors.push(`${provider}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const quote = [...quotes].sort((a, b) => a.amount - b.amount)[0];
  if (!quote) throw new ConflictError(`No courier can carry this parcel${errors.length ? ` (${errors.join("; ")})` : ""}`);
  const label = await carrierAdapter(quote.provider).purchaseLabel(await resolveCarrierContext({ provider: quote.provider }), {
    quote,
    request,
    idempotencyKey: parcel.reference,
  });
  return { carrier: label.carrierName || quote.provider, awb: label.trackingNumber, labelUrl: label.labelUrl, trackingUrl: label.trackingUrl };
}

// ----------------------------------------------------------------- tracking

/** Poll the couriers for every parcel still moving, oldest first. */
export async function syncTracking(limit = 100) {
  const orders = await NetworkOrder.find({
    status: { $in: ["shipped", "ndr", "rto_in_transit"] },
    "shipments.awb": { $exists: true },
  })
    .sort({ updatedAt: 1 })
    .limit(limit)
    .lean<NetworkOrderRecord[]>();
  let updated = 0;
  for (const order of orders) {
    for (const shipment of shipmentsOf(order)) {
      if (!shipment.awb || FINAL.has(shipment.status ?? "")) continue;
      try {
        if (await syncShipment(order, shipment)) updated++;
      } catch (error) {
        console.error("Network: tracking failed", order.number, shipment.awb, error);
      }
    }
  }
  return { orders: orders.length, updated };
}

function providerFor(carrier: string | null | undefined): CarrierProvider {
  return /delhivery/i.test(carrier ?? "") ? "delhivery" : "shiprocket";
}

async function syncShipment(order: NetworkOrderRecord, shipment: Shipment): Promise<boolean> {
  const provider = providerFor(shipment.carrier);
  const ctx = await resolveCarrierContext({ provider, ignoreEnabled: true });
  const tracking = await carrierAdapter(provider).track(ctx, { trackingNumber: shipment.awb!, carrierName: shipment.carrier ?? undefined });
  const filter = { _id: order._id, "shipments._id": shipment._id };
  const events = tracking.events.slice(-50).map((e) => ({
    at: e.at,
    status: e.status,
    location: e.location,
    raw: [e.providerStatus, e.description].filter(Boolean).join(" — ").slice(0, 300),
  }));
  const next = networkStatusFor(tracking.status);
  const set: Record<string, unknown> = { "shipments.$.events": events };
  let changed = false;

  if (next === "delivered" && shipment.status !== "delivered") {
    const at = [...tracking.events].reverse().find((e) => e.status === "delivered")?.at ?? new Date();
    set["shipments.$.status"] = "delivered";
    set["shipments.$.deliveredAt"] = at;
    changed = true;
    await NetworkOrder.updateOne(filter, { $set: set });
    await NetworkOrder.updateOne({ _id: order._id }, { $set: { "ndr.$[open].action": "resolved" } }, { arrayFilters: [{ "open.action": "open" }] });
    const fresh = (await NetworkOrder.findById(order._id).lean<NetworkOrderRecord>())!;
    if (shipmentsOf(fresh).every((s) => s.status === "delivered" || s.status === "cancelled")) {
      await NetworkOrder.updateOne({ _id: order._id }, { $set: { status: "delivered" } });
      if (!fresh.exception) await releaseOnDelivery(fresh, at);
    }
    await timeline(order._id, "delivered", `Delivered (AWB ${shipment.awb})`);
    return changed;
  }

  if (next === "rto_in_transit" && !String(shipment.status).startsWith("rto")) {
    set["shipments.$.status"] = "rto_in_transit";
    set["shipments.$.rtoAt"] = new Date();
    await NetworkOrder.updateOne(filter, { $set: set });
    await NetworkOrder.updateOne({ _id: order._id }, { $set: { status: "rto_in_transit" } });
    await timeline(order._id, "rto", `Returning to origin (AWB ${shipment.awb})`);
    return true;
  }

  // An undelivered attempt opens an NDR unless one is already open for it.
  const latest = tracking.events[tracking.events.length - 1];
  const hasOpen = (order.ndr ?? []).some((n) => n.action === "open");
  const lastNdrAt = Math.max(0, ...(order.ndr ?? []).map((n) => new Date(n.at ?? 0).getTime()));
  if (
    latest &&
    (latest.status === "in_transit" || latest.status === "out_for_delivery" || latest.status === "failure") &&
    NDR_PATTERN.test(`${latest.providerStatus ?? ""} ${latest.description ?? ""}`) &&
    !hasOpen &&
    latest.at.getTime() > lastNdrAt
  ) {
    await NetworkOrder.updateOne(filter, { $set: set });
    await NetworkOrder.updateOne(
      { _id: order._id },
      {
        $set: { status: "ndr" },
        $push: { ndr: { at: latest.at, reason: (latest.description || latest.providerStatus || "Undelivered").slice(0, 300), attempt: (order.ndr?.length ?? 0) + 1, action: "open" } },
      },
    );
    await timeline(order._id, "ndr", `Delivery attempt failed: ${latest.description || latest.providerStatus}`);
    await notifySeller(order, "Delivery attempt failed", `Order ${order.number} could not be delivered: ${latest.description || latest.providerStatus}. Work it from the NDR queue.`);
    return true;
  }

  await NetworkOrder.updateOne(filter, { $set: set });
  return changed;
}

async function notifySeller(order: NetworkOrderRecord, subject: string, body: string) {
  const to = await vendorEmail(order.sellerVendorId);
  if (!to) return;
  await sendNetworkEmail({
    organisationId: order.orgPath?.[order.orgPath.length - 1] ?? null,
    to,
    subject,
    heading: subject,
    body,
    dedupeKey: `network:${order._id}:${subject}:${order.ndr?.length ?? 0}`,
  }).catch(() => undefined);
}

// ---------------------------------------------------------------------- NDR

export const NDR_ACTIONS = ["reattempt", "contacted", "escalated", "rto", "resolved"] as const;
export type NdrAction = (typeof NDR_ACTIONS)[number];

export async function listNdrQueue(viewer: NetworkViewer) {
  return NetworkOrder.find({ ...scopeFilter(viewer.scope), status: "ndr" })
    .sort({ updatedAt: 1 })
    .limit(300)
    .select("number customer status ndr shipments.awb shipments.carrier shipments.status sellerVendorId orgPath payment totalPaise rtoScore")
    .lean<NetworkOrderRecord[]>();
}

/**
 * Work an NDR (FR-23): ask for a reattempt, log a call to the customer, push
 * it to the parent branch, or let it go back. Every step is a timeline event.
 */
export async function workNdr(
  viewer: NetworkViewer,
  orderId: string,
  input: { action: NdrAction; note?: string },
  context: AuditContext,
) {
  const order = await loadVisibleOrder(viewer, orderId);
  assertNotSupplierOnly(viewer, order);
  const open = [...(order.ndr ?? [])].reverse().find((n) => n.action === "open" || n.action === "contacted" || n.action === "escalated");
  if (!open && input.action !== "resolved") throw new ConflictError("This order has no open NDR");
  const ndrId = (open as { _id?: Types.ObjectId } | undefined)?._id;
  let escalatedTo: string | undefined;
  let message = "";

  if (input.action === "reattempt") {
    const shipment = shipmentsOf(order).find((s) => s.awb && !FINAL.has(s.status ?? ""));
    if (shipment?.awb && providerFor(shipment.carrier) === "delhivery") {
      const { delhiveryReattempt } = await import("@/lib/shipping/carriers/delhivery");
      await delhiveryReattempt(await resolveCarrierContext({ provider: "delhivery", ignoreEnabled: true }), shipment.awb).catch((e) => {
        throw new ConflictError(`Delhivery refused the reattempt: ${e instanceof Error ? e.message : String(e)}`);
      });
    }
    message = "Reattempt requested";
  } else if (input.action === "contacted") {
    message = "Customer contacted";
  } else if (input.action === "escalated") {
    const parent = await parentFor(viewer, order);
    if (!parent) throw new ConflictError("There is no branch above to escalate to");
    escalatedTo = String(parent._id);
    message = `Escalated to ${parent.name}`;
    const email = (parent as { kyc?: { email?: string } }).kyc?.email;
    if (email) {
      await sendNetworkEmail({
        organisationId: String(parent._id),
        to: email,
        subject: `NDR escalated: ${order.number}`,
        heading: "An undelivered order needs you",
        body: `Order ${order.number} failed delivery (${open?.reason ?? "no reason"}). ${input.note ?? ""}`,
        dedupeKey: `ndr-escalate:${order._id}:${ndrId}`,
      }).catch(() => undefined);
    }
  } else if (input.action === "rto") {
    message = "Marked for return to origin";
  } else {
    message = "NDR resolved";
  }

  if (ndrId) {
    await NetworkOrder.updateOne(
      { _id: order._id, "ndr._id": ndrId },
      {
        $set: {
          "ndr.$.action": input.action,
          "ndr.$.note": input.note,
          "ndr.$.by": by(viewer),
          ...(escalatedTo ? { "ndr.$.escalatedTo": escalatedTo } : {}),
        },
      },
    );
  }
  if (input.action === "reattempt" || input.action === "resolved") {
    await NetworkOrder.updateOne({ _id: order._id, status: "ndr" }, { $set: { status: "shipped" } });
  }
  await timeline(order._id, `ndr_${input.action}`, input.note ? `${message}: ${input.note}` : message, by(viewer));
  await networkAudit(context, {
    action: "UPDATE",
    resource: "networkOrder",
    resourceId: String(order._id),
    resourceName: order.number ?? undefined,
    summary: `NDR ${input.action}`,
    metadata: { note: input.note, escalatedTo },
  });
}

/** The nearest organisation above the viewer on the order's path. */
async function parentFor(viewer: NetworkViewer, order: NetworkOrderRecord): Promise<OrganisationRecord | null> {
  const path = (order.orgPath ?? []).map(String);
  const own = viewer.scope.level === "organisation" ? path.indexOf(viewer.scope.organisationId) : path.length;
  const parentId = own > 0 ? path[own - 1] : null;
  return parentId ? NetworkOrganisation.findById(parentId).select("name kyc.email path").lean<OrganisationRecord>() : null;
}

// ---------------------------------------------------------------------- RTO

/**
 * The returned parcel is back at the warehouse: put its stock back and reverse
 * its share of every wallet, charging the seller both legs of freight (CM-6).
 */
export async function receiveRto(viewer: NetworkViewer, orderId: string, shipmentId: string, context: AuditContext) {
  const order = await loadVisibleOrder(viewer, orderId);
  const shipment = findShipment(order, shipmentId);
  assertCanShip(viewer, shipment);
  if (shipment.restockedAt) throw new ConflictError("This return was already received");
  if (!shipment.awb) throw new ConflictError("This parcel never shipped");
  const claimed = await NetworkOrder.updateOne(
    { _id: order._id, "shipments._id": shipment._id, "shipments.restockedAt": { $exists: false } },
    { $set: { "shipments.$.status": "rto_delivered", "shipments.$.restockedAt": new Date() } },
  );
  if (claimed.modifiedCount === 0) throw new ConflictError("This return was already received");
  await restockLines(order, shipment.lineIndexes ?? []);
  const linesValue = order.lines.reduce((s, l) => s + l.unitPricePaise * l.quantity, 0) || 1;
  const value = (shipment.lineIndexes ?? []).reduce((s, i) => s + order.lines[i]!.unitPricePaise * order.lines[i]!.quantity, 0);
  const single = shipmentsOf(order).length === 1;
  await reverseOrder(order, "rto", `rto:${order._id}:${shipment._id}`, {
    fraction: single ? 10_000 : Math.round((value / linesValue) * 10_000),
    rtoChargePaise: (shipment.rateQuotedPaise ?? 0) * 2,
  });
  const fresh = (await NetworkOrder.findById(order._id).lean<NetworkOrderRecord>())!;
  if (shipmentsOf(fresh).every((s) => s.status === "rto_delivered" || s.status === "cancelled" || !s.awb)) {
    await NetworkOrder.updateOne({ _id: order._id }, { $set: { status: "rto_delivered" } });
  }
  await timeline(order._id, "rto_received", `Return received and restocked (AWB ${shipment.awb})`, by(viewer));
  await networkAudit(context, {
    action: "UPDATE",
    resource: "networkOrder",
    resourceId: String(order._id),
    resourceName: order.number ?? undefined,
    summary: `RTO received, restocked and reversed (AWB ${shipment.awb})`,
  });
}

// ------------------------------------------------------------- cancellation

/**
 * Cancel an order that has not left the warehouse: void any label, restock,
 * and reverse what was posted. One already with the courier becomes an
 * exception to work as an RTO instead.
 */
export async function cancelNetworkOrder(order: NetworkOrderRecord, reason: string, actor?: string) {
  if (["delivered", "rto_in_transit", "rto_delivered", "cancelled", "refunded"].includes(order.status)) return { cancelled: false };
  const moving = shipmentsOf(order).filter((s) => s.awb && (s.events ?? []).some((e) => e.status && e.status !== "pre_transit" && e.status !== "unknown"));
  if (moving.length) {
    await NetworkOrder.updateOne({ _id: order._id }, { $set: { exception: `Cancelled after dispatch (${reason}); receive the return` } });
    await timeline(order._id, "exception", `Cancellation requested after dispatch: ${reason}`, actor);
    return { cancelled: false };
  }
  for (const s of shipmentsOf(order)) {
    if (!s.awb) continue;
    try {
      const provider = providerFor(s.carrier);
      await carrierAdapter(provider).voidLabel(await resolveCarrierContext({ provider, ignoreEnabled: true }), { awb: s.awb, transactionId: s.awb });
    } catch (error) {
      await timeline(order._id, "void_failed", `Could not cancel AWB ${s.awb} with the courier: ${error instanceof Error ? error.message : String(error)}`, actor);
    }
  }
  const claimed = await NetworkOrder.updateOne(
    { _id: order._id, status: { $nin: ["cancelled", "refunded"] } },
    { $set: { status: "cancelled", "shipments.$[].status": "cancelled" } },
  );
  if (claimed.modifiedCount === 0) return { cancelled: false };
  const allocated = order.lines.map((l, i) => (l.locationId ? i : -1)).filter((i) => i >= 0);
  if (allocated.length) await restockLines(order, allocated);
  if (order.postedAt && !order.reversedAt) await reverseOrder(order, "refund", `cancel:${order._id}`);
  await timeline(order._id, "cancelled", `Cancelled: ${reason}`, actor);
  return { cancelled: true };
}

export async function cancelByViewer(viewer: NetworkViewer, orderId: string, reason: string, context: AuditContext) {
  const order = await loadVisibleOrder(viewer, orderId);
  assertNotSupplierOnly(viewer, order);
  const result = await cancelNetworkOrder(order, reason, by(viewer));
  await networkAudit(context, {
    action: "UPDATE",
    resource: "networkOrder",
    resourceId: String(order._id),
    resourceName: order.number ?? undefined,
    summary: result.cancelled ? `Cancelled: ${reason}` : `Cancellation held: ${reason}`,
  });
  return result;
}

/** The platform clears an order's exception; a prepaid sale then posts and allocation runs. */
export async function clearException(viewer: NetworkViewer, orderId: string, note: string, context: AuditContext) {
  if (viewer.scope.level !== "platform") throw new AuthorizationError("Only the platform clears an exception");
  const order = await loadVisibleOrder(viewer, orderId);
  if (!order.exception) return;
  if (!order.split) throw new ConflictError("This order has no valid split; correct the price or catalogue first");
  await NetworkOrder.updateOne({ _id: order._id }, { $set: { exception: null } });
  await timeline(order._id, "exception_cleared", note || "Exception cleared", by(viewer));
  const fresh = (await NetworkOrder.findById(order._id).lean<NetworkOrderRecord>())!;
  if (fresh.payment === "prepaid" && !fresh.postedAt && fresh.status !== "cancelled") await postSale(fresh);
  const { allocateOrder } = await import("@/lib/extraaaz/allocation");
  await allocateOrder(String(order._id));
  await networkAudit(context, { action: "UPDATE", resource: "networkOrder", resourceId: String(order._id), resourceName: order.number ?? undefined, summary: "Exception cleared", before: { exception: order.exception } });
}

/** Staff override the RTO score; the router reads it for every later booking. */
export async function overrideRtoScore(viewer: NetworkViewer, orderId: string, score: number, note: string, context: AuditContext) {
  const order = await loadVisibleOrder(viewer, orderId);
  assertNotSupplierOnly(viewer, order);
  const value = Math.max(0, Math.min(100, Math.round(score)));
  await NetworkOrder.updateOne(
    { _id: order._id },
    { $set: { rtoScore: value, rtoScoreOverridden: true, rtoReasons: [`Set by hand: ${note || "no note"}`] } },
  );
  await timeline(order._id, "rto_score", `RTO score set to ${value}`, by(viewer));
  await networkAudit(context, { action: "UPDATE", resource: "networkOrder", resourceId: String(order._id), resourceName: order.number ?? undefined, summary: `RTO score overridden to ${value}`, before: { rtoScore: order.rtoScore }, after: { rtoScore: value } });
}

// ------------------------------------------------------------ COD remittance

/**
 * A courier's COD remittance, per AWB (FR-29). Clears `cod_receivable` for the
 * amount; whatever stays open shows in the ageing report.
 */
export async function recordRemittance(
  viewer: NetworkViewer,
  rows: Array<{ awb: string; amountPaise: number; reference: string }>,
  context: AuditContext,
) {
  if (viewer.scope.level !== "platform") throw new AuthorizationError("Only the platform records courier remittances");
  const results: Array<{ awb: string; ok: boolean; error?: string }> = [];
  for (const row of rows) {
    const awb = row.awb.trim();
    const order = await NetworkOrder.findOne({ "shipments.awb": awb }).lean<NetworkOrderRecord>();
    const shipment = order ? shipmentsOf(order).find((s) => s.awb === awb) : undefined;
    if (!order || !shipment) {
      results.push({ awb, ok: false, error: "No parcel with this AWB" });
      continue;
    }
    if (order.payment !== "cod") {
      results.push({ awb, ok: false, error: "This parcel was prepaid" });
      continue;
    }
    const open = (shipment.codPaise ?? 0) - (shipment.remittedPaise ?? 0);
    if (row.amountPaise <= 0 || row.amountPaise > open) {
      results.push({ awb, ok: false, error: `Amount must be between ₹0.01 and ₹${(open / 100).toFixed(2)}` });
      continue;
    }
    const updated = await NetworkOrder.updateOne(
      { _id: order._id, "shipments._id": shipment._id, "shipments.remittanceRef": { $ne: row.reference } },
      {
        $inc: { "shipments.$.remittedPaise": row.amountPaise },
        $set: { "shipments.$.remittedAt": new Date(), "shipments.$.remittanceRef": row.reference },
      },
    );
    if (updated.modifiedCount === 0) {
      results.push({ awb, ok: false, error: "This remittance reference was already recorded" });
      continue;
    }
    await recordCodRemittance(order, row.amountPaise, `${row.reference}:${awb}`);
    await timeline(order._id, "cod_remitted", `COD ₹${(row.amountPaise / 100).toFixed(2)} remitted (${row.reference})`, by(viewer));
    results.push({ awb, ok: true });
  }
  await networkAudit(context, {
    action: "UPDATE",
    resource: "networkOrder",
    resourceId: "cod-remittance",
    summary: `COD remittance: ${results.filter((r) => r.ok).length} of ${rows.length} parcels`,
    metadata: { results },
  });
  return results;
}

/** Delivered COD not yet remitted, bucketed by days since delivery. */
export async function codAgeing(viewer: NetworkViewer, now = new Date()) {
  const orders = await NetworkOrder.find({ ...scopeFilter(viewer.scope), payment: "cod", "shipments.status": "delivered" })
    .select("number sellerVendorId shipments customer.address.pincode")
    .lean<NetworkOrderRecord[]>();
  const rows: Array<{ orderId: string; number: string; awb: string; carrier: string; deliveredAt: Date; openPaise: number; bucket: string }> = [];
  for (const order of orders) {
    for (const s of shipmentsOf(order)) {
      const open = (s.codPaise ?? 0) - (s.remittedPaise ?? 0);
      if (s.status !== "delivered" || open <= 0 || !s.deliveredAt) continue;
      rows.push({
        orderId: String(order._id),
        number: order.number ?? "",
        awb: s.awb ?? "",
        carrier: s.carrier ?? "",
        deliveredAt: s.deliveredAt,
        openPaise: open,
        bucket: codAgeBucket(s.deliveredAt, now),
      });
    }
  }
  const buckets: Record<string, number> = { "0-7": 0, "8-15": 0, "16-30": 0, "30+": 0 };
  for (const r of rows) buckets[r.bucket] = (buckets[r.bucket] ?? 0) + r.openPaise;
  return { rows: rows.sort((a, b) => a.deliveredAt.getTime() - b.deliveredAt.getTime()), buckets };
}

/** RTO rate by courier and pincode (BO-5). */
export async function rtoReport(viewer: NetworkViewer) {
  const rows = await NetworkOrder.aggregate<{ _id: { carrier: string; pincode: string }; shipped: number; rto: number; delivered: number }>([
    { $match: { ...scopeFilter(viewer.scope) } },
    { $unwind: "$shipments" },
    { $match: { "shipments.awb": { $exists: true } } },
    {
      $group: {
        _id: { carrier: "$shipments.carrier", pincode: "$customer.address.pincode" },
        shipped: { $sum: 1 },
        rto: { $sum: { $cond: [{ $in: ["$shipments.status", ["rto_in_transit", "rto_delivered"]] }, 1, 0] } },
        delivered: { $sum: { $cond: [{ $eq: ["$shipments.status", "delivered"] }, 1, 0] } },
      },
    },
    { $sort: { shipped: -1 } },
    { $limit: 500 },
  ]);
  return rows.map((r) => ({
    carrier: r._id.carrier ?? "—",
    pincode: r._id.pincode ?? "—",
    shipped: r.shipped,
    delivered: r.delivered,
    rto: r.rto,
    rtoRate: r.shipped ? r.rto / r.shipped : 0,
  }));
}

// ------------------------------------------------------------------ disputes

export async function listDisputes(viewer: NetworkViewer, status?: string) {
  const filter: Record<string, unknown> = { ...scopeFilter(viewer.scope), ...(status ? { status } : {}) };
  return NetworkDispute.find(filter)
    .sort({ createdAt: -1 })
    .limit(300)
    .lean<NetworkDisputeRecord[]>();
}

export async function openDispute(
  viewer: NetworkViewer,
  input: { orderId: string; kind: (typeof DISPUTE_KINDS)[number]; note: string; amountPaise?: number; awb?: string },
  context: AuditContext,
) {
  const order = await loadVisibleOrder(viewer, input.orderId);
  const doc = await NetworkDispute.create({
    networkOrderId: order._id,
    orderNumber: order.number,
    awb: input.awb ?? shipmentsOf(order).find((s) => s.awb)?.awb,
    sellerVendorId: order.sellerVendorId,
    supplierVendorIds: order.supplierVendorIds,
    orgPath: order.orgPath,
    kind: input.kind,
    amountPaise: input.amountPaise ?? 0,
    openedBy: by(viewer),
    owner: viewer.scope.level === "platform" ? by(viewer) : null,
    notes: [{ by: by(viewer), text: input.note }],
  });
  await timeline(order._id, "dispute", `Dispute opened (${input.kind}): ${input.note.slice(0, 200)}`, by(viewer));
  await networkAudit(context, { action: "CREATE", resource: "networkOrder", resourceId: String(order._id), resourceName: order.number ?? undefined, summary: `Dispute opened: ${input.kind}` });
  return doc.toObject();
}

export async function updateDispute(
  viewer: NetworkViewer,
  id: string,
  input: { note?: string; takeOwnership?: boolean; status?: (typeof DISPUTE_STATUSES)[number]; outcome?: string },
  context: AuditContext,
) {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Dispute");
  const dispute = await NetworkDispute.findById(id).lean<NetworkDisputeRecord>();
  if (!dispute || !canSee(viewer.scope, dispute)) throw new NotFoundError("Dispute");
  const closing = input.status === "resolved" || input.status === "rejected";
  if (closing && viewer.scope.level === "vendor") throw new AuthorizationError("A branch or the platform decides a dispute");
  if (closing && !input.outcome?.trim()) throw new ValidationError("Record the outcome");
  const set: Record<string, unknown> = {};
  if (input.takeOwnership) set.owner = by(viewer);
  if (input.status) set.status = input.status;
  if (input.outcome) set.outcome = input.outcome;
  if (closing) set.closedAt = new Date();
  await NetworkDispute.updateOne(
    { _id: dispute._id },
    { ...(Object.keys(set).length ? { $set: set } : {}), ...(input.note ? { $push: { notes: { at: new Date(), by: by(viewer), text: input.note } } } : {}) },
  );
  if (input.status) await timeline(dispute.networkOrderId, "dispute", `Dispute ${input.status}${input.outcome ? `: ${input.outcome}` : ""}`, by(viewer));
  await networkAudit(context, { action: "UPDATE", resource: "networkOrder", resourceId: String(dispute.networkOrderId), summary: `Dispute ${input.status ?? "updated"}`, metadata: { disputeId: id } });
}
