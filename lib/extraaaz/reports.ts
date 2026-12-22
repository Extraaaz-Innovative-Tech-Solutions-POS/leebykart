import "server-only";

import { Types } from "mongoose";
import { AuthorizationError } from "@/lib/api/errors";
import { AuditLog } from "@/models/audit-log.model";
import { Category } from "@/models";
import { CARRIER_PROVIDER_LABELS, CARRIER_PROVIDERS } from "@/lib/shipping/carrier-config";
import { Vendor } from "@/models/vendor.model";
import { NetworkAiUsage } from "@/models/network/ai-usage.model";
import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import { AI_MONTHLY_CALL_CAP } from "@/lib/extraaaz/policy";
import { branchPerformance, dashboard, supplierPerformance, type ReportOrder } from "@/lib/extraaaz/reports-core";
import { orderSplit } from "@/lib/extraaaz/settlement";
import { scopeFilter } from "@/lib/extraaaz/tree";

export const REPORTS = ["dashboard", "suppliers", "franchises", "distributors", "ai", "audit"] as const;
export type ReportKind = (typeof REPORTS)[number];

export interface ReportRange {
  from?: Date;
  to?: Date;
  /** A branch under the viewer: only orders through it. */
  organisationId?: string;
  categoryId?: string;
  carrier?: string;
}

const MAX_ORDERS = 20_000;

async function scopedOrders(viewer: NetworkViewer, range: ReportRange): Promise<ReportOrder[]> {
  const createdAt: Record<string, Date> = {};
  if (range.from) createdAt.$gte = range.from;
  if (range.to) createdAt.$lte = range.to;
  const and: Record<string, unknown>[] = [scopeFilter(viewer.scope)];
  if (Object.keys(createdAt).length) and.push({ createdAt });
  if (range.organisationId && viewer.scope.level !== "vendor") and.push({ orgPath: range.organisationId });
  if (range.categoryId) and.push({ "lines.categoryIds": range.categoryId });
  if (range.carrier) and.push({ "shipments.carrier": range.carrier });
  const orders = await NetworkOrder.find({ $and: and })
    .sort({ createdAt: -1 })
    .limit(MAX_ORDERS)
    .select("status payment totalPaise shippingPaise createdAt franchiseId distributorId sellerVendorId exception lines rates postedAt timeline shipments.supplierVendorId shipments.status shipments.shippedAt shipments.deliveredAt")
    .lean<NetworkOrderRecord[]>();
  return orders.map((o) => {
    const allocatedAt = (o.timeline ?? []).find((t) => t.type === "allocated")?.at ?? null;
    let totals: ReportOrder["totals"] = null;
    if (o.postedAt) {
      try {
        totals = orderSplit(o).totals;
      } catch {
        totals = null;
      }
    }
    return {
      status: o.status,
      payment: o.payment,
      totalPaise: o.totalPaise,
      createdAt: o.createdAt,
      franchiseId: o.franchiseId,
      distributorId: o.distributorId,
      sellerVendorId: o.sellerVendorId,
      exception: o.exception,
      lines: o.lines,
      shipments: (o.shipments ?? []).map((s) => ({
        supplierVendorId: s.supplierVendorId,
        status: s.status,
        shippedAt: s.shippedAt,
        deliveredAt: s.deliveredAt,
        allocatedAt,
      })),
      totals,
    };
  });
}

async function names(orgIds: string[], vendorIds: string[]) {
  const [orgs, vendors] = await Promise.all([
    orgIds.length
      ? NetworkOrganisation.find({ _id: { $in: orgIds.filter((id) => Types.ObjectId.isValid(id)) } }).select("name").lean<{ _id: Types.ObjectId; name: string }[]>()
      : [],
    vendorIds.length
      ? Vendor.find({ _id: { $in: vendorIds.filter((id) => Types.ObjectId.isValid(id)) } }).select("storeName").lean<{ _id: Types.ObjectId; storeName: string }[]>()
      : [],
  ]);
  return new Map<string, string>([...orgs.map((o) => [String(o._id), o.name] as const), ...vendors.map((v) => [String(v._id), v.storeName] as const)]);
}

/** The choices for the report filters: branches under the viewer, categories, couriers. */
export async function reportFilters(viewer: NetworkViewer) {
  const scope = viewer.scope;
  const [branches, categories] = await Promise.all([
    scope.level === "vendor"
      ? []
      : NetworkOrganisation.find(scope.level === "platform" ? { kind: { $ne: "platform" } } : { path: scope.organisationId })
          .select("name kind")
          .sort({ name: 1 })
          .limit(500)
          .lean<Array<{ _id: Types.ObjectId; name: string; kind: string }>>(),
    Category.find({}).select("name").sort({ name: 1 }).limit(500).lean<Array<{ _id: Types.ObjectId; name: string }>>(),
  ]);
  return {
    branches: branches.map((b) => ({ id: String(b._id), name: b.name, kind: b.kind })),
    categories: categories.map((c) => ({ id: String(c._id), name: c.name })),
    carriers: CARRIER_PROVIDERS.map((id) => ({ id, name: CARRIER_PROVIDER_LABELS[id] })),
  };
}

