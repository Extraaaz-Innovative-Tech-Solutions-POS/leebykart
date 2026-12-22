import "server-only";

import { Types } from "mongoose";
import { NotFoundError } from "@/lib/api/errors";
import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import { NetworkCatalogueItem, NetworkListing, type CatalogueItemRecord, type ListingRecord } from "@/models/network/catalogue.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import { nextSequence } from "@/models/network/withdrawal.model";
import { resolveRates } from "@/lib/extraaaz/commission";
import { planForOrganisation, planRules } from "@/lib/extraaaz/commission-plans";
import { vendorOrgPath } from "@/lib/extraaaz/organisations";
import { orderSplit, postSale } from "@/lib/extraaaz/settlement";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import { scopeFilter } from "@/lib/extraaaz/tree";
import { WaterfallError } from "@/lib/finance/waterfall";

export interface IntakeLine {
  /** The supplier's Storify product the line sells. */
  productId: string;
  variantId?: string | null;
  listingId?: string | null;
  sku?: string;
  title: string;
  quantity: number;
  /** GST inclusive, per unit. */
  unitPricePaise: number;
}

export interface IntakeOrder {
  source: "storefront" | "woocommerce" | "shopify" | "manual";
  sellerVendorId: string;
  connectionId?: string | null;
  externalId?: string | null;
  externalNumber?: string | null;
  storeOrderId?: string | null;
  customer: {
    name?: string;
    email?: string;
    phone?: string;
    address: { line1?: string; line2?: string; city?: string; state?: string; pincode?: string; country?: string };
  };
  payment: "prepaid" | "cod";
  shippingPaise: number;
  lines: IntakeLine[];
}

function existingFilter(input: IntakeOrder) {
  if (input.storeOrderId) return { storeOrderId: new Types.ObjectId(input.storeOrderId), sellerVendorId: input.sellerVendorId };
  if (input.connectionId && input.externalId) {
    return { connectionId: new Types.ObjectId(input.connectionId), externalId: input.externalId };
  }
  return null;
}

/** The franchise and distributor on a seller's path, and their own rates. */
async function tiersFor(path: string[]) {
  const orgs = path.length
    ? await NetworkOrganisation.find({ _id: { $in: path } }).select("kind rateBp commissionPlanId path").lean<OrganisationRecord[]>()
    : [];
  const franchise = orgs.find((o) => o.kind === "franchise") ?? null;
  const distributor = orgs.find((o) => o.kind === "distributor") ?? null;
  const nearest = [...orgs].sort((a, b) => b.path.length - a.path.length)[0] ?? null;
  return { franchise, distributor, nearest };
}

/**
 * Take a network order in, once. A repeat (the same storefront order, or the
 * same external id on the same connection) returns the stored order unchanged,
 * so a webhook retry or a second paid-hook call is harmless.
 *
 * Prepaid orders post to the ledger at once (held until delivery); COD posts
 * when it ships. An order on a suspended branch, or priced under cost, is kept
 * with an `exception` and posts nothing until the platform clears it.
 */
