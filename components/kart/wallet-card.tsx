"use client";

import type { ReactNode } from "react";
import { AnimatedNumber } from "@/components/kart/animated-number";
import { rupees } from "@/components/kart/format";
import { cn } from "@/lib/utils";

/** The balance hero: what can be withdrawn now, and what is still on its way. */
export function WalletCard({
  availablePaise,
  heldPaise,
  pendingWithdrawalPaise,
  label = "Ready to withdraw",
  action,
  className,
}: {
  availablePaise: number;
  heldPaise: number;
  pendingWithdrawalPaise?: number;
  label?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "relative overflow-hidden rounded-[28px] bg-kart-ink p-5 text-white shadow-kart-lift sm:p-6",
        className,
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full bg-kart-accent/35 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-24 -left-10 size-56 rounded-full bg-kart-money/30 blur-3xl"
      />
      <div className="relative">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-white/60">{label}</p>
        <AnimatedNumber value={availablePaise} className="mt-1 block text-4xl font-semibold tracking-tight sm:text-5xl" />
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <div>
            <p className="text-white/55">On the way</p>
            <p className="font-semibold tabular-nums">{rupees(heldPaise)}</p>
          </div>
          {pendingWithdrawalPaise ? (
            <div>
              <p className="text-white/55">Being paid out</p>
              <p className="font-semibold tabular-nums">{rupees(pendingWithdrawalPaise)}</p>
            </div>
          ) : null}
        </div>
        {action ? <div className="mt-5">{action}</div> : null}
      </div>
    </section>
  );
}
