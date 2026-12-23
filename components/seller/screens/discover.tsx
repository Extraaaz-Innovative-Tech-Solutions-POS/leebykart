"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { motion } from "motion/react";
import { ArrowDownUp, Compass, Search, X } from "lucide-react";
import { Chip, EmptyState, ProductGridSkeleton, ScreenHeader } from "@/components/kart/primitives";
import { CatalogueCard, useSellFlow } from "@/components/seller/sell-sheet";
import { useCatalogue, type CatalogueItem } from "@/components/seller/seller-data";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "new", label: "Not selling yet" },
  { id: "selling", label: "Selling" },
  { id: "ready", label: "In stock" },
] as const;
type FilterId = (typeof FILTERS)[number]["id"];

const SORTS = [
  { id: "earn", label: "Highest earnings" },
  { id: "newest", label: "Newest" },
  { id: "price", label: "Lowest price" },
] as const;
type SortId = (typeof SORTS)[number]["id"];

const earnOf = (i: CatalogueItem) => (i.listing ? i.seller?.earnAtListingPaise : i.seller?.earnAtSuggestedPaise) ?? 0;
const priceOf = (i: CatalogueItem) => i.listing?.pricePaise ?? i.seller?.suggestedPricePaise ?? i.floorPaise;

function matches(item: CatalogueItem, filter: FilterId) {
  if (filter === "new") return !item.listing;
  if (filter === "selling") return item.listing?.status === "published";
  if (filter === "ready") return item.stock > 0;
  return true;
}

export function DiscoverScreen() {
  const catalogue = useCatalogue();
  const { sell, sheet } = useSellFlow(() => void catalogue.reload());
  return (
    <>
      <DiscoverView items={catalogue.data?.items ?? null} error={catalogue.error} onSell={sell} />
      {sheet}
    </>
  );
}

export function DiscoverView({
  items,
  error,
  onSell,
}: {
  items: CatalogueItem[] | null;
  error?: string | null;
  onSell: (item: CatalogueItem) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterId>("all");
  const [sort, setSort] = useState<SortId>("earn");
  const search = useDeferredValue(query.trim().toLowerCase());

  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((f) => [f.id, (items ?? []).filter((i) => matches(i, f.id)).length])) as Record<FilterId, number>,
    [items],
  );
  const shown = useMemo(() => {
    const list = (items ?? []).filter(
      (i) => matches(i, filter) && (!search || i.name.toLowerCase().includes(search) || i.sku?.toLowerCase().includes(search)),
    );
    return list.sort((a, b) =>
      sort === "earn"
        ? earnOf(b) - earnOf(a)
        : sort === "price"
          ? priceOf(a) - priceOf(b)
          : new Date(b.addedAt ?? 0).getTime() - new Date(a.addedAt ?? 0).getTime(),
    );
  }, [items, filter, search, sort]);

  return (
    <div className="grid gap-5">
      <ScreenHeader title="Discover" subtitle="Products we stock and ship for you. Pick one, set your price, start earning." />

      <div className="sticky top-14 z-20 -mx-4 grid gap-3 bg-kart-paper/90 px-4 py-2 backdrop-blur-xl sm:-mx-6 sm:px-6 md:top-0 md:mx-0 md:px-0">
        <label className="flex h-12 items-center gap-2 rounded-2xl bg-kart-surface px-4 shadow-kart focus-within:ring-2 focus-within:ring-kart-accent">
          <Search className="size-5 text-kart-ink-soft" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search products"
            aria-label="Search products"
            className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-kart-ink-soft"
          />
          {query ? (
            <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="rounded-full p-1 text-kart-ink-soft hover:bg-kart-paper">
              <X className="size-4" />
            </button>
          ) : null}
        </label>
        <div className="flex items-center gap-2">
          <div className="-mr-4 flex flex-1 gap-2 overflow-x-auto pr-4 [scrollbar-width:none] md:mr-0 md:pr-0">
            {FILTERS.map((f) => (
              <Chip key={f.id} selected={filter === f.id} count={items ? counts[f.id] : undefined} onClick={() => setFilter(f.id)}>
                {f.label}
              </Chip>
            ))}
          </div>
          <label className="relative hidden shrink-0 items-center sm:flex">
            <ArrowDownUp className="pointer-events-none absolute left-3 size-4 text-kart-ink-soft" aria-hidden />
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortId)}
              aria-label="Sort"
              className="h-9 appearance-none rounded-full border border-kart-line bg-kart-surface pl-9 pr-4 text-sm font-medium outline-none focus:ring-2 focus:ring-kart-accent"
            >
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {error ? (
        <EmptyState icon={Compass} title="Couldn't load the catalogue" description={error} />
      ) : !items ? (
        <ProductGridSkeleton />
      ) : !shown.length ? (
        <EmptyState
          icon={Compass}
          title={search ? `Nothing matches "${query}"` : items.length ? "Nothing here yet" : "The catalogue is being stocked"}
          description={
            search ? "Try a shorter word, or clear the filters." : items.length ? "Try another filter." : "New products land here as soon as we stock them."
          }
        />
      ) : (
        <motion.div layout className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
          {shown.map((item, i) => (
            <motion.div
              key={item._id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i, 12) * 0.03 }}
            >
              <CatalogueCard item={item} onSell={onSell} className="h-full" />
            </motion.div>
          ))}
        </motion.div>
      )}
    </div>
  );
}
