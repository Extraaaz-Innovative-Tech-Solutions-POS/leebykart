"use client";

import type { NetworkTab, ViewerInfo } from "@/components/extraaaz/network-console";
import { OrganisationsPanel } from "@/components/extraaaz/organisations-panel";
import { VendorsPanel } from "@/components/extraaaz/vendors-panel";
import { KycPanel } from "@/components/extraaaz/kyc-panel";
import { CommissionPlansPanel, WalletsPanel, WithdrawalsPanel } from "@/components/extraaaz/money-panels";
import { VendorKycPanel } from "@/components/extraaaz/vendor-kyc-panel";
import { CataloguePanel, UnlistedPanel } from "@/components/extraaaz/catalogue-panels";
import { StoresPanel } from "@/components/extraaaz/stores-panel";
import { RfqPanel } from "@/components/extraaaz/rfq-panel";
import { DisputesPanel, NdrPanel, OrdersPanel, RemittancePanel } from "@/components/extraaaz/logistics-panels";
import { BrandPanel } from "@/components/extraaaz/brand-panel";
import { AssistantPanel, BrandBuilderPanel, TicketsPanel } from "@/components/extraaaz/support-panels";
import { ReportsPanel } from "@/components/extraaaz/reports-panel";

const platform = (v: ViewerInfo) => v.scope.level === "platform";
const organisation = (v: ViewerInfo) => v.scope.level === "organisation";
const manager = (v: ViewerInfo) => platform(v) || organisation(v);
const seller = (v: ViewerInfo) => v.scope.level === "vendor" && v.scope.vendorKind === "seller";

export const NETWORK_TABS: NetworkTab[] = [
  {
    key: "kyc",
    label: "KYC",
    for: (v) => organisation(v) && v.organisation?.kycDecision !== "approved",
    Panel: ({ viewer, reloadViewer }) => <KycPanel viewer={viewer} onSubmitted={reloadViewer} />,
  },
  { key: "vendor-kyc", label: "KYC", for: (v) => v.scope.level === "vendor", Panel: () => <VendorKycPanel /> },
  {
    key: "organisations",
    label: "Organisations",
    for: (v) => platform(v) || (organisation(v) && v.scope.level === "organisation" && v.scope.kind === "franchise"),
    Panel: ({ viewer }) => <OrganisationsPanel viewer={viewer} />,
  },
  { key: "vendors", label: "Sellers & suppliers", for: manager, Panel: ({ viewer }) => <VendorsPanel viewer={viewer} /> },
  {
    key: "commission",
    label: "Commission",
    for: (v) => platform(v) || (organisation(v) && v.scope.level === "organisation" && v.scope.kind === "franchise"),
    Panel: ({ viewer }) => <CommissionPlansPanel viewer={viewer} />,
  },
  { key: "brand-builder", label: "Brand Builder", for: seller, Panel: () => <BrandBuilderPanel /> },
  { key: "catalogue", label: "Catalogue", for: () => true, Panel: ({ viewer }) => <CataloguePanel viewer={viewer} /> },
  { key: "unlisted", label: "Sourcing requests", for: () => true, Panel: ({ viewer }) => <UnlistedPanel viewer={viewer} /> },
  {
    key: "stores",
    label: "Store connections",
    for: (v) => v.scope.level !== "vendor" || v.scope.vendorKind === "seller",
    Panel: ({ viewer }) => <StoresPanel viewer={viewer} />,
  },
  { key: "brand", label: "Brand", for: manager, Panel: ({ viewer }) => <BrandPanel viewer={viewer} /> },
  { key: "orders", label: "Orders", for: () => true, Panel: ({ viewer }) => <OrdersPanel viewer={viewer} /> },
  {
    key: "ndr",
    label: "NDR & RTO",
    for: (v) => v.scope.level !== "vendor" || v.scope.vendorKind === "seller",
    Panel: ({ viewer }) => <NdrPanel viewer={viewer} />,
  },
  { key: "remittance", label: "COD remittance", for: manager, Panel: ({ viewer }) => <RemittancePanel viewer={viewer} /> },
  { key: "disputes", label: "Disputes", for: () => true, Panel: ({ viewer }) => <DisputesPanel viewer={viewer} /> },
  { key: "wallets", label: "Wallets", for: () => true, Panel: ({ viewer }) => <WalletsPanel viewer={viewer} /> },
  { key: "withdrawals", label: "Withdrawals", for: () => true, Panel: ({ viewer }) => <WithdrawalsPanel viewer={viewer} /> },
  { key: "manufacturing", label: "Manufacturing", for: () => true, Panel: ({ viewer }) => <RfqPanel viewer={viewer} /> },
  { key: "reports", label: "Reports", for: () => true, Panel: ({ viewer }) => <ReportsPanel viewer={viewer} /> },
  { key: "tickets", label: "Tickets", for: () => true, Panel: ({ viewer }) => <TicketsPanel viewer={viewer} /> },
  { key: "assistant", label: "Assistant", for: () => true, Panel: ({ viewer }) => <AssistantPanel viewer={viewer} /> },
];
