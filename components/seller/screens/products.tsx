"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { ImageOff, Package, Pencil, Share2 } from "lucide-react";
import Link from "@/components/language/link";
import { rupees } from "@/components/kart/format";
import { Chip, EmptyState, primaryButtonClass, ScreenHeader, Shimmer } from "@/components/kart/primitives";
import { ShareSheet } from "@/components/kart/share-sheet";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast-notification";
import { useSellFlow } from "@/components/seller/sell-sheet";
import { productShareUrl, useCatalogue, useSellerActions, type CatalogueItem } from "@/components/seller/seller-data";
import { cn } from "@/lib/utils";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "published", label: "Selling" },
  { id: "paused", label: "Paused" },
] as const;
type FilterId = (typeof FILTERS)[number]["id"];

export function ProductsScreen() {
  const catalogue = useCatalogue();
  const reload = () => void catalogue.reload();
  const { sell, sheet } = useSellFlow(reload);
  const initial = useSearchParams().get("show");
  return (
    <>
      <ProductsView
        items={catalogue.data?.items ?? null}
        initialFilter={initial === "paused" || initial === "published" ? initial : "all"}
        onEdit={sell}
        onChanged={reload}
      />
      {sheet}
    </>
  );
}

export function ProductsView({
  items,
  initialFilter = "all",
  onEdit,
  onChanged,
}: {
  items: CatalogueItem[] | null;
  initialFilter?: FilterId;
  onEdit: (item: CatalogueItem) => void;
  onChanged: () => void;
}) {
  const [filter, setFilter] = useState<FilterId>(initialFilter);
  const [sharing, setSharing] = useState<CatalogueItem | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const mine = useMemo(() => (items ?? []).filter((i) => i.listing), [items]);
  const shown = filter === "all" ? mine : mine.filter((i) => i.listing?.status === filter);
  const count = (id: FilterId) => (id === "all" ? mine.length : mine.filter((i) => i.listing?.status === id).length);

  return (
    <div className="grid gap-5">
      <ScreenHeader title="My products" subtitle="Everything you sell, at your price." />

      {!items ? (
        <div className="grid gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <Shimmer key={i} className="h-24" />
          ))}
        </div>
      ) : !mine.length ? (
        <EmptyState
          icon={Package}
          title="You're not selling anything yet"
          description="Pick a product from Discover, set your price, and it shows up here."
          action={
            <Link href="/seller/catalogue" className={primaryButtonClass()}>
              Find products
            </Link>
          }
        />
      ) : (
        <>
          <div className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
            {FILTERS.map((f) => (
              <Chip key={f.id} selected={filter === f.id} count={count(f.id)} onClick={() => setFilter(f.id)}>
                {f.label}
              </Chip>
            ))}
          </div>
          <ul className="grid gap-3 lg:grid-cols-2">
            <AnimatePresence initial={false}>
              {shown.map((item) => (
                <motion.li key={item._id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                  <ListingRow
                    item={item}
                    onEdit={() => onEdit(item)}
                    onShare={() => {
                      setSharing(item);
                      setShareOpen(true);
                    }}
                    onChanged={onChanged}
                  />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
          {!shown.length ? <p className="py-8 text-center text-sm text-kart-ink-soft">Nothing in this list.</p> : null}
        </>
      )}

      {sharing?.listing ? (
        <ShareSheet
          open={shareOpen}
          onOpenChange={setShareOpen}
          name={sharing.name}
          image={sharing.image}
          pricePaise={sharing.listing.pricePaise}
          url={productShareUrl(sharing.listing.storefrontSlug)}
          title="Share this product"
        />
      ) : null}
    </div>
  );
}

function ListingRow({
  item,
  onEdit,
  onShare,
  onChanged,
}: {
  item: CatalogueItem;
  onEdit: () => void;
  onShare: () => void;
  onChanged: () => void;
}) {
  const { saveListing } = useSellerActions();
  const listing = item.listing!;
  const [live, setLive] = useState(listing.status === "published");
  const [busy, setBusy] = useState(false);
  const underFloor = item.seller ? listing.pricePaise < item.seller.floorPaise : false;

  const toggle = async (next: boolean) => {
    if (next && underFloor) {
      toast.info("The cost went up. Set a new price to start selling again.");
      onEdit();
      return;
    }
    setLive(next);
    setBusy(true);
    const saved = await saveListing({ catalogueItemId: item._id, pricePaise: listing.pricePaise, publish: next, storefront: listing.storefront });
    setBusy(false);
    if (!saved) {
      setLive(!next);
      return;
    }
    toast.success(next ? "Selling again" : "Paused");
    onChanged();
  };

  return (
    <div className="flex gap-3 rounded-[20px] bg-kart-surface p-3 shadow-kart">
      <button type="button" onClick={onEdit} className="shrink-0" aria-label={`Change price of ${item.name}`}>
        {item.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.image} alt="" className={cn("size-20 rounded-2xl object-cover", !live && "opacity-60 grayscale")} />
        ) : (
          <span className="flex size-20 items-center justify-center rounded-2xl bg-kart-line text-kart-ink-soft">
            <ImageOff className="size-6" aria-hidden />
          </span>
        )}
      </button>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-start justify-between gap-2">
          <p className="line-clamp-2 text-sm font-medium leading-snug">{item.name}</p>
          <Switch checked={live} disabled={busy} onCheckedChange={toggle} aria-label={live ? "Pause selling" : "Start selling"} />
        </div>
        <p className="mt-1 text-xs">
          <span className="text-base font-semibold tabular-nums tracking-tight">{rupees(listing.pricePaise)}</span>
          {item.seller?.earnAtListingPaise ? (
            <span className="ml-2 font-semibold text-kart-money">You earn {rupees(item.seller.earnAtListingPaise)}</span>
          ) : null}
        </p>
        {underFloor ? (
          <p className="mt-1 text-xs font-medium text-kart-warn">Cost went up. Lowest price is now {rupees(item.seller!.floorPaise)}.</p>
        ) : item.stock <= 0 ? (
          <p className="mt-1 text-xs font-medium text-kart-danger">Out of stock. Customers can't order it right now.</p>
        ) : null}
        <div className="mt-auto flex gap-2 pt-2">
          <RowAction icon={Pencil} label="Price" onClick={onEdit} />
          <RowAction icon={Share2} label="Share" onClick={onShare} disabled={!live} />
        </div>
      </div>
    </div>
  );
}

function RowAction({ icon: Icon, label, onClick, disabled }: { icon: typeof Pencil; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-kart-paper px-3 text-xs font-semibold text-kart-ink transition-colors hover:bg-kart-line disabled:opacity-40"
    >
      <Icon className="size-3.5" aria-hidden />
      {label}
    </button>
  );
}
