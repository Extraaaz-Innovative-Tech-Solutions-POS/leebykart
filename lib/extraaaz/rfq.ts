import "server-only";

import { randomBytes } from "node:crypto";
import { Types } from "mongoose";
import { AuthorizationError, NotFoundError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { NetworkRfq, type NetworkRfqRecord } from "@/models/network/rfq.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import { Vendor } from "@/models/vendor.model";
import { LEDGER_ACCOUNT } from "@/lib/finance/accounts";
import {
  PARTY_PAYABLE,
  sampleChargePostings,
  walletTopUpPostings,
  type NetworkPostingDraft,
  type PartyRef,
} from "@/lib/finance/waterfall";
import { postDrafts, walletSummary } from "@/lib/extraaaz/ledger";
import { networkAudit } from "@/lib/extraaaz/audit";
import { networkAiText } from "@/lib/extraaaz/ai";
import { sendNetworkEmail, vendorEmail } from "@/lib/extraaaz/notify";
import { vendorOrgPath } from "@/lib/extraaaz/organisations";
import { REJECTED_SAMPLE_CHARGE_PERCENT } from "@/lib/extraaaz/policy";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import {
  MILESTONE_STAGES,
  RfqRuleError,
  assertTransition,
  compareQuotes,
  qcOutcome,
  readyForQc,
  rejectedSampleCharge,
  unitPriceFor,
  validateBands,
  type MilestoneStage,
  type QcResult,
  type QuoteBand,
  type RfqStatus,
} from "@/lib/extraaaz/rfq-rules";

type RequesterKind = "seller" | "franchise" | "distributor" | "platform";

function rule<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RfqRuleError) throw new ValidationError(error.message);
    throw error;
  }
}

function requesterOf(viewer: NetworkViewer): { kind: RequesterKind; id: string | null } {
  if (viewer.scope.level === "platform") return { kind: "platform", id: null };
  if (viewer.scope.level === "organisation") return { kind: viewer.scope.kind, id: viewer.scope.organisationId };
  if (viewer.scope.vendorKind === "seller") return { kind: "seller", id: viewer.scope.vendorId };
  throw new AuthorizationError("Suppliers answer RFQs; they do not raise them");
}

function isSupplier(viewer: NetworkViewer): viewer is NetworkViewer & { scope: { level: "vendor"; vendorKind: "supplier"; vendorId: string } } {
  return viewer.scope.level === "vendor" && viewer.scope.vendorKind === "supplier";
}

/** The Mongo filter of RFQs a viewer may see: their branch, their own, or the ones they were invited to quote. */
function visibleFilter(viewer: NetworkViewer): Record<string, unknown> {
  if (viewer.scope.level === "platform") return {};
  if (viewer.scope.level === "organisation") return { orgPath: viewer.scope.organisationId };
  if (isSupplier(viewer)) return { invitedSupplierIds: viewer.scope.vendorId };
  return { sellerVendorId: viewer.scope.vendorId };
}

function isRequester(viewer: NetworkViewer, rfq: NetworkRfqRecord): boolean {
  if (viewer.scope.level === "platform") return true;
  const r = requesterOf(viewer);
  return rfq.requester.kind === r.kind && (rfq.requester.id ?? null) === r.id;
}

async function loadVisible(viewer: NetworkViewer, id: string) {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("RFQ");
  const rfq = await NetworkRfq.findOne({ _id: id, ...visibleFilter(viewer) }).lean<NetworkRfqRecord>();
  if (!rfq) throw new NotFoundError("RFQ");
  return rfq;
}

/** What a supplier sees: only its own quote, never a competitor's. */
function redactFor(viewer: NetworkViewer, rfq: NetworkRfqRecord) {
  if (!isSupplier(viewer)) return rfq;
  const mine = viewer.scope.vendorId;
  return {
    ...rfq,
    quotes: rfq.quotes.filter((q) => q.supplierVendorId === mine),
    invitedSupplierIds: [mine],
    aiDraft: undefined,
  };
}

