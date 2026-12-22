"use client";

import type { IOrder } from "@/types";
import { readGuestCheckoutEmail } from "@/lib/checkout/checkout-guest-contact";
import { analyticsPayloadFromOrder, trackPurchase } from "@/lib/analytics/events";

export async function trackVerifiedPurchase(input: {
  orderId?: string | null;
  orderNumber?: string | null;
  signal: AbortSignal;
}): Promise<boolean> {
  if (!input.orderId && !input.orderNumber) return false;
  for (let attempt = 0; attempt < 3 && !input.signal.aborted; attempt++) {
    try {
      const res = await fetch("/api/analytics/purchase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: input.orderId || undefined,
          orderNumber: input.orderNumber || undefined,
          identifier: readGuestCheckoutEmail() || undefined,
        }),
        signal: input.signal,
      });
      if (res.status < 500) {
        if (!res.ok) return false;
        const json = await res.json();
        const order = json?.data as Partial<IOrder> | undefined;
        if (input.signal.aborted || !json?.success || !order?.orderNumber ||
          !order.currency || !Number.isFinite(order.total) || !order.items?.length) return false;
        if (input.orderNumber && order.orderNumber.toUpperCase() !== input.orderNumber.trim().toUpperCase()) return false;
        if (input.orderId && String(order._id) !== input.orderId) return false;
        trackPurchase(analyticsPayloadFromOrder(order));
        return true;
      }
    } catch {
      if (input.signal.aborted) return false;
    }
    if (attempt < 2) await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); input.signal.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, 1000);
      input.signal.addEventListener("abort", done, { once: true });
      if (input.signal.aborted) done();
    });
  }
  return false;
}
