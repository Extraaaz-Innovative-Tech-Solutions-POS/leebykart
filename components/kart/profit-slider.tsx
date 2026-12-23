"use client";

import { useState } from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { rupees } from "@/components/kart/format";
import { cn } from "@/lib/utils";

/** Highest price the slider offers when the product has no MRP. */
export function sliderMaxPaise(floorPaise: number, ceilingPaise: number | null) {
  if (ceilingPaise && ceilingPaise > floorPaise) return ceilingPaise;
  return Math.max(Math.round(floorPaise * 2.5), floorPaise + 50_000);
}

/**
 * The selling price, dragged between the lowest allowed price and the MRP,
 * or typed. Whole rupees: the step is ₹1, and a typed value is clamped on blur.
 */
export function ProfitSlider({
  floorPaise,
  ceilingPaise,
  valuePaise,
  onChange,
  marks = [],
  className,
}: {
  floorPaise: number;
  ceilingPaise: number | null;
  valuePaise: number;
  onChange: (paise: number) => void;
  marks?: { label: string; pricePaise: number }[];
  className?: string;
}) {
  const minRupees = Math.ceil(floorPaise / 100);
  const maxRupees = Math.max(minRupees + 1, Math.floor(sliderMaxPaise(floorPaise, ceilingPaise) / 100));
  const valueRupees = Math.min(maxRupees, Math.max(minRupees, Math.round(valuePaise / 100)));
  const [draft, setDraft] = useState<string | null>(null);

  const commit = (raw: string) => {
    setDraft(null);
    const parsed = Math.round(Number(raw));
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    onChange(Math.min(maxRupees, Math.max(minRupees, parsed)) * 100);
  };

  return (
    <div className={cn("grid gap-4", className)}>
      <label className="mx-auto flex items-baseline gap-1 rounded-2xl px-3 py-1 focus-within:bg-kart-accent-soft">
        <span className="text-2xl font-semibold text-kart-ink-soft">₹</span>
        <input
          inputMode="numeric"
          aria-label="Your selling price in rupees"
          value={draft ?? String(valueRupees)}
          onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ""))}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit((e.target as HTMLInputElement).value);
          }}
          className="w-[6ch] bg-transparent text-center text-5xl font-semibold tabular-nums tracking-tight outline-none"
          style={{ width: `${Math.max(3, (draft ?? String(valueRupees)).length) + 0.5}ch` }}
        />
      </label>

      <SliderPrimitive.Root
        min={minRupees}
        max={maxRupees}
        step={1}
        value={[valueRupees]}
        onValueChange={([v]) => {
          setDraft(null);
          if (v != null) onChange(v * 100);
        }}
        className="relative flex h-10 w-full touch-none select-none items-center"
        aria-label="Selling price"
      >
        <SliderPrimitive.Track className="relative h-3 grow overflow-hidden rounded-full bg-kart-line">
          <SliderPrimitive.Range className="absolute h-full rounded-full bg-gradient-to-r from-kart-accent/70 to-kart-accent" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb className="block size-8 rounded-full border-4 border-kart-surface bg-kart-accent shadow-kart-lift outline-none transition-transform focus-visible:ring-4 focus-visible:ring-kart-accent/30 active:scale-110" />
      </SliderPrimitive.Root>

      <div className="-mt-2 flex justify-between text-xs text-kart-ink-soft">
        <span>Lowest {rupees(minRupees * 100)}</span>
        <span>
          {ceilingPaise ? "MRP" : "Up to"} {rupees(maxRupees * 100)}
        </span>
      </div>

      {marks.length ? (
        <div className="flex flex-wrap justify-center gap-2">
          {marks.map((mark) => {
            const active = Math.round(mark.pricePaise / 100) === valueRupees;
            return (
              <button
                key={mark.label}
                type="button"
                onClick={() => onChange(mark.pricePaise)}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                  active
                    ? "border-kart-accent bg-kart-accent text-kart-on-accent"
                    : "border-kart-line bg-kart-surface text-kart-ink hover:border-kart-accent/50",
                )}
              >
                {mark.label} · {rupees(mark.pricePaise)}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