async function pathFor(requester: { kind: RequesterKind; id: string | null }): Promise<string[]> {
  if (requester.kind === "platform" || !requester.id) return [];
  if (requester.kind === "seller") return (await vendorOrgPath(requester.id)).path;
  const org = await NetworkOrganisation.findById(requester.id).select("path").lean<OrganisationRecord>();
  return org ? [...org.path.map(String), String(org._id)] : [];
}

function event(by: string, name: string, note?: string) {
  return { at: new Date(), by, event: name, note };
}

async function move(rfq: NetworkRfqRecord, to: RfqStatus, set: Record<string, unknown>, timeline: ReturnType<typeof event>) {
  rule(() => assertTransition(rfq.status as RfqStatus, to));
  const updated = await NetworkRfq.findOneAndUpdate(
    { _id: rfq._id, status: rfq.status },
    { $set: { ...set, status: to }, $push: { timeline } },
    { new: true },
  ).lean<NetworkRfqRecord>();
  if (!updated) throw new ValidationError("The RFQ changed while you were working. Reload and try again.");
  return updated;
}

export async function listRfqs(viewer: NetworkViewer, filters: { status?: string } = {}) {
  const query: Record<string, unknown> = visibleFilter(viewer);
  if (filters.status) query.status = filters.status;
  const rows = await NetworkRfq.find(query).sort({ createdAt: -1 }).limit(300).lean<NetworkRfqRecord[]>();
  return rows.map((r) => redactFor(viewer, r));
}

export async function getRfq(viewer: NetworkViewer, id: string) {
  const rfq = await loadVisible(viewer, id);
  const supplierIds = [...new Set([...rfq.invitedSupplierIds, ...rfq.quotes.map((q) => q.supplierVendorId)])];
  const suppliers = await Vendor.find({ _id: { $in: supplierIds.filter((s) => Types.ObjectId.isValid(s)) } })
    .select("_id storeName")
    .lean<{ _id: Types.ObjectId; storeName: string }[]>();
  const names = Object.fromEntries(suppliers.map((s) => [String(s._id), s.storeName]));
  const comparison = isSupplier(viewer)
    ? []
    : compareQuotes(
        rfq.quotes.map((q) => ({
          supplierVendorId: q.supplierVendorId,
          bands: q.bands as QuoteBand[],
          leadDays: q.leadDays,
          samplePricePaise: q.samplePricePaise ?? 0,
        })),
        rfq.quantity,
      );
  return { rfq: redactFor(viewer, rfq), supplierNames: names, comparison, canManage: isRequester(viewer, rfq) };
}

export async function createRfq(
  viewer: NetworkViewer,
  input: {
    title: string;
    description?: string;
    techPackUrl?: string;
    photos?: string[];
    quantity: number;
    branding?: { logo?: boolean; labels?: boolean; packaging?: boolean; notes?: string };
    targetDate?: string;
    supplierIds?: string[];
  },
  context: AuditContext,
) {
  const requester = requesterOf(viewer);
  if (!input.techPackUrl && !(input.photos?.length) && !input.description?.trim()) {
    throw new ValidationError("Add a photo, a tech pack, or a description of what to make");
  }
  const suppliers = await validSuppliers(input.supplierIds ?? []);
  const number = `RFQ-${new Date().toISOString().slice(2, 7).replace("-", "")}-${randomBytes(3).toString("hex").toUpperCase()}`;
  const created = await NetworkRfq.create({
    number,
    requester,
    requestedBy: viewer.userId,
    orgPath: await pathFor(requester),
    sellerVendorId: requester.kind === "seller" ? requester.id : undefined,
    title: input.title.trim(),
    description: input.description?.trim(),
    techPackUrl: input.techPackUrl,
    photos: input.photos ?? [],
    quantity: input.quantity,
    branding: input.branding ?? {},
    targetDate: input.targetDate ? new Date(input.targetDate) : undefined,
    invitedSupplierIds: suppliers,
    milestones: MILESTONE_STAGES.map((stage) => ({ stage, done: false })),
    timeline: [event(viewer.userId, "created", `${input.quantity} units`)],
  });
  await notifySuppliers(suppliers, created.number, created.title);
  await networkAudit(context, {
    action: "CREATE",
    resource: "networkRfq",
    resourceId: String(created._id),
    resourceName: created.number,
    summary: `RFQ ${created.number} raised for ${input.quantity} × ${created.title}`,
  });
  return created.toObject();
}

