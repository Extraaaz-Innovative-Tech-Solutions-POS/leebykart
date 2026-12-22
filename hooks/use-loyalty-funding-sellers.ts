"use client";

import { useEffect, useState } from "react";
import { apiClient } from "@/lib/api/client";

/**
 * How many sellers pay for the loyalty points spent on their goods: the count
 * the vendors list gives for its "funds points" filter. `null` until it is
 * known, while there is nobody to count for (`active` off), and when it could
 * not be read — the caller then shows the link without a number.
 */
export function useLoyaltyFundingSellerCount(active: boolean): number | null {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    apiClient
      .get<{ pagination?: { total?: number } }>("/api/admin/vendors", {
        query: { loyaltyFunding: "yes", limit: 1 },
        signal: controller.signal,
      })
      .then((result) => {
        const total = result?.pagination?.total;
        setCount(typeof total === "number" ? total : null);
      })
      .catch(() => setCount(null));
    return () => controller.abort();
  }, [active]);

  return active ? count : null;
}
