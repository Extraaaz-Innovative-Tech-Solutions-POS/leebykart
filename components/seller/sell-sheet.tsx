"use client";

import { useCallback, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, CheckCircle2, ChevronDown, PauseCircle, Sparkles, Truck } from "lucide-react";
import { AnimatedNumber } from "@/components/kart/animated-number";
import { BottomSheet } from "@/components/kart/bottom-sheet";
import { rupees } from "@/components/kart/format";
import { PrimaryButton } from "@/components/kart/primitives";
import { ProductCard } from "@/components/kart/product-card";
import { ProfitSlider } from "@/components/kart/profit-slider";
import { ShareActions } from "@/components/kart/share-sheet";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast-notification";
import { profitAt } from "@/lib/extraaaz/ai-rules";
import { productShareUrl, useSellerActions, type CatalogueItem } from "@/components/seller/seller-data";
import { cn } from "@/lib/utils";

type Stage = { step: "price" } | { step: "done"; pricePaise: number; slug: string | null };

/** Open the sell sheet for any catalogue product; render `sheet` once anywhere on the screen. */
export function useSellFlow(onSaved: () => void) {
  const [state, setState] = useState<{ item: CatalogueItem; open: boolean; key: number } | null>(null);
  const sell = useCallback((item: CatalogueItem) => setState((s) => ({ item, open: true, key: (s?.key ?? 0) + 1 })), []);
  const sheet = state ? (
    <SellSheet
      key={state.key}
      item={state.item}
      open={state.open}
      onOpenChange={(open) => setState((s) => (s ? { ...s, open } : s))}
      onSaved={onSaved}
    />
  ) : null;
  return { sell, sheet };
}

/** A catalogue row as a product card: the seller's own price once listed, the suggested one before. */
export function CatalogueCard({ item, onSell, className }: { item: CatalogueItem; onSell: (item: CatalogueItem) => void; className?: string }) {
  const listed = item.listing;
  return (
    <ProductCard
      name={item.name}
      image={item.image}
      pricePaise={listed?.pricePaise ?? item.seller?.suggestedPricePaise ?? item.floorPaise}
      earnPaise={listed ? (item.seller?.earnAtListingPaise ?? null) : (item.seller?.earnAtSuggestedPaise ?? null)}
      stock={item.stock}
      status={listed?.status ?? null}
      onSelect={() => onSell(item)}
      className={className}
    />
  );
}

/**
 * Pick a price, see the profit move with it, publish in one tap, then share.
 * The numbers come from the same waterfall the ledger posts with, run here
 * on the seller's own rates; the server re-checks the floor on publish.
 */