async function validSuppliers(ids: readonly string[]): Promise<string[]> {
  const clean = [...new Set(ids.filter((id) => Types.ObjectId.isValid(id)))];
  if (clean.length === 0) return [];
  const found = await Vendor.find({ _id: { $in: clean }, "network.kind": "supplier", "network.suspendedAt": null })
    .select("_id")
    .lean<{ _id: Types.ObjectId }[]>();
  return found.map((f) => String(f._id));
}

async function notifySuppliers(ids: readonly string[], number: string, title: string) {
  if (ids.length === 0) return;
  const vendors = await Vendor.find({ _id: { $in: ids } }).select("storeName").lean<{ _id: Types.ObjectId; email?: string | null; storeName: string }[]>();
  for (const v of vendors) {
    v.email = await vendorEmail(String(v._id));
    if (!v.email) continue;
    await sendNetworkEmail({
      organisationId: null,
      to: v.email,
      subject: `New manufacturing request ${number}`,
      heading: `Quote for ${title}`,
      body: `${v.storeName}, you are invited to quote on ${number}. Open the partner portal to send quantity bands, lead time and the sample price.`,
      actionLabel: "Open the portal",
      actionUrl: `${(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "")}/network`,
      dedupeKey: `network:rfq:${number}:invite:${v.email}`,
    }).catch(() => undefined);
  }
}

export async function inviteSuppliers(viewer: NetworkViewer, id: string, supplierIds: string[]) {
  const rfq = await loadVisible(viewer, id);
  if (!isRequester(viewer, rfq)) throw new AuthorizationError();
  if (!["open", "quoted"].includes(rfq.status)) throw new ValidationError("Suppliers are invited before a sample or purchase order");
  const add = (await validSuppliers(supplierIds)).filter((s) => !rfq.invitedSupplierIds.includes(s));
  if (add.length === 0) throw new ValidationError("Choose at least one new, active supplier");
  await NetworkRfq.updateOne(
    { _id: rfq._id },
    { $addToSet: { invitedSupplierIds: { $each: add } }, $push: { timeline: event(viewer.userId, "suppliers_invited", `${add.length} invited`) } },
  );
  await notifySuppliers(add, rfq.number, rfq.title);
}

/** A supplier quotes, or replaces its quote while the RFQ is still being compared. */
export async function submitQuote(
  viewer: NetworkViewer,
  id: string,
  input: { bands: QuoteBand[]; leadDays: number; samplePricePaise: number; notes?: string },
) {
  if (!isSupplier(viewer)) throw new AuthorizationError("Only an invited supplier quotes");
  const rfq = await loadVisible(viewer, id);
  if (!["open", "quoted"].includes(rfq.status)) throw new ValidationError("This RFQ is no longer taking quotes");
  const problems = validateBands(input.bands);
  if (problems.length) throw new ValidationError({ bands: problems });
  const supplierVendorId = viewer.scope.vendorId;
  const quote = { supplierVendorId, ...input, bands: [...input.bands].sort((a, b) => a.minQuantity - b.minQuantity), submittedAt: new Date() };
  await NetworkRfq.updateOne({ _id: rfq._id }, { $pull: { quotes: { supplierVendorId } } });
  const to: RfqStatus = "quoted";
  rule(() => assertTransition(rfq.status as RfqStatus, to));
  await NetworkRfq.updateOne(
    { _id: rfq._id },
    { $push: { quotes: quote, timeline: event(viewer.userId, "quoted", `Lead time ${input.leadDays} days`) }, $set: { status: to } },
  );
}

