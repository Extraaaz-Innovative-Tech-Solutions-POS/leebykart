import type { AffiliatePayoutMethod } from "@/lib/affiliate/payout-methods";
import type { AffiliateTaxFormType, AffiliateTaxStatus } from "@/lib/affiliate/account-view";
import type { AffiliateProgramFacts } from "@/components/account/affiliate/affiliate-application-form";
import type { AffiliateApplicationSummary } from "@/components/account/affiliate/affiliate-status-card";

/** The store-wide program facts `/api/affiliate/me` hands every visitor — policy, nothing personal. */
export interface AffiliateProgramSettings extends AffiliateProgramFacts {
  minPayoutByCurrency: Record<string, number>;
  payoutDayOfMonth: number;
  creditBonusPercent: number;
}

export interface AffiliateTaxState {
  status: AffiliateTaxStatus;
  country?: string;
  legalName?: string;
  formType?: AffiliateTaxFormType;
  taxId?: string;
  hasDocument?: boolean;
  note?: string;
}

export interface AffiliateCampaignCode {
  id: string;
  code: string;
  label?: string;
  status: "active" | "disabled";
  shareLink: string;
  createdAt: string;
  /** Human clicks and credited orders over the last 90 days. */
  stats: { clicks: number; orders: number };
}

export interface AffiliatePayoutState {
  method: AffiliatePayoutMethod | null;
  currency: string | null;
  /** A change whose emailed link is still open. */
  pending: boolean;
}

/** `GET /api/affiliate/me`, in every state it can answer. */
export interface AffiliateMeResponse {
  status: "none" | "pending" | "approved" | "rejected" | "suspended" | "banned";
  programOpen: boolean;
  requireTaxInfo?: boolean;
  storeCurrency?: string;
  settings: AffiliateProgramSettings;
  affiliate?: {
    review?: { note?: string; retryAt?: string | null };
    application?: AffiliateApplicationSummary;
    payout?: { method: string | null; currency: string | null; pending?: boolean };
    tax?: AffiliateTaxState;
  };
  mainCode?: { id: string; code: string; status: string; shareLink: string } | null;
  campaignCodes?: AffiliateCampaignCode[];
  maxCampaignCodes?: number;
  coupon?: { code: string; percent: number; status: "active" | "disabled" } | null;
  affiliateCoupon?: { enabled: boolean; percent: number };
}

/** What the approved page works from, with every optional answer settled. */
export interface AffiliateWorkspaceData {
  settings: AffiliateProgramSettings;
  requireTaxInfo: boolean;
  storeCurrency: string;
  payout: AffiliatePayoutState;
  tax: AffiliateTaxState;
  mainCode: { id: string; code: string; status: string; shareLink: string } | null;
  campaignCodes: AffiliateCampaignCode[];
  maxCampaignCodes: number;
  coupon: { code: string; percent: number; status: "active" | "disabled" } | null;
  affiliateCoupon: { enabled: boolean; percent: number };
}

/** The tabs of the approved page, and the `?tab=` value each one answers to. */
export const AFFILIATE_TABS = ["overview", "links", "payouts"] as const;
export type AffiliateTab = (typeof AFFILIATE_TABS)[number];

export function parseAffiliateTab(value: string | null | undefined): AffiliateTab {
  return AFFILIATE_TABS.find((tab) => tab === value) ?? "overview";
}
