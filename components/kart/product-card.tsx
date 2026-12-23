"use client";

import { motion } from "motion/react";
import { ImageOff } from "lucide-react";
import { rupees } from "@/components/kart/format";
import { cn } from "@/lib/utils";

export type ProductCardStatus = "published" | "paused" | "draft" | null;

const STATUS_LABEL: Record<Exclude<ProductCardStatus, null>, string> = {
  published: "Selling",
  paused: "Paused",
  draft: "Draft",
};

/** A catalogue product the way a shopper app shows it, with what the seller earns up front. */
export function ProductCard({
  name,
  image,
  pricePaise,
  earnPaise,
  costPaise,
  stock,
  status,
  onSelect,
  className,
}: {
  name: string;
  image: string | null;
  pricePaise: number;
  earnPaise: number | null;
  costPaise?: number;
  stock?: number;
  status?: ProductCardStatus;
  onSelect?: () => void;
  className?: string;
}) {
  const soldOut = stock !== undefined && stock <= 0;
  return (
    <motion.button
      type="button"
      onClick={onSelect}
      whileTap={{ scale: 0.97 }}
      transition={{ type: "spring", stiffness: 400, damping: 30 }}
      className={cn(
        "group flex w-full flex-col overflow-hidden rounded-[20px] bg-kart-surface text-left shadow-kart outline-none transition-shadow hover:shadow-kart-lift focus-visible:ring-2 focus-visible:ring-kart-accent",
        className,
      )}
    >
      <div className="relative aspect-square w-full overflow-hidden bg-kart-line/60">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt=""
            loading="lazy"
            className={cn(
              "h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]",
              soldOut && "opacity-50 grayscale",
            )}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-kart-ink-soft">
            <ImageOff className="size-8" aria-hidden />
          </div>
        )}
        {earnPaise != null && earnPaise > 0 ? (
          <span className="absolute left-2.5 top-2.5 rounded-full bg-kart-money px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
            Earn {rupees(earnPaise)}
          </span>
        ) : null}
        {status ? (
          <span
            className={cn(
              "absolute right-2.5 top-2.5 rounded-full px-2.5 py-1 text-xs font-semibold shadow-sm",
              status === "published" ? "bg-kart-accent text-kart-on-accent" : "bg-kart-surface/95 text-kart-ink",
            )}
          >
            {STATUS_LABEL[status]}
          </span>
        ) : null}
        {soldOut ? (
          <span className="absolute inset-x-2.5 bottom-2.5 rounded-full bg-kart-ink/85 py-1 text-center text-xs font-medium text-white">
            Out of stock
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <p className="line-clamp-2 text-sm font-medium leading-snug text-kart-ink">{name}</p>
        <div className="mt-auto flex items-baseline gap-1.5 pt-1">
          <span className="text-base font-semibold tabular-nums tracking-tight">{rupees(pricePaise)}</span>
          {costPaise != null ? (
            <span className="text-xs tabular-nums text-kart-ink-soft">cost {rupees(costPaise)}</span>
          ) : null}
        </div>
      </div>
    </motion.button>
  );
}