export async function draftSpecWithAi(viewer: NetworkViewer, id: string) {
  const rfq = await loadVisible(viewer, id);
  if (!isRequester(viewer, rfq)) throw new AuthorizationError();
  const organisationId = rfq.orgPath.length ? rfq.orgPath[rfq.orgPath.length - 1]! : null;
  const result = await networkAiText({
    organisationId,
    feature: "rfq_spec",
    instructions:
      "You write manufacturing specifications for Indian apparel and accessories suppliers. Write a concise tech spec: materials, construction, sizes, colours, branding placement, packing, QC points, and three quantity bands to ask a price for. Use headings and short bullet lines.",
    prompt: JSON.stringify({
      title: rfq.title,
      description: rfq.description,
      quantity: rfq.quantity,
      branding: rfq.branding,
      targetDate: rfq.targetDate,
      hasTechPack: Boolean(rfq.techPackUrl),
      photoCount: rfq.photos.length,
    }),
  });
  if (!result.ok) return result;
  await NetworkRfq.updateOne(
    { _id: rfq._id },
    { $set: { aiDraft: { spec: result.text, generatedAt: new Date() } }, $push: { timeline: event(viewer.userId, "ai_draft") } },
  );
  return result;
}

/** The requester saves the edited spec; only a person's edit ever becomes the description suppliers read. */
export async function saveSpec(viewer: NetworkViewer, id: string, description: string) {
  const rfq = await loadVisible(viewer, id);
  if (!isRequester(viewer, rfq)) throw new AuthorizationError();
  await NetworkRfq.updateOne(
    { _id: rfq._id },
    { $set: { description: description.trim() }, $push: { timeline: event(viewer.userId, "spec_edited") } },
  );
}

export async function requestSample(viewer: NetworkViewer, id: string, supplierVendorId: string) {
  const rfq = await loadVisible(viewer, id);
  if (!isRequester(viewer, rfq)) throw new AuthorizationError();
  const quote = rfq.quotes.find((q) => q.supplierVendorId === supplierVendorId);
  if (!quote) throw new ValidationError("That supplier has not quoted");
  return move(
    rfq,
    "sample_requested",
    {
      selectedSupplierId: supplierVendorId,
      sample: { status: "requested", pricePaise: quote.samplePricePaise ?? 0, requestedAt: new Date(), chargePaise: 0 },
    },
    event(viewer.userId, "sample_requested", supplierVendorId),
  );
}

/** Approve the sample, or reject it and charge the requester's wallet (FR-35). */
export async function decideSample(
  viewer: NetworkViewer,
  id: string,
  input: { decision: "approved" | "rejected"; note?: string },
  context: AuditContext,
) {
  const rfq = await loadVisible(viewer, id);
  if (!isRequester(viewer, rfq)) throw new AuthorizationError();
  if (rfq.status !== "sample_requested" || !rfq.selectedSupplierId) throw new ValidationError("No sample is waiting for a decision");
  let charge = 0;
  if (input.decision === "rejected") {
    charge = rejectedSampleCharge(rfq.sample?.pricePaise ?? 0, REJECTED_SAMPLE_CHARGE_PERCENT);
    if (charge > 0 && rfq.requester.kind !== "platform") {
      await postDrafts(
        sampleChargePostings(
          `rfq:${rfq._id}:sample:${rfq.selectedSupplierId}:${rfq.sample?.requestedAt?.getTime() ?? 0}`,
          rfq.requester as PartyRef,
          rfq.selectedSupplierId,
          charge,
        ),
        { orgPath: rfq.orgPath, sellerVendorId: rfq.sellerVendorId ?? undefined, supplierVendorIds: [rfq.selectedSupplierId] },
      );
    }
  }
  const updated = await move(
    rfq,
    input.decision === "approved" ? "sample_approved" : "quoted",
    {
      "sample.status": input.decision,
      "sample.decidedAt": new Date(),
      "sample.note": input.note,
      "sample.chargePaise": charge,
      ...(input.decision === "rejected" ? { selectedSupplierId: null } : {}),
    },
    event(viewer.userId, `sample_${input.decision}`, charge ? `Charged ₹${(charge / 100).toFixed(2)}` : input.note),
  );
  await networkAudit(context, {
    action: input.decision === "approved" ? "APPROVAL" : "REJECTION",
    resource: "networkRfq",
    resourceId: String(rfq._id),
    resourceName: rfq.number,
    summary: `Sample ${input.decision}${charge ? `; ₹${(charge / 100).toFixed(2)} charged to the requester` : ""}`,
  });
  return updated;
}

