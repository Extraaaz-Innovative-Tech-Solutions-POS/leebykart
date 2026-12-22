"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/lib/auth/auth-client";
import { useAppSettings } from "@/providers/app-settings-provider";
import type { LoyaltyEarnRule } from "@/lib/loyalty/earn-estimate";

/**
 * What the shopper earns for what they spend, for the "you'll earn about N
 * points" lines on the product page, the cart and the checkout — which can all
 * be on screen at once or one after another, and ask once.
 *
 * Read from `/api/loyalty/earn`, kept in memory for a few minutes and per
 * signed-in user, since their tier is part of the answer: signing in or out
 * asks again. `null` until it is known, and when it could not be read, so the
 * line simply is not drawn. While the store has loyalty switched off nobody
 * earns and nobody is asked: such a store pays no request for it on every
 * product page.
 */
const FRESH_MS = 5 * 60_000;

type Entry = { rule: LoyaltyEarnRule | null; at: number };
const held = new Map<string, Entry>();
const asking = new Map<string, Promise<LoyaltyEarnRule | null>>();

function ask(key: string): Promise<LoyaltyEarnRule | null> {
  const running = asking.get(key);
  if (running) return running;
  const request = fetch("/api/loyalty/earn", { credentials: "same-origin" })
    .then(async (response) => {
      if (!response.ok) return null;
      const json = (await response.json()) as { success?: boolean; data?: LoyaltyEarnRule };
      return json.success && json.data ? json.data : null;
    })
    .catch(() => null)
    .then((rule) => {
      // A failed read is not kept: the next line to draw asks again.
      if (rule) held.set(key, { rule, at: Date.now() });
      asking.delete(key);
      return rule;
    });
  asking.set(key, request);
  return request;
}

/** What is held for this shopper and still fresh, else a fresh read. */
function read(key: string): Promise<LoyaltyEarnRule | null> {
  const entry = held.get(key);
  if (entry && Date.now() - entry.at < FRESH_MS) return Promise.resolve(entry.rule);
  return ask(key);
}

export function useLoyaltyEarnRule(): LoyaltyEarnRule | null {
  const { loyaltyEnabled } = useAppSettings();
  const { data: session, isPending } = useSession();
  const key = session?.user?.id ?? "guest";
  // What is already held draws on the first render, with no flash of nothing.
  const [rule, setRule] = useState<LoyaltyEarnRule | null>(() => {
    const entry = held.get(key);
    return entry && Date.now() - entry.at < FRESH_MS ? entry.rule : null;
  });

  useEffect(() => {
    // The session is still being read: the answer for a guest could be the wrong one.
    if (isPending || !loyaltyEnabled) return;
    let cancelled = false;
    void read(key).then((answer) => {
      if (!cancelled) setRule(answer);
    });
    return () => {
      cancelled = true;
    };
  }, [key, isPending, loyaltyEnabled]);

  return loyaltyEnabled ? rule : null;
}

/** Forget what was held — for tests. */
export function resetLoyaltyEarnRuleCache() {
  held.clear();
  asking.clear();
}
