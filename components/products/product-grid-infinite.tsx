"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type Locale } from "@/config/i18n.config";
import {
  ModernProductCard,
  ModernProductCardSkeleton,
  type ModernProduct,
} from "./modern-product-card";
import { useListingViewChoice } from "./listing-view";
import {
  CARD_GRID_GAP,
} from "@/components/store/product-grid-columns";
import {
  DEFAULT_LISTING_VIEW,
  listingBatchSize,
  listingColumns,
  readListingScreen,
  type ListingFixedDesktop,
} from "@/lib/storefront/listing-view";

/** Cards on the first grid row are above the fold and eager-load their shot. */
const FIRST_ROW_CARDS = 4;

type ProductsApiResponse = {
  data?: {
    data?: ModernProduct[];
    pagination?: { page?: number; hasNext?: boolean; total?: number };
  };
};

interface ProductGridInfiniteProps {
  locale: Locale;
  /** The server-rendered page, already on screen. Never re-fetched. */
  initialProducts: ModernProduct[];
  initialHasNext: boolean;
  /** Products the current filters match, for the "Showing x of y" line. */
  total: number;
  /**
   * Query string for `/api/products`, without `limit` or `offset` (the press
   * adds both). Also this component's identity: the caller keys on it, so a
   * filter change remounts against the new server page instead of appending to
   * results from the old filters.
   */
  query: string;
  /**
   * Real href of the next page, filters intact.
   *
   * The control is a link first and a loader second: to a crawler, and to a
   * browser whose JavaScript has not arrived or has failed, it is a working
   * route deeper into the catalogue. The click handler only takes over once
   * this page can actually append.
   */
  nextHref: string;
  /** Extra grid classes — a listing's column count, say. */
  className?: string;
  /**
   * For a grid with no view toggle: its fixed desktop columns and batch. Left
   * out, a desktop takes its batch from the shopper's picked view.
   */
  fixedDesktop?: ListingFixedDesktop;
}

/**
 * The products grid, continued by a "Show more" button.
 *
 * The first batch is server-rendered and shipped as HTML, so the grid stays
 * indexable and its LCP image is in the initial response. Each press appends
 * the next batch from `/api/products` under the products already on screen:
 * nothing reloads, nothing is replaced, the URL stays put.
 *
 * A batch is whole rows of whatever the screen draws (see `listingBatchSize`),
 * and is asked for by offset, not by page: the shopper can switch from four to
 * six per row between two presses, and "the next 30 after the 32 I have" is
 * right where "page 2 of 30" would skip products 33 to 60.
 */
