"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Eye } from "lucide-react";
import { KartRoot } from "@/components/kart/kart-root";
import { profitAt } from "@/lib/extraaaz/ai-rules";
import { useSellFlow } from "@/components/seller/sell-sheet";
import { SELLER_SCREENS, SellerFrame, ThemePicker, type SellerScreenId } from "@/components/seller/seller-shell";
import { SellerActionsContext, type CatalogueItem, type SellerActions, type Withdrawal } from "@/components/seller/seller-data";
import {
  DEMO_EXPLANATION,
  DEMO_ITEMS,
  DEMO_ORDERS,
  DEMO_STATEMENT,
  DEMO_VIEWER,
  DEMO_WALLET,
  DEMO_WITHDRAWALS,
} from "@/components/seller/demo-data";
import { TodayView } from "@/components/seller/screens/today";
import { DiscoverView } from "@/components/seller/screens/discover";
import { ProductsView } from "@/components/seller/screens/products";
import { OrdersView } from "@/components/seller/screens/orders";
import { WalletView } from "@/components/seller/screens/wallet";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every seller screen on sample data, fully interactive, writing nothing anywhere. */
export function KartGallery() {
  const param = useSearchParams().get("screen");
  const screen: SellerScreenId = SELLER_SCREENS.includes(param as SellerScreenId) ? (param as SellerScreenId) : "today";
  const [items, setItems] = useState<CatalogueItem[]>(DEMO_ITEMS);
  const [wallet, setWallet] = useState(DEMO_WALLET);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>(DEMO_WITHDRAWALS);

  const actions = useMemo<SellerActions>(
    () => ({
      saveListing: async ({ catalogueItemId, pricePaise, publish, storefront = true }) => {
        await wait(500);
        setItems((all) =>
          all.map((i) => {
            if (i._id !== catalogueItemId) return i;
            const p = i.seller
              ? profitAt({ pricePaise, basePricePaise: i.basePricePaise, gstRateBp: i.gstRateBp, rates: i.seller.rates, hasFranchise: true, hasDistributor: true })
              : null;
            return {
              ...i,
              listing: { _id: `listing-${i._id}`, pricePaise, status: publish ? "published" : "paused", storefront, storefrontSlug: i._id },
              seller: i.seller ? { ...i.seller, earnAtListingPaise: p?.ok ? p.sellerPaise : null } : null,
            };
          }),
        );
        return { listing: { _id: `listing-${catalogueItemId}`, pricePaise, status: publish ? "published" : "paused" }, storefrontSlug: catalogueItemId };
      },
      explainPrice: async () => {
        await wait(900);
        return DEMO_EXPLANATION;
      },
      withdraw: async (amountPaise) => {
        await wait(600);
        setWallet((w) => ({ ...w, availablePaise: w.availablePaise - amountPaise, pendingWithdrawalPaise: w.pendingWithdrawalPaise + amountPaise }));
        setWithdrawals((list) => [{ _id: `w${Date.now()}`, amountPaise, status: "requested", createdAt: new Date().toISOString() }, ...list]);
        return true;
      },
    }),
    [],
  );

  return (
    <KartRoot>
      <SellerActionsContext.Provider value={actions}>
        <SellerFrame viewer={DEMO_VIEWER} nav={{ active: screen, hrefFor: (id) => `/kart-design?screen=${id}` }}>
          <div className="mb-5 flex items-center justify-between gap-3 rounded-full border border-dashed border-kart-line bg-kart-surface/70 py-1.5 pl-4 pr-1.5 text-xs text-kart-ink-soft">
            <span className="inline-flex items-center gap-1.5">
              <Eye className="size-3.5" aria-hidden /> Design preview with sample data
            </span>
            <span className="md:hidden">
              <ThemePicker />
            </span>
          </div>
          <Screen screen={screen} items={items} wallet={wallet} withdrawals={withdrawals} />
        </SellerFrame>
      </SellerActionsContext.Provider>
    </KartRoot>
  );
}

function Screen({
  screen,
  items,
  wallet,
  withdrawals,
}: {
  screen: SellerScreenId;
  items: CatalogueItem[];
  wallet: typeof DEMO_WALLET;
  withdrawals: Withdrawal[];
}) {
  const { sell, sheet } = useSellFlow(() => {});
  const view =
    screen === "catalogue" ? (
      <DiscoverView items={items} onSell={sell} />
    ) : screen === "products" ? (
      <ProductsView items={items} onEdit={sell} onChanged={() => {}} />
    ) : screen === "orders" ? (
      <OrdersView orders={DEMO_ORDERS} />
    ) : screen === "wallet" ? (
      <WalletView summary={wallet} rows={DEMO_STATEMENT} withdrawals={withdrawals} onWithdrawn={() => {}} />
    ) : (
      <TodayView viewer={DEMO_VIEWER} items={items} orders={DEMO_ORDERS} wallet={wallet} onSell={sell} />
    );
  return (
    <>
      {view}
      {sheet}
    </>
  );
}