export async function networkDashboard(viewer: NetworkViewer, range: ReportRange) {
  return dashboard(await scopedOrders(viewer, range));
}

/** The owner sees every supplier; a supplier sees its own row. */
export async function supplierReport(viewer: NetworkViewer, range: ReportRange) {
  const scope = viewer.scope;
  const ownRow = scope.level === "vendor" && scope.vendorKind === "supplier";
  if (scope.level !== "platform" && !ownRow) throw new AuthorizationError("Supplier performance is the owner's report");
  let rows = supplierPerformance(await scopedOrders(viewer, range));
  if (ownRow) rows = rows.filter((r) => r.supplierVendorId === scope.vendorId);
  const named = await names([], rows.map((r) => r.supplierVendorId));
  return rows.map((r) => ({ ...r, name: named.get(r.supplierVendorId) ?? r.supplierVendorId }));
}

/** The owner sees every branch; a franchise sees its distributors. */
export async function branchReport(viewer: NetworkViewer, range: ReportRange, kind: "franchise" | "distributor") {
  const scope = viewer.scope;
  const franchiseOwnDistributors = scope.level === "organisation" && scope.kind === "franchise" && kind === "distributor";
  if (scope.level !== "platform" && !franchiseOwnDistributors) throw new AuthorizationError("This report is for the owner");
  const rows = branchPerformance(await scopedOrders(viewer, range), kind === "franchise" ? "franchiseId" : "distributorId");
  const named = await names(rows.map((r) => r.organisationId), []);
  return rows.map((r) => ({ ...r, name: named.get(r.organisationId) ?? r.organisationId }));
}

/** AI calls and refusals per organisation and feature for a month (AI-6). */
export async function aiCostReport(viewer: NetworkViewer, month?: string) {
  if (viewer.scope.level !== "platform") throw new AuthorizationError("The AI cost report is the owner's report");
  const filter: Record<string, unknown> = {};
  if (month && /^\d{4}-\d{2}$/.test(month)) filter.month = month;
  const rows = await NetworkAiUsage.find(filter).sort({ month: -1, calls: -1 }).limit(2000).lean();
  const orgIds = rows.map((r) => r.organisationId).filter((id) => id !== "platform");
  const [named, caps] = await Promise.all([
    names(orgIds, []),
    NetworkOrganisation.find({ _id: { $in: orgIds.filter((id) => Types.ObjectId.isValid(id)) } })
      .select("aiUsage.cap")
      .lean<Array<OrganisationRecord & { aiUsage?: { cap?: number | null } }>>(),
  ]);
  const capById = new Map(caps.map((o) => [String(o._id), o.aiUsage?.cap ?? AI_MONTHLY_CALL_CAP]));
  return rows.map((r) => {
    const byFeature = r.byFeature instanceof Map ? Object.fromEntries(r.byFeature) : ((r.byFeature ?? {}) as Record<string, number>);
    return {
      organisationId: r.organisationId,
      name: r.organisationId === "platform" ? "Platform" : named.get(r.organisationId) ?? r.organisationId,
      month: r.month,
      calls: r.calls ?? 0,
      refused: r.refused ?? 0,
      cap: r.organisationId === "platform" ? AI_MONTHLY_CALL_CAP : capById.get(r.organisationId) ?? AI_MONTHLY_CALL_CAP,
      byFeature,
    };
  });
}

const NETWORK_RESOURCES = [
  "networkOrganisation",
  "networkCommissionPlan",
  "networkWithdrawal",
  "networkListing",
  "networkCatalogueItem",
  "networkUnlistedRequest",
  "storeConnection",
  "networkOrder",
  "networkRfq",
  "networkTicket",
  "vendor",
];

/** The network audit trail: money, permission, price and KYC decisions (owner only). */
export async function auditReport(viewer: NetworkViewer, range: ReportRange, limit = 2000) {
  if (viewer.scope.level !== "platform") throw new AuthorizationError("The audit log is the owner's report");
  const createdAt: Record<string, Date> = {};
  if (range.from) createdAt.$gte = range.from;
  if (range.to) createdAt.$lte = range.to;
  const filter: Record<string, unknown> = { resource: { $in: NETWORK_RESOURCES }, ...(Object.keys(createdAt).length ? { createdAt } : {}) };
  const rows = await AuditLog.find(filter)
    .sort({ createdAt: -1 })
    .limit(limit)
    .select("createdAt action resource resourceId resourceName userEmail userRole changes.summary success")
    .lean<Array<{ createdAt: Date; action: string; resource: string; resourceId?: string; resourceName?: string; userEmail?: string; userRole?: string; changes?: { summary?: string }; success?: boolean }>>();
  return rows.map((r) => ({
    at: r.createdAt,
    action: r.action,
    resource: r.resource,
    resourceId: r.resourceId ?? "",
    resourceName: r.resourceName ?? "",
    by: r.userEmail ?? "system",
    role: r.userRole ?? "",
    summary: r.changes?.summary ?? "",
    success: r.success !== false,
  }));
}
