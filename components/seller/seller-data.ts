"use client";

import { createContext, useContext } from "react";
import { apiClient, describeApiError } from "@/lib/api/client";
import { toast } from "@/components/ui/toast-notification";
import { useNetworkData } from "@/components/extraaaz/network-ui";
import type { WaterfallRates } from "@/lib/finance/waterfall";

/** The seller app's view of the `/api/extraaaz/*` routes it uses. */

export interface SellerViewer {
  member: boolean;
  scope?:
    | { level: "platform" }
    | { level: "organisation"; organisationId: string; kind: string }
    | { level: "vendor"; vendorId: string; vendorKind: "seller" | "supplier"; organisationId: string | null };
  vendor?: { storeName: string; logo: string | null } | null;
  userName?: string | null;
  brand: { name: string; logoUrl: string | null; primaryColor: string; poweredByVisible: boolean };
}

export interface CatalogueItem {
  _id: string;
  productId: string;
  name: string;
  image: string | null;
  sku: string | null;
  stock: number;
  supplierName: string;
  basePricePaise: number;
  gstRateBp: number;
  floorPaise: number;
  ceilingPaise: number | null;
  addedAt: string | null;
  listing: {
    _id: string;
    pricePaise: number;
    status: "draft" | "published" | "paused";
    storefront: boolean;
    storefrontSlug: string | null;
  } | null;
  seller: {
    floorPaise: number;
    suggestedPricePaise: number;
    earnAtSuggestedPaise: number | null;
    earnAtListingPaise: number | null;
    rates: WaterfallRates;
  } | null;
}

export interface SellerOrder {
  _id: string;
  number: string;
  source: "storefront" | "woocommerce" | "shopify" | "manual";
  externalNumber?: string;
  status: string;
  payment: "prepaid" | "cod";
  totalPaise: number;
  createdAt: string;
  customer?: { name?: string; address?: { city?: string; state?: string; pincode?: string } };
  lines: { title: string; quantity: number; unitPricePaise: number; sku?: string }[];
  split?: { totals?: { sellerPaise?: number } } | null;
  shipments?: { carrier?: string; awb?: string; trackingUrl?: string; status?: string }[];
  exception?: string | null;
}

export interface WalletSummary {
  balancePaise: number;
  heldPaise: number;
  availablePaise: number;
  pendingWithdrawalPaise: number;
}

export interface StatementRow {
  date: string;
  key: string;
  event: string;
  note: string;
  creditPaise: number;
  debitPaise: number;
  runningPaise: number;
  availableAt: string | null;
  networkOrderId: string | null;
}

export interface Withdrawal {
  _id: string;
  amountPaise: number;
  status: "requested" | "approved" | "paid" | "rejected";
  utr?: string;
  createdAt: string;
}

export const useSellerViewer = () => useNetworkData<SellerViewer>("/me");
export const useCatalogue = () => useNetworkData<{ items: CatalogueItem[] }>("/catalogue");
export const useSellerOrders = () => useNetworkData<{ orders: SellerOrder[] }>("/orders");
export const useWallet = () => useNetworkData<{ summary: WalletSummary | null }>("/wallets");
export const useStatement = () => useNetworkData<{ rows: StatementRow[]; summary: WalletSummary }>("/statements");
export const useWithdrawals = () => useNetworkData<{ withdrawals: Withdrawal[] }>("/withdrawals");

/** POST to a network route; the error is toasted and `null` returned, success is the caller's to announce. */
export async function sellerPost<T>(path: string, body: unknown): Promise<T | null> {
  try {
    return await apiClient.post<T>(`/api/extraaaz${path}`, body);
  } catch (error) {
    toast.error(describeApiError(error, "Something went wrong"));
    return null;
  }
}

export interface ListingSaved {
  listing: { _id: string; pricePaise: number; status: string; storefrontProductId?: string | null };
  storefrontSlug: string | null;
}

export function saveListing(input: { catalogueItemId: string; pricePaise: number; publish: boolean; storefront?: boolean }) {
  return sellerPost<ListingSaved>("/listings", { storefront: true, ...input });
}

async function explainPrice(catalogueItemId: string, pricePaise: number): Promise<string | null> {
  const advice = await sellerPost<{ explanation: string | null; aiMessage: string | null }>("/ai", {
    tool: "price",
    catalogueItemId,
    pricePaise,
    explain: true,
  });
  return advice?.explanation ?? advice?.aiMessage ?? null;
}

async function withdraw(amountPaise: number): Promise<boolean> {
  return (await sellerPost<{ withdrawal: Withdrawal }>("/withdrawals", { amountPaise })) !== null;
}

/** Everything the seller screens change; the design gallery swaps in versions that touch nothing. */
export interface SellerActions {
  saveListing: typeof saveListing;
  explainPrice: typeof explainPrice;
  withdraw: typeof withdraw;
}

export const SellerActionsContext = createContext<SellerActions>({ saveListing, explainPrice, withdraw });
export const useSellerActions = () => useContext(SellerActionsContext);

/** The public storefront address of a seller's product, for sharing. */
export function productShareUrl(slug: string | null | undefined): string | null {
  if (!slug || typeof window === "undefined") return null;
  return `${window.location.origin}/products/${slug}`;
}
