/**
 * Manufacturing RFQ rules (FR-33–FR-38), without a database.
 *
 * Separate from shopper quotes (lib/quotes): an RFQ is a seller or an
 * organisation asking suppliers to make something — quantity bands, a
 * sample, a purchase order, production milestones, QC, then dispatch.
 */

export const RFQ_STATUSES = [
  "open",
  "quoted",
  "sample_requested",
  "sample_approved",
  "po_issued",
  "in_production",
  "qc",
  "ready_to_dispatch",
  "dispatched",
  "cancelled",
] as const;
export type RfqStatus = (typeof RFQ_STATUSES)[number];

export const MILESTONE_STAGES = ["material", "cutting", "stitching", "branding", "qc", "packing"] as const;
export type MilestoneStage = (typeof MILESTONE_STAGES)[number];

/** Where each status may go next. Anything else is refused. */
export const RFQ_TRANSITIONS: Record<RfqStatus, readonly RfqStatus[]> = {
  open: ["quoted", "cancelled"],
  quoted: ["quoted", "sample_requested", "po_issued", "cancelled"],
  // A rejected sample goes back to quoted: pick another supplier or ask again.
  sample_requested: ["sample_approved", "quoted", "cancelled"],
  sample_approved: ["po_issued", "cancelled"],
  po_issued: ["in_production", "cancelled"],
  in_production: ["in_production", "qc"],
  // Rework sends it back to production; a fail can be cancelled.
  qc: ["ready_to_dispatch", "in_production", "cancelled"],
  ready_to_dispatch: ["dispatched"],
  dispatched: [],
  cancelled: [],
};

export class RfqRuleError extends Error {}

export function assertTransition(from: RfqStatus, to: RfqStatus) {
  if (!RFQ_TRANSITIONS[from].includes(to)) {
    throw new RfqRuleError(`An RFQ that is ${from.replace(/_/g, " ")} cannot move to ${to.replace(/_/g, " ")}`);
  }
}

export interface QuoteBand {
  /** The smallest quantity this unit price applies to. */
  minQuantity: number;
  unitPricePaise: number;
}

/** Bands must start at 1, rise strictly, and carry whole positive paise. */
export function validateBands(bands: readonly QuoteBand[]): string[] {
  const problems: string[] = [];
  if (bands.length === 0) problems.push("Add at least one quantity band");
  const sorted = [...bands].sort((a, b) => a.minQuantity - b.minQuantity);
  if (sorted[0] && sorted[0].minQuantity !== 1) problems.push("The first band starts at quantity 1");
  for (let i = 0; i < sorted.length; i++) {
    const band = sorted[i]!;
    if (!Number.isInteger(band.minQuantity) || band.minQuantity < 1) problems.push("Quantities are whole numbers from 1");
    if (!Number.isInteger(band.unitPricePaise) || band.unitPricePaise <= 0) problems.push("Prices are whole paise above zero");
    if (i > 0 && band.minQuantity === sorted[i - 1]!.minQuantity) problems.push("Two bands start at the same quantity");
  }
  return [...new Set(problems)];
}

/** The unit price that applies to `quantity`: the band with the largest minimum not above it. */
export function unitPriceFor(bands: readonly QuoteBand[], quantity: number): number | null {
  let price: number | null = null;
  let best = 0;
  for (const band of bands) {
    if (band.minQuantity <= quantity && band.minQuantity >= best) {
      best = band.minQuantity;
      price = band.unitPricePaise;
    }
  }
  return price;
}

export interface QuoteForComparison {
  supplierVendorId: string;
  bands: readonly QuoteBand[];
  leadDays: number;
  samplePricePaise: number;
}

export interface ComparedQuote extends QuoteForComparison {
  unitPricePaise: number | null;
  totalPaise: number | null;
  rank: number;
}

/** Quotes side by side for one quantity (FR-34): cheapest total first, then the shorter lead time. */
export function compareQuotes(quotes: readonly QuoteForComparison[], quantity: number): ComparedQuote[] {
  const rows = quotes.map((q) => {
    const unit = unitPriceFor(q.bands, quantity);
    return { ...q, unitPricePaise: unit, totalPaise: unit === null ? null : unit * quantity, rank: 0 };
  });
  rows.sort((a, b) => {
    if (a.totalPaise === null) return 1;
    if (b.totalPaise === null) return -1;
    return a.totalPaise - b.totalPaise || a.leadDays - b.leadDays;
  });
  rows.forEach((r, i) => (r.rank = i + 1));
  return rows;
}

/** What a rejected sample costs the requester (FR-35), in whole paise. */
export function rejectedSampleCharge(samplePricePaise: number, chargePercent: number): number {
  if (!Number.isInteger(samplePricePaise) || samplePricePaise < 0) throw new RfqRuleError("Sample price is whole paise");
  return Math.round((samplePricePaise * Math.max(0, Math.min(100, chargePercent))) / 100);
}

/** Production is ready for QC when every stage before QC is done. */
export function readyForQc(milestones: readonly { stage: MilestoneStage; done: boolean }[]): boolean {
  const before = MILESTONE_STAGES.slice(0, MILESTONE_STAGES.indexOf("qc"));
  return before.every((stage) => milestones.some((m) => m.stage === stage && m.done));
}

export type QcResult = "pass" | "fail" | "rework";

/** Where QC sends the RFQ. A pass needs every checklist item ticked. */
export function qcOutcome(result: QcResult, checklist: readonly { ok: boolean }[]): RfqStatus {
  if (result === "pass") {
    if (checklist.length === 0 || checklist.some((c) => !c.ok)) {
      throw new RfqRuleError("A pass needs every checklist item ticked");
    }
    return "ready_to_dispatch";
  }
  return result === "rework" ? "in_production" : "cancelled";
}