export function SellSheet({
  item,
  open,
  onOpenChange,
  onSaved,
}: {
  item: CatalogueItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const { saveListing, explainPrice } = useSellerActions();
  const terms = item.seller;
  const listing = item.listing;
  const live = listing?.status === "published";
  const [pricePaise, setPricePaise] = useState(listing?.pricePaise ?? terms?.suggestedPricePaise ?? item.floorPaise);
  const [storefront, setStorefront] = useState(listing?.storefront ?? true);
  const [busy, setBusy] = useState<"publish" | "pause" | null>(null);
  const [stage, setStage] = useState<Stage>({ step: "price" });
  const [why, setWhy] = useState<{ loading: boolean; text: string | null }>({ loading: false, text: null });

  const profit = useMemo(
    () =>
      terms
        ? profitAt({
            pricePaise,
            basePricePaise: item.basePricePaise,
            gstRateBp: item.gstRateBp,
            rates: terms.rates,
            hasFranchise: true,
            hasDistributor: true,
          })
        : null,
    [pricePaise, item.basePricePaise, item.gstRateBp, terms],
  );
  const floor = terms?.floorPaise ?? item.floorPaise;
  const belowFloor = pricePaise < floor;
  const soldOut = item.stock <= 0;

  const publish = async () => {
    setBusy("publish");
    const saved = await saveListing({ catalogueItemId: item._id, pricePaise, publish: true, storefront });
    setBusy(null);
    if (!saved) return;
    onSaved();
    if (live) {
      toast.success(`Price updated to ${rupees(pricePaise)}`);
      onOpenChange(false);
    } else {
      setStage({ step: "done", pricePaise, slug: saved.storefrontSlug ?? listing?.storefrontSlug ?? null });
    }
  };

  const pause = async () => {
    if (!listing) return;
    setBusy("pause");
    const saved = await saveListing({ catalogueItemId: item._id, pricePaise: listing.pricePaise, publish: false, storefront });
    setBusy(null);
    if (!saved) return;
    toast.success("Paused. Customers can't order it until you resume.");
    onSaved();
    onOpenChange(false);
  };

  const explain = async () => {
    setWhy({ loading: true, text: null });
    setWhy({ loading: false, text: await explainPrice(item._id, pricePaise) });
  };

  if (stage.step === "done") {
    return (
      <BottomSheet open={open} onOpenChange={onOpenChange} title="You're selling it">
        <Celebration item={item} pricePaise={stage.pricePaise} earnPaise={profit?.ok ? profit.sellerPaise : null} />
        <div className="mt-5">
          <ShareActions name={item.name} image={item.image} pricePaise={stage.pricePaise} url={productShareUrl(stage.slug)} preview={false} />
        </div>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={live ? "Change your price" : "Set your price"}
      footer={
        <div className="grid gap-2">
          <PrimaryButton onClick={publish} loading={busy === "publish"} disabled={!terms || belowFloor || soldOut || busy !== null}>
            {soldOut ? "Out of stock" : live ? `Update price to ${rupees(pricePaise)}` : `Start selling at ${rupees(pricePaise)}`}
          </PrimaryButton>
          {live ? (
            <button
              type="button"
              onClick={pause}
              disabled={busy !== null}
              className="flex h-10 items-center justify-center gap-1.5 text-sm font-medium text-kart-ink-soft hover:text-kart-ink"
            >
              <PauseCircle className="size-4" aria-hidden /> Pause selling
            </button>
          ) : null}
        </div>
      }
    >
      <div className="grid gap-5">
        <div className="flex gap-3">
          {item.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.image} alt="" className="size-20 shrink-0 rounded-2xl object-cover shadow-kart" />
          ) : null}
          <div className="min-w-0">
            <p className="line-clamp-2 font-semibold leading-snug">{item.name}</p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-kart-ink-soft">
              <Truck className="size-3.5" aria-hidden /> Packed and shipped by {item.supplierName || "Lee by Kart"}
            </p>
            <p className={cn("mt-0.5 text-xs", soldOut ? "text-kart-danger" : "text-kart-ink-soft")}>
              {soldOut ? "Out of stock right now" : `${item.stock} in stock`}
            </p>
          </div>
        </div>

        <EarnPanel profit={profit} />

        {terms ? (
          <ProfitSlider
            floorPaise={floor}
            ceilingPaise={item.ceilingPaise}
            valuePaise={pricePaise}
            onChange={setPricePaise}
            marks={[
              { label: "Suggested", pricePaise: terms.suggestedPricePaise },
              ...(item.ceilingPaise ? [{ label: "MRP", pricePaise: item.ceilingPaise }] : []),
            ]}
          />
        ) : null}

        <Breakdown pricePaise={pricePaise} profit={profit} />

        <div className="grid gap-2">
          <button
            type="button"
            onClick={explain}
            disabled={why.loading}
            className="inline-flex items-center gap-1.5 justify-self-start text-sm font-semibold text-kart-accent disabled:opacity-60"
          >
            <Sparkles className={cn("size-4", why.loading && "animate-pulse")} aria-hidden />
            {why.loading ? "Thinking…" : terms ? `Why ${rupees(terms.suggestedPricePaise)} is suggested` : "Why this price?"}
          </button>
          <AnimatePresence>
            {why.text ? (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="whitespace-pre-wrap rounded-2xl bg-kart-accent-soft p-4 text-sm leading-relaxed text-kart-ink"
              >
                {why.text}
              </motion.p>
            ) : null}
          </AnimatePresence>
        </div>

        <label className="flex items-center justify-between gap-3 rounded-2xl bg-kart-surface p-4 shadow-kart">
          <span>
            <span className="block text-sm font-semibold">Show in my online store</span>
            <span className="block text-xs text-kart-ink-soft">Connected Shopify and WooCommerce stores update too.</span>
          </span>
          <Switch checked={storefront} onCheckedChange={setStorefront} />
        </label>
      </div>
    </BottomSheet>
  );
}

