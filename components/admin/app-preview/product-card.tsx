import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import type { ProductCard as ProductCardData } from "@/contracts/mobile/shop/v1/catalog";
import { cn } from "@/lib/utils";
import { AppImage } from "./app-image";
import { AppIcon } from "./icon";
import { Price } from "./price";
import { CompactRating } from "./rating";
import { AppText } from "./text";

/**
 * The app's product card (src/features/catalog/product-card.tsx) in the
 * variants Home draws:
 * - `grid`: the white card with the round cart button in a socket at its
 *   picture's corner, and the heart (grids, showcase panels, deals).
 * - `plain`: no card, the picture then name and price (the shelves that scroll).
 */
export type ProductCardVariant = "grid" | "plain";

/** The grid card's picture well: a little taller than wide. */
const WELL_RATIO = 0.94;
/** The picture on a card with no frame. */
const RAIL_RATIO = 0.86;

type CardAction = "add" | "options";

/** Which round button a card offers, from the fields the store sent. */
function cardAction(product: ProductCardData): CardAction | null {
  if (product.availability === "OUT_OF_STOCK") return null;
  if (product.priceOnRequest || !product.purchasableInApp) return null;
  return product.requiresVariantChoice ? "options" : "add";
}

function cardAvailability(product: ProductCardData): "outOfStock" | "preOrder" | null {
  if (product.availability === "OUT_OF_STOCK") return "outOfStock";
  if (product.availability === "PRE_ORDER") return "preOrder";
  return null;
}

interface ProductCardProps {
  product: ProductCardData;
  variant?: ProductCardVariant;
  className?: string;
}

export async function ProductCard({ product, variant = "grid", className }: ProductCardProps) {
  return variant === "grid" ? (
    <GridCard product={product} className={className} />
  ) : (
    <RailCard product={product} className={className} />
  );
}

function PriceOf({ product, size }: { product: ProductCardData; size: "md" | "card" }) {
  return (
    <Price
      price={product.price}
      compareAt={product.compareAtPrice}
      from={product.priceVaries}
      onRequest={product.priceOnRequest}
      size={size}
    />
  );
}

/** The words over a card's picture: the availability at the top, "Sponsored" at the bottom. */
async function PictureLabels({ product }: { product: ProductCardData }) {
  const t = await getTranslations("admin.appPreview.catalog");
  const availability = cardAvailability(product);

  return (
    <>
      {availability ? (
        <div
          className={cn(
            "absolute start-2 top-2 rounded-full px-2 py-0.5",
            availability === "preOrder" ? "bg-(--ap-accent)" : "bg-(--ap-foreground)",
          )}
        >
          <AppText
            variant="badge"
            className={availability === "preOrder" ? "text-(--ap-accent-foreground)" : "text-(--ap-background)"}
          >
            {t(availability)}
          </AppText>
        </div>
      ) : null}
      {product.sponsored ? (
        <div className="absolute start-2 bottom-2 rounded-full bg-(--ap-surface) px-2 py-0.5">
          <AppText variant="badge" className="text-(--ap-muted)">
            {t("sponsored")}
          </AppText>
        </div>
      ) : null}
    </>
  );
}

/** The grey well that holds the picture, with the words over it. */
function Well({
  product,
  ratio,
  className,
  children,
}: {
  product: ProductCardData;
  ratio: number;
  className: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn("relative w-full shrink-0 overflow-hidden bg-(--ap-surface-alt)", className)}
      style={{ aspectRatio: ratio }}
    >
      <AppImage
        image={product.image}
        size="card"
        contentFit="contain"
        className="size-full bg-(--ap-surface-alt) p-[6%]"
      />
      <PictureLabels product={product} />
      {children}
    </div>
  );
}