/** Lock price, quantity and date (FR-36). A sample is optional; a rejected one sent the RFQ back to quoted. */
export async function issuePurchaseOrder(
  viewer: NetworkViewer,
  id: string,
  input: { supplierVendorId?: string; quantity?: number; deliveryDate: string },
  context: AuditContext,
) {
  const rfq = await loadVisible(viewer, id);
  if (!isRequester(viewer, rfq)) throw new AuthorizationError();
  const supplierVendorId = rfq.status === "sample_approved" ? rfq.selectedSupplierId! : input.supplierVendorId;
  const quote = rfq.quotes.find((q) => q.supplierVendorId === supplierVendorId);
  if (!quote || !supplierVendorId) throw new ValidationError("Choose a supplier that quoted");
  const quantity = input.quantity ?? rfq.quantity;
  const unit = unitPriceFor(quote.bands as QuoteBand[], quantity);
  if (unit === null) throw new ValidationError("That quantity is outside the supplier's bands");
  const delivery = new Date(input.deliveryDate);
  if (Number.isNaN(delivery.getTime()) || delivery.getTime() < Date.now()) throw new ValidationError("Pick a delivery date in the future");
  const po = {
    number: `PO-${rfq.number.slice(4)}`,
    supplierVendorId,
    unitPricePaise: unit,
    quantity,
    totalPaise: unit * quantity,
    deliveryDate: delivery,
    lockedAt: new Date(),
    advancePaise: 0,
  };
  const updated = await move(rfq, "po_issued", { po, selectedSupplierId: supplierVendorId }, event(viewer.userId, "po_issued", po.number));
  await networkAudit(context, {
    action: "CREATE",
    resource: "networkRfq",
    resourceId: String(rfq._id),
    resourceName: po.number,
    summary: `Purchase order ${po.number}: ${quantity} × ₹${(unit / 100).toFixed(2)} = ₹${(po.totalPaise / 100).toFixed(2)}`,
  });
  return updated;
}

/**
 * The advance against a purchase order: from the requester's wallet, or
 * recorded as a gateway payment the platform received. Either way it lands
 * in the supplier's wallet (FR-36).
 */