export function ProductGridInfinite({
  locale,
  initialProducts,
  initialHasNext,
  total,
  query,
  nextHref,
  className,
  fixedDesktop,
}: ProductGridInfiniteProps) {
  const t = useTranslations();
  const view = useListingViewChoice() ?? DEFAULT_LISTING_VIEW;

  const [products, setProducts] = useState(initialProducts);
  const [hasNext, setHasNext] = useState(initialHasNext);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(0);

  // One request in flight at a time, cancelled on unmount. Guarded through a
  // ref rather than the `loading` state so a double click cannot fire a second
  // fetch in the frame before that state has re-rendered.
  const requestRef = useRef<AbortController | null>(null);
  const loadingRef = useRef(false);

  useEffect(() => () => requestRef.current?.abort(), []);

  // The server fetched enough for any screen, because it cannot see one. On a
  // phone that is more than its first batch: trim to the screen's own, before
  // the first paint, and let the next press fetch from there. What was cut is
  // not lost, `hasNext` is simply true again.
  useLayoutEffect(() => {
    const want = listingBatchSize(view, readListingScreen(), fixedDesktop);
    let organic = 0;
    for (let index = 0; index < initialProducts.length; index += 1) {
      if (initialProducts[index].sponsoredInjected) continue;
      if (organic === want) {
        // The screen is only readable in the browser, so this cannot be a
        // value computed during render without a hydration mismatch; a layout
        // effect lands before the first paint instead.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setProducts(initialProducts.slice(0, index));
        setHasNext(true);
        return;
      }
      organic += 1;
    }
    // Mount only: the first batch is the server's, and a later view change
    // leaves what is on screen alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Injected ads are extra cards, not results. Counting them made the grid
  // claim more matches than the filters found ("showing 5 of 5" beside a
  // sidebar reading "3 results"). It is also the offset: ads do not take a
  // place in the catalogue's order.
  const loaded = products.filter((product) => !product.sponsoredInjected).length;
  // The server's total can trail a fast-moving catalogue; trust what is on
  // screen over a stale count rather than printing "showing 24 of 20".
  const knownTotal = Math.max(total, loaded);

  const loadMore = useCallback(async () => {
    if (loadingRef.current || !hasNext) return;

    loadingRef.current = true;
    setLoading(true);
    setFailed(false);

    // Read at the press, not at render: the batch is whatever the screen and
    // the picked view ask for now.
    const screen = readListingScreen();
    const batch = listingBatchSize(view, screen, fixedDesktop);
    const columns = listingColumns(view, screen, fixedDesktop);
    setPending(Math.max(0, Math.min(columns === 1 ? 2 : columns, knownTotal - loaded)));

    const controller = new AbortController();
    requestRef.current = controller;

    try {
      const response = await fetch(
        `/api/products?${query}&limit=${batch}&offset=${loaded}`,
        { signal: controller.signal },
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const payload = (await response.json()) as ProductsApiResponse;
      const incoming = payload?.data?.data ?? [];
      const pagination = payload?.data?.pagination;

      setProducts((current) => {
        // A product added or re-sorted between requests can land in two
        // batches; React would then render duplicate keys and the shopper
        // would see the same card twice.
        const seen = new Set(current.map((product) => product._id));
        const arrivedOrganically = new Set(
          incoming
            .filter((product) => seen.has(product._id))
            .map((product) => product._id),
        );
        return [
          // An injected ad whose product now shows up as a genuine organic
          // result stops being an extra card. Clear the flag so it counts
          // toward the result total — otherwise it is excluded from the
          // count as an ad AND dropped from the incoming batch as a
          // duplicate, so the grid under-reports it forever.
          ...current.map((product) =>
            product.sponsoredInjected && arrivedOrganically.has(product._id)
              ? { ...product, sponsoredInjected: false }
              : product,
          ),
          ...incoming.filter((product) => !seen.has(product._id)),
        ];
      });
      setHasNext(Boolean(pagination?.hasNext));
    } catch (error) {
      // An abort is this component unmounting, not a failure to report.
      if ((error as Error)?.name === "AbortError") return;
      setFailed(true);
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      loadingRef.current = false;
      setLoading(false);
      setPending(0);
    }
  }, [fixedDesktop, hasNext, knownTotal, loaded, query, view]);

  const showingCount = t("productsPage.showingCount", {
    shown: loaded,
    total: knownTotal,
  });

  return (
    <>
      <div
        className={cn(
          "grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4",
          CARD_GRID_GAP,
          className,
        )}
      >
        {products.map((product, index) => (
          <ModernProductCard
            key={product._id}
            product={product}
            locale={locale}
            imagePriority={index < FIRST_ROW_CARDS}
            showQuickView
          />
        ))}

        {/* Placeholders sit inside the grid rather than under it, so the page
            grows by the height the arriving cards will occupy and nothing under
            the shopper's cursor jumps when they land. */}
        {loading
          ? Array.from({ length: pending }).map((_, index) => (
              <ModernProductCardSkeleton key={`pending-${index}`} />
            ))
          : null}
      </div>

      <div className="mt-10 flex flex-col items-center gap-3">
        {failed ? (
          <div className="flex flex-col items-center gap-2">
            <p className="text-sm text-muted-foreground">
              {t("productsPage.loadError")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadMore()}
            >
              {t("common.tryAgain")}
            </Button>
          </div>
        ) : hasNext ? (
          <Button asChild variant="outline" size="lg" className="rounded-full px-8">
            <a
              href={nextHref}
              aria-disabled={loading}
              className={cn(loading && "pointer-events-none")}
              onClick={(event) => {
                // Only a plain left click is intercepted — ⌘/ctrl-click and
                // middle-click still open the next page in its own tab, which
                // is most of the reason this stayed an anchor.
                if (
                  event.defaultPrevented ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey ||
                  event.button !== 0
                ) {
                  return;
                }
                event.preventDefault();
                void loadMore();
              }}
            >
              {loading ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  {t("productsPage.loadingMore")}
                </>
              ) : (
                t("productsPage.loadMore")
              )}
            </a>
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("productsPage.endOfResults")}
          </p>
        )}

        <p className="text-xs text-muted-foreground" aria-live="polite">
          {showingCount}
        </p>
      </div>
    </>
  );
}
