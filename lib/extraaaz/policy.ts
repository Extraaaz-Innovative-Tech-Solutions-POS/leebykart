/**
 * The Extraaaz network's business rules, in one place.
 *
 * These are the working answers to the open questions in plan.html section 11.
 * Leebykart's final numbers replace the values here; nothing else in the
 * network modules hard-codes a rule, so a changed answer is a one-file edit.
 */

export const ORGANISATION_KINDS = ["platform", "franchise", "distributor"] as const;
export type OrganisationKind = (typeof ORGANISATION_KINDS)[number];

export const NETWORK_VENDOR_KINDS = ["seller", "supplier"] as const;
export type NetworkVendorKind = (typeof NETWORK_VENDOR_KINDS)[number];

/** Which organisation kinds may sit directly above each party. */
export const ALLOWED_PARENTS: Record<OrganisationKind | NetworkVendorKind, readonly OrganisationKind[]> = {
  platform: [],
  franchise: ["platform"],
  distributor: ["franchise"],
  seller: ["distributor"],
  supplier: ["platform"],
};

/** Flip to let a seller sit directly under a franchise (open question 1). */
export const SELLER_MAY_SIT_UNDER_FRANCHISE = false;

export function allowedParentKinds(child: OrganisationKind | NetworkVendorKind): readonly OrganisationKind[] {
  if (child === "seller" && SELLER_MAY_SIT_UNDER_FRANCHISE) return ["distributor", "franchise"];
  return ALLOWED_PARENTS[child];
}

/** Only the platform owner approves withdrawals (open question 4). */
export const WITHDRAWAL_APPROVER = "platform" as const;

export const SETTLEMENT = {
  /** Days after delivery before a share leaves the hold (CM-9). */
  cycleDays: 7,
  /** Days after delivery an RTO can still arrive; the hold covers it. */
  rtoWindowDays: 7,
  /** Smallest withdrawal, in paise. */
  minimumWithdrawalPaise: 500_00,
} as const;

export const DOMAINS = {
  /** Subdomains only at launch (open question 5). */
  customDomainsEnabled: false,
  /** `{slug}.{base}`; the base comes from the environment in production. */
  subdomainBase: process.env.EXTRAAAZ_SUBDOMAIN_BASE || "leebykart.in",
} as const;

export const COURIERS = {
  /** Shiprocket is already in the registry; Delhivery is the second adapter. */
  primary: "shiprocket",
  secondary: "delhivery",
} as const;

export const CHANNELS = {
  email: true,
  sms: false,
  whatsapp: false,
} as const;

/** What a supplier charges when a sample is rejected, as a share of the sample price. */
export const REJECTED_SAMPLE_CHARGE_PERCENT = 100;

/** Monthly AI call cap per organisation, before the screens fall back to manual. */
export const AI_MONTHLY_CALL_CAP = 500;

/** Thresholds for the RTO risk score (0–100). */
export const RTO_RISK = {
  high: 60,
  medium: 35,
} as const;

/**
 * The demo commission plan, used until Leebykart names the real rates.
 * Rates are basis points of the seller's selling price (100 bp = 1%).
 */
export const DEMO_COMMISSION_PLAN = {
  name: "Launch plan (demo rates)",
  platformBp: 500,
  franchiseBp: 300,
  distributorBp: 200,
  /** The band a child may set its own rate within, per tier. */
  bands: {
    franchise: { minBp: 100, maxBp: 600 },
    distributor: { minBp: 50, maxBp: 400 },
  },
} as const;

/** A seller price must clear the supplier base by at least this much (FR-9). */
export const DEFAULT_PRICE_FLOOR_MARKUP_BP = 1000;

/**
 * GST working answers (blocker for phase 2 sign-off: GST treatment of each
 * share and the invoice series). Selling prices are GST-inclusive, as Indian
 * shelf prices are; commissions are on the taxable value.
 */
export const GST = {
  /** Rate used when a product names none, in basis points (18%). */
  defaultRateBp: 1800,
  /** The platform's registered state, deciding CGST+SGST against IGST. */
  platformStateCode: process.env.EXTRAAAZ_GST_STATE_CODE || "27",
  platformGstin: process.env.EXTRAAAZ_GSTIN || "",
  invoicePrefix: process.env.EXTRAAAZ_INVOICE_PREFIX || "LBK",
  /** Commission statements carry GST on the commission itself (services, 18%). */
  commissionRateBp: 1800,
} as const;

/** Annual licence fee per tier, in paise (CM-4); charged to the wallet. */
export const LICENCE_FEE_PAISE = {
  franchise: 50_000_00,
  distributor: 10_000_00,
} as const;

/** A shipped-and-returned parcel costs the seller this much forward-plus-return shipping (CM-6). */
export const RTO_CHARGE_TO_SELLER = true;