export async function payAdvance(
  viewer: NetworkViewer,
  id: string,
  input: { amountPaise: number; method: "wallet" | "gateway"; reference?: string },
  context: AuditContext,
) {
  const rfq = await loadVisible(viewer, id);
  if (!isRequester(viewer, rfq)) throw new AuthorizationError();
  if (rfq.status !== "po_issued" || !rfq.po?.supplierVendorId) throw new ValidationError("Issue the purchase order first");
  if (rfq.po.advancePaise) throw new ValidationError("The advance is already paid");
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0 || input.amountPaise > (rfq.po.totalPaise ?? 0)) {
    throw new ValidationError({ amountPaise: ["Between ₹0.01 and the order total"] });
  }
  const supplier: PartyRef = { kind: "supplier", id: rfq.po.supplierVendorId };
  const key = `rfq:${rfq._id}:advance`;
  let drafts: NetworkPostingDraft[];
  if (input.method === "wallet") {
    if (rfq.requester.kind === "platform") throw new ValidationError("The platform has no wallet; record a gateway payment");
    const payer = rfq.requester as PartyRef;
    const wallet = await walletSummary(payer);
    if (wallet.availablePaise < input.amountPaise) throw new ValidationError("Not enough available in the wallet");
    drafts = [
      {
        key,
        debit: PARTY_PAYABLE[payer.kind],
        credit: LEDGER_ACCOUNT.SUPPLIER_PAYABLE,
        amountPaise: input.amountPaise,
        party: payer,
        counterparty: supplier,
        event: "advance",
        note: `Advance on ${rfq.po.number}`,
      },
    ];
  } else {
    if (!input.reference?.trim()) throw new ValidationError({ reference: ["Enter the payment reference"] });
    if (viewer.scope.level !== "platform") throw new AuthorizationError("The platform records gateway payments");
    drafts = walletTopUpPostings(key, supplier, input.amountPaise, "advance");
  }
  await postDrafts(drafts, {
    orgPath: rfq.orgPath,
    sellerVendorId: rfq.sellerVendorId ?? undefined,
    supplierVendorIds: [rfq.po.supplierVendorId],
  });
  await NetworkRfq.updateOne(
    { _id: rfq._id },
    {
      $set: {
        "po.advancePaise": input.amountPaise,
        "po.advancePaidAt": new Date(),
        "po.advanceMethod": input.method,
        "po.advanceRef": input.reference,
      },
      $push: { timeline: event(viewer.userId, "advance_paid", `₹${(input.amountPaise / 100).toFixed(2)} by ${input.method}`) },
    },
  );
  await networkAudit(context, {
    action: "PAYMENT",
    resource: "networkRfq",
    resourceId: String(rfq._id),
    resourceName: rfq.po.number ?? rfq.number,
    summary: `Advance ₹${(input.amountPaise / 100).toFixed(2)} paid by ${input.method}`,
  });
}

/** The manufacturer ticks a stage (FR-37). The first tick starts production. */
export async function markMilestone(viewer: NetworkViewer, id: string, input: { stage: MilestoneStage; note?: string }) {
  const rfq = await loadVisible(viewer, id);
  const supplierActs = isSupplier(viewer) && rfq.po?.supplierVendorId === viewer.scope.vendorId;
  if (!supplierActs && viewer.scope.level !== "platform") throw new AuthorizationError("The manufacturer updates production");
  if (input.stage === "qc") throw new ValidationError("QC is recorded by the requester");
  const milestones = rfq.milestones.map((m) =>
    m.stage === input.stage ? { stage: m.stage, done: true, at: new Date(), note: input.note } : m,
  );
  // Packing follows a QC pass and does not move the RFQ on; dispatch waits for it.
  if (input.stage === "packing") {
    if (rfq.status !== "ready_to_dispatch") throw new ValidationError("Packing is recorded after QC passes");
    await NetworkRfq.updateOne(
      { _id: rfq._id },
      { $set: { milestones }, $push: { timeline: event(viewer.userId, "milestone_packing", input.note) } },
    );
    return (await NetworkRfq.findById(rfq._id).lean<NetworkRfqRecord>())!;
  }
  if (!["po_issued", "in_production"].includes(rfq.status)) throw new ValidationError("Production updates follow the purchase order");
  const next: RfqStatus = readyForQc(milestones as { stage: MilestoneStage; done: boolean }[]) ? "qc" : "in_production";
  return move(rfq, next, { milestones }, event(viewer.userId, `milestone_${input.stage}`, input.note));
}