function EarnPanel({ profit }: { profit: ReturnType<typeof profitAt> | null }) {
  if (!profit) return null;
  if (!profit.ok) {
    return (
      <div className="flex items-start gap-3 rounded-[20px] bg-kart-danger-soft p-4 text-kart-danger">
        <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
        <p className="text-sm font-medium">This price doesn&apos;t cover the product cost and fees. Slide it up.</p>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between rounded-[20px] bg-kart-money-soft px-5 py-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-kart-money">You earn per order</p>
        <AnimatedNumber value={profit.sellerPaise} className="text-3xl font-semibold tracking-tight text-kart-money" />
      </div>
      <span className="rounded-full bg-kart-surface px-3 py-1 text-sm font-semibold tabular-nums text-kart-money shadow-sm">
        {(profit.marginBp / 100).toFixed(0)}% margin
      </span>
    </div>
  );
}

function Breakdown({ pricePaise, profit }: { pricePaise: number; profit: ReturnType<typeof profitAt> | null }) {
  const [open, setOpen] = useState(false);
  if (!profit?.ok) return null;
  const rows = [
    { label: "Customer pays", value: pricePaise, strong: true },
    { label: "GST (goes to the government)", value: -profit.taxPaise },
    { label: "Product cost", value: -profit.supplierPaise },
    { label: "Platform and partner fees", value: -profit.commissionPaise },
  ];
  return (
    <div className="rounded-[20px] bg-kart-surface shadow-kart">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold"
      >
        Where the money goes
        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.dl
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden px-4"
          >
            {rows.map((row) => (
              <div key={row.label} className="flex justify-between border-t border-kart-line py-2.5 text-sm">
                <dt className={row.strong ? "font-medium" : "text-kart-ink-soft"}>{row.label}</dt>
                <dd className="tabular-nums">{row.value < 0 ? `− ${rupees(-row.value)}` : rupees(row.value)}</dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-kart-line py-3 text-sm font-semibold text-kart-money">
              <dt>You earn</dt>
              <dd className="tabular-nums">{rupees(profit.sellerPaise)}</dd>
            </div>
          </motion.dl>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function Celebration({ item, pricePaise, earnPaise }: { item: CatalogueItem; pricePaise: number; earnPaise: number | null }) {
  return (
    <div className="relative overflow-hidden rounded-[28px] bg-kart-surface p-6 text-center shadow-kart">
      {Array.from({ length: 14 }, (_, i) => (
        <motion.span
          key={i}
          aria-hidden
          className={cn("absolute top-1/2 left-1/2 size-2 rounded-full", i % 3 === 0 ? "bg-kart-money" : i % 3 === 1 ? "bg-kart-accent" : "bg-kart-warn")}
          initial={{ x: 0, y: 0, opacity: 1, scale: 0.6 }}
          animate={{
            x: Math.cos((i / 14) * Math.PI * 2) * (90 + (i % 4) * 18),
            y: Math.sin((i / 14) * Math.PI * 2) * (70 + (i % 3) * 16),
            opacity: 0,
            scale: 1.2,
          }}
          transition={{ duration: 1.1, ease: "easeOut", delay: 0.15 }}
        />
      ))}
      <motion.div
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 260, damping: 16 }}
        className="mx-auto flex size-16 items-center justify-center rounded-full bg-kart-money text-white"
      >
        <CheckCircle2 className="size-9" aria-hidden />
      </motion.div>
      <p className="mt-4 text-lg font-semibold tracking-tight">{item.name}</p>
      <p className="mt-1 text-sm text-kart-ink-soft">
        is live at <span className="font-semibold text-kart-ink">{rupees(pricePaise)}</span>
      </p>
      {earnPaise ? (
        <p className="mt-3 inline-flex rounded-full bg-kart-money-soft px-4 py-1.5 text-sm font-semibold text-kart-money">
          You earn {rupees(earnPaise)} on every order
        </p>
      ) : null}
      <p className="mt-4 text-sm text-kart-ink-soft">Share it now. Most first orders come from WhatsApp.</p>
    </div>
  );
}