async function GridCard({ product, className }: { product: ProductCardData; className?: string }) {
  const t = await getTranslations("admin.appPreview.product");
  // Home's screens always give the card its cart button and heart (useCardActions).
  const action = cardAction(product);

  return (
    <div className={cn("relative flex flex-col", className)}>
      <div className="flex grow flex-col rounded-[14px] border border-(--ap-card-rim) bg-(--ap-surface) p-1 pb-3 shadow-(--ap-shadow-card)">
        <Well product={product} ratio={WELL_RATIO} className="rounded-[10px]">
          {action ? <CartSocket /> : null}
        </Well>
        <div className="flex grow flex-col justify-between gap-1 px-1.5 pt-2.5">
          <AppText variant="product" className="text-[15px] leading-[20px]" lines={1}>
            {product.name}
          </AppText>
          <div className="flex flex-row items-center justify-between gap-1">
            <div className="min-w-0 shrink">
              <PriceOf product={product} size="card" />
            </div>
            {product.rating ? <CompactRating rating={product.rating} /> : null}
          </div>
        </div>
      </div>

      {/* The buttons over the picture: inside the card's 1px border and 4px rim. */}
      <div className="pointer-events-none absolute start-[5px] end-[5px] top-[5px]" style={{ aspectRatio: WELL_RATIO }}>
        <div className="absolute end-2 top-2">
          <div
            aria-label={t("addToWishlist")}
            className="flex size-[30px] items-center justify-center rounded-full border border-(--ap-border) bg-(--ap-surface)"
          >
            <AppIcon name="heart" size={16} className="text-(--ap-muted)" />
          </div>
        </div>
        {action ? (
          <div className="absolute end-0 bottom-0">
            <div
              aria-label={action === "options" ? t("chooseOptions") : t("addToCart")}
              className="flex size-[30px] items-center justify-center rounded-full bg-(--ap-scrim)"
            >
              <AppIcon name="cart-plus" size={15} strokeWidth={2.2} className="text-(--ap-on-scrim)" />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function RailCard({ product, className }: { product: ProductCardData; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Well product={product} ratio={RAIL_RATIO} className="rounded-[14px]" />
      <div className="flex flex-col gap-1 px-0.5">
        <AppText variant="product" lines={1}>
          {product.name}
        </AppText>
        <div className="flex flex-row items-center justify-between gap-1">
          <div className="min-w-0 shrink">
            <PriceOf product={product} size="md" />
          </div>
        </div>
      </div>
    </div>
  );
}

const CART_BUTTON = 30;
/** How far the socket's edge stands off the cart button. */
const SOCKET_GAP = 5;
/** The radius of the curves where the socket meets the picture's edges. */
const SOCKET_FILLET = 7;

/** The app's socket outline, drawn for left to right in a square whose bottom-end corner is the picture's. */
function socketPath(): { size: number; path: string } {
  const centre = CART_BUTTON / 2;
  const radius = centre + SOCKET_GAP;
  const fillet = SOCKET_FILLET;
  const along = Math.sqrt((radius + fillet) ** 2 - (centre - fillet) ** 2);
  const size = centre + along;
  const c = size - centre;
  const touch = radius / (radius + fillet);
  const at = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  const bottom = { x: c - along, y: size - fillet };
  const end = { x: size - fillet, y: c - along };

  const path = [
    `M ${at(bottom.x, size)}`,
    `A ${fillet} ${fillet} 0 0 0 ${at(c + (bottom.x - c) * touch, c + (bottom.y - c) * touch)}`,
    `A ${radius} ${radius} 0 0 1 ${at(c + (end.x - c) * touch, c + (end.y - c) * touch)}`,
    `A ${fillet} ${fillet} 0 0 0 ${at(size, end.y)}`,
    `L ${at(size, size)}`,
    "Z",
  ].join(" ");
  return { size, path };
}

const SOCKET = socketPath();

/** The smooth cut-out in the card's colour that the cart button sits in. */
function CartSocket() {
  return (
    <div className="pointer-events-none absolute end-0 bottom-0">
      <svg
        aria-hidden
        width={SOCKET.size}
        height={SOCKET.size}
        viewBox={`0 0 ${SOCKET.size} ${SOCKET.size}`}
        className="block text-(--ap-surface) rtl:-scale-x-100"
      >
        <path d={SOCKET.path} fill="currentColor" />
      </svg>
    </div>
  );
}