export async function recordQc(
  viewer: NetworkViewer,
  id: string,
  input: { result: QcResult; checklist: { item: string; ok: boolean }[]; note?: string },
  context: AuditContext,
) {
  const rfq = await loadVisible(viewer, id);
  if (!isRequester(viewer, rfq)) throw new AuthorizationError("The requester or the platform records QC");
  if (rfq.status !== "qc") throw new ValidationError("Production is not ready for QC");
  const to = rule(() => qcOutcome(input.result, input.checklist));
  const set: Record<string, unknown> = {
    qc: { result: input.result, checklist: input.checklist, note: input.note, at: new Date(), by: viewer.userId },
  };
  if (to === "in_production") {
    set.milestones = rfq.milestones.map((m) => (["branding", "packing"].includes(m.stage) ? { stage: m.stage, done: false } : m));
  }
  if (to === "ready_to_dispatch") {
    set.milestones = rfq.milestones.map((m) => (m.stage === "qc" ? { stage: "qc", done: true, at: new Date() } : m));
  }
  const updated = await move(rfq, to, set, event(viewer.userId, `qc_${input.result}`, input.note));
  await networkAudit(context, {
    action: "STATUS_CHANGE",
    resource: "networkRfq",
    resourceId: String(rfq._id),
    resourceName: rfq.number,
    summary: `QC ${input.result}`,
  });
  return updated;
}

/** Dispatch on the same courier path as orders: the AWB is recorded on the RFQ (FR-38). */
export async function dispatchRfq(
  viewer: NetworkViewer,
  id: string,
  input:
    | { courier: string; awb: string; address?: string }
    | { book: { name: string; line1: string; line2?: string; city: string; state: string; pincode: string; phone?: string; weightGrams: number } },
  context: AuditContext,
) {
  const rfq = await loadVisible(viewer, id);
  const supplierActs = isSupplier(viewer) && rfq.po?.supplierVendorId === viewer.scope.vendorId;
  if (!supplierActs && viewer.scope.level !== "platform") throw new AuthorizationError("The manufacturer or the platform dispatches");
  if (!rfq.milestones.some((m) => m.stage === "packing" && m.done)) throw new ValidationError("Mark packing done before dispatch");
  if ("book" in input) {
    const { bookAdhocParcel } = await import("@/lib/extraaaz/logistics");
    const b = input.book;
    const booked = await bookAdhocParcel({
      reference: `${rfq.po?.number ?? rfq.number}-dispatch`,
      supplierVendorId: rfq.po!.supplierVendorId!,
      shipTo: b,
      weightGrams: b.weightGrams,
      declaredPaise: rfq.po?.totalPaise ?? 0,
      description: rfq.title,
    });
    input = { courier: booked.carrier, awb: booked.awb, address: [b.name, b.line1, b.line2, b.city, b.state, b.pincode].filter(Boolean).join(", ") };
  }
  const updated = await move(
    rfq,
    "dispatched",
    { dispatch: { courier: input.courier, awb: input.awb, address: input.address, at: new Date() } },
    event(viewer.userId, "dispatched", `${input.courier} ${input.awb}`),
  );
  await networkAudit(context, {
    action: "STATUS_CHANGE",
    resource: "networkRfq",
    resourceId: String(rfq._id),
    resourceName: rfq.number,
    summary: `Dispatched by ${input.courier}, AWB ${input.awb}`,
  });
  return updated;
}

export async function cancelRfq(viewer: NetworkViewer, id: string, reason: string) {
  const rfq = await loadVisible(viewer, id);
  if (!isRequester(viewer, rfq)) throw new AuthorizationError();
  return move(rfq, "cancelled", {}, event(viewer.userId, "cancelled", reason));
}

/** RFQs that became purchase orders (BO-7), for the viewer's tree. */
export async function rfqConversion(viewer: NetworkViewer) {
  const rows = await NetworkRfq.aggregate<{ _id: string; count: number }>([
    { $match: visibleFilter(viewer) },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  const by = Object.fromEntries(rows.map((r) => [r._id, r.count]));
  const total = rows.reduce((s, r) => s + r.count, 0);
  const converted = ["po_issued", "in_production", "qc", "ready_to_dispatch", "dispatched"].reduce((s, k) => s + (by[k] ?? 0), 0);
  return { total, converted, dispatched: by.dispatched ?? 0, cancelled: by.cancelled ?? 0, rateBp: total ? Math.round((converted * 10_000) / total) : 0, byStatus: by };
}