export async function takeNetworkOrder(input: IntakeOrder): Promise<{ order: NetworkOrderRecord; created: boolean }> {
  const filter = existingFilter(input);
  if (filter) {
    const existing = await NetworkOrder.findOne(filter).lean<NetworkOrderRecord>();
    if (existing) return { order: existing, created: false };
  }
  if (input.lines.length === 0) throw new NotFoundError("Network order lines");

  const items = await NetworkCatalogueItem.find({ productId: { $in: input.lines.map((l) => l.productId) } }).lean<CatalogueItemRecord[]>();
  const byProduct = new Map(items.map((i) => [String(i.productId), i]));
  const seller = await vendorOrgPath(input.sellerVendorId);
  const { franchise, distributor, nearest } = await tiersFor(seller.path);
  const plan = await planForOrganisation(nearest);
  const rules = planRules(plan);
  const own = { franchiseRateBp: franchise?.rateBp ?? null, distributorRateBp: distributor?.rateBp ?? null };

  let exception: string | null = seller.suspended ? "The seller or a branch above it is suspended" : null;
  const lines = input.lines.map((l) => {
    const item = byProduct.get(String(l.productId));
    if (!item) exception ??= `“${l.title}” is not in the network catalogue`;
    const linePaise = l.unitPricePaise * l.quantity;
    const rates = resolveRates(rules, { linePaise, categoryIds: item?.categoryIds ?? [], supplierVendorId: item?.supplierVendorId }, own);
    return {
      listingId: l.listingId ? new Types.ObjectId(l.listingId) : undefined,
      productId: new Types.ObjectId(l.productId),
      variantId: l.variantId ?? undefined,
      sku: l.sku,
      title: l.title,
      hsn: item?.hsn ?? undefined,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      supplierUnitCostPaise: item?.basePricePaise ?? 0,
      gstRateBp: item?.gstRateBp ?? 1800,
      weightGrams: item?.weightGrams ?? 500,
      supplierVendorId: item?.supplierVendorId ?? "unknown",
      categoryIds: item?.categoryIds ?? [],
      rates,
    };
  });

  const draft = {
    lines,
    rates: lines[0]!.rates,
    franchiseId: franchise ? String(franchise._id) : null,
    distributorId: distributor ? String(distributor._id) : null,
    shippingPaise: input.shippingPaise,
  };
  let split: unknown = null;
  try {
    split = orderSplit(draft);
  } catch (error) {
    if (!(error instanceof WaterfallError)) throw error;
    exception ??= error.message;
  }
  const totalPaise = lines.reduce((s, l) => s + l.unitPricePaise * l.quantity, 0) + input.shippingPaise;

  const number = `NO-${String(await nextSequence("network-order")).padStart(6, "0")}`;
  let created: NetworkOrderRecord;
  try {
    const doc = await NetworkOrder.create({
      number,
      source: input.source,
      connectionId: input.connectionId ? new Types.ObjectId(input.connectionId) : undefined,
      externalId: input.externalId ?? undefined,
      externalNumber: input.externalNumber ?? undefined,
      storeOrderId: input.storeOrderId ? new Types.ObjectId(input.storeOrderId) : undefined,
      sellerVendorId: input.sellerVendorId,
      supplierVendorIds: [...new Set(lines.map((l) => l.supplierVendorId))],
      orgPath: seller.path,
      ...draft,
      customer: input.customer,
      payment: input.payment,
      totalPaise,
      commissionPlanId: plan._id,
      split,
      exception,
      timeline: [
        { type: "received", message: `Received from ${input.source}${input.externalNumber ? ` #${input.externalNumber}` : ""}` },
        ...(exception ? [{ type: "exception", message: exception }] : []),
      ],
    });
    created = doc.toObject() as NetworkOrderRecord;
  } catch (error) {
    if ((error as { code?: number }).code === 11000 && filter) {
      const existing = await NetworkOrder.findOne(filter).lean<NetworkOrderRecord>();
      if (existing) return { order: existing, created: false };
    }
    throw error;
  }

  if (!exception && input.payment === "prepaid") await postSale(created);
  try {
    const { scoreOrder } = await import("@/lib/extraaaz/rto-score");
    await scoreOrder(created);
    const { allocateOrder } = await import("@/lib/extraaaz/allocation");
    await allocateOrder(String(created._id));
  } catch (error) {
    console.error("Network: post-intake work failed", String(created._id), error);
  }
  if (input.source !== "storefront") {
    try {
      const { sendNetworkEmail, vendorEmail } = await import("@/lib/extraaaz/notify");
      const to = await vendorEmail(input.sellerVendorId);
      if (to) {
        await sendNetworkEmail({
          organisationId: seller.path[seller.path.length - 1] ?? null,
          to,
          subject: `New ${input.source} order ${number}`,
          heading: "You have a new order",
          body: `Order ${number}${input.externalNumber ? ` (#${input.externalNumber} on ${input.source})` : ""} for ₹${(totalPaise / 100).toFixed(2)}, ${input.payment === "cod" ? "cash on delivery" : "prepaid"}.${exception ? ` It needs attention: ${exception}` : " The supplier will ship it."}`,
          dedupeKey: `network:order:${created._id}:received`,
        });
      }
    } catch (error) {
      console.error("Network: order email failed", String(created._id), error);
    }
  }
  return { order: (await NetworkOrder.findById(created._id).lean<NetworkOrderRecord>())!, created: true };
}

export async function timeline(orderId: Types.ObjectId | string, type: string, message: string, by?: string) {
  await NetworkOrder.updateOne({ _id: orderId }, { $push: { timeline: { at: new Date(), type, message, by } } });
}

/** Orders the viewer may read, newest first. */
export async function listNetworkOrders(
  viewer: NetworkViewer,
  filters: { status?: string; source?: string; search?: string; ndr?: boolean; exception?: boolean } = {},
) {
  const query: Record<string, unknown> = { ...scopeFilter(viewer.scope) };
  if (filters.status) query.status = filters.status;
  if (filters.source) query.source = filters.source;
  if (filters.ndr) query.status = "ndr";
  if (filters.exception) query.exception = { $ne: null };
  if (filters.search) {
    const s = filters.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query.$and = [{ $or: [{ number: { $regex: s, $options: "i" } }, { externalNumber: s }, { "shipments.awb": s }, { "customer.phone": s }] }];
  }
  return NetworkOrder.find(query).sort({ createdAt: -1 }).limit(300).lean<NetworkOrderRecord[]>();
}

export async function loadVisibleOrder(viewer: NetworkViewer, id: string): Promise<NetworkOrderRecord> {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Network order");
  const order = await NetworkOrder.findOne({ _id: id, ...scopeFilter(viewer.scope) }).lean<NetworkOrderRecord>();
  if (!order) throw new NotFoundError("Network order");
  return order;
}

/** The listing for a seller's external product, used by the store webhooks. */
export async function listingForExternal(connectionId: string, externalProductId: string): Promise<ListingRecord | null> {
  return NetworkListing.findOne({
    "externalRefs.connectionId": new Types.ObjectId(connectionId),
    "externalRefs.externalProductId": externalProductId,
  }).lean<ListingRecord>();
}
