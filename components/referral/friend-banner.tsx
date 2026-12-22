"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";
import Link from "@/components/language/link";
import { usePathname } from "@/hooks/use-locale-navigation";
import { useHydrated } from "@/hooks/use-client-value";
import { Button } from "@/components/ui/button";
import { AFFILIATE_CLAIMED_EVENT } from "@/lib/affiliate/pending-click";

const DISMISS_KEY = "storify_referral_banner_dismissed";
// This tab's claim answer: the friend's code, or "" when there is nothing to
// claim (not a new customer, their own link, the program off).
const CLAIM_KEY = "storify_referral_claim";

type BannerAnswer =
  | { show: false }
  | { show: true; referrerFirstName: string; percent: number; signedIn?: boolean };

/**
 * The friend's landing banner — shared by every template, mounted once in
 * `(store)/layout.tsx` next to the cookie-consent banner.
 *
 * `storify_aff` is HttpOnly (a client script must not be able to read or
 * forge whose credit a purchase carries — see `lib/affiliate/cookie.ts`), so
 * this reads it indirectly through `/api/referral/banner`, the one place
 * that can: the route re-verifies the cookie, the program switch, and (when
 * signed in) that this visitor really has no order yet, so the answer is
 * never shown on trust alone. One fetch after hydration (and one more when
 * the consent banner claims a pending click), never server-side
 * — exactly why this needs no cookie or header read in the shared `(store)`
 * layout itself, which would force the whole route group dynamic the way
 * P0-3's note on this file already explains for the consent banner.
 */
export function FriendBanner() {
  const t = useTranslations("referral.banner");
  const pathname = usePathname();
  const hydrated = useHydrated();
  const [answer, setAnswer] = useState<BannerAnswer | null>(null);
  const [dismissed, setDismissed] = useState(false);
  // Bumped when the consent banner claims a pending click: the cookie this
  // banner depends on only exists from that moment (lib/affiliate/pending-click.ts).
  const [claims, setClaims] = useState(0);
  // A signed-in friend's claim: undefined while it runs, then the code (or
  // none). The ref keeps Strict Mode's second effect run from posting again.
  const [claimed, setClaimed] = useState<{ couponCode?: string } | undefined>(undefined);
  const claimStarted = useRef(false);

  useEffect(() => {
    const onClaimed = () => setClaims((count) => count + 1);
    window.addEventListener(AFFILIATE_CLAIMED_EVENT, onClaimed);
    return () => window.removeEventListener(AFFILIATE_CLAIMED_EVENT, onClaimed);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      setDismissed(sessionStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      // Private browsing or a blocked store: never dismissed, which is fine.
    }
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    let active = true;
    fetch("/api/referral/banner")
      .then((res) => res.json())
      .then((json) => {
        if (active) setAnswer(json?.data ?? { show: false });
      })
      .catch(() => {
        if (active) setAnswer({ show: false });
      });
    return () => {
      active = false;
    };
  }, [hydrated, claims]);

  // A signed-in friend has an account already: claim the referral for it —
  // the step that creates their Referral and their first-order code, which
  // checkout then applies by itself. A guest is offered sign-up instead, and
  // this runs on the first page they see signed in.
  useEffect(() => {
    if (!answer?.show || !answer.signedIn || claimStarted.current) return;
    claimStarted.current = true;
    let cached: string | null = null;
    try {
      cached = sessionStorage.getItem(CLAIM_KEY);
    } catch {
      // No storage: claim again, the route answers the same referral.
    }
    if (cached !== null) {
      setClaimed({ couponCode: cached || undefined });
      return;
    }
    fetch("/api/referral/claim", { method: "POST" })
      .then((res) => res.json())
      .then((json) => {
        const data = json?.data;
        const code =
          (data?.outcome === "claimed" || data?.outcome === "already_referred") && data.couponCode
            ? String(data.couponCode)
            : "";
        try {
          sessionStorage.setItem(CLAIM_KEY, code);
        } catch {
          // Claimed again on the next load; harmless.
        }
        setClaimed({ couponCode: code || undefined });
      })
      .catch(() => setClaimed({}));
  }, [answer]);

  // Never over checkout's own chrome, and never before the client can
  // actually answer whether to show it.
  const isCheckout = typeof pathname === "string" && pathname.includes("/checkout");
  if (!hydrated || isCheckout || dismissed || !answer?.show) return null;
  // Signed in: shown once the code exists, never as a sign-up prompt.
  const signedIn = Boolean(answer.signedIn);
  if (signedIn && !claimed?.couponCode) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Reappears next tab/session — a minor inconvenience, not a bug worth more than this.
    }
  };

  return (
    <div
      role="region"
      aria-label={t("title")}
      className="fixed inset-x-0 top-0 z-[55] border-b border-border bg-primary pt-[env(safe-area-inset-top)] text-primary-foreground shadow-md"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        <p className="text-sm font-medium">
          {signedIn
            ? t("claimed", { name: answer.referrerFirstName, percent: answer.percent, code: claimed?.couponCode ?? "" })
            : t("message", { name: answer.referrerFirstName, percent: answer.percent })}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <Button asChild size="sm" variant="secondary">
            {signedIn ? <Link href="/products">{t("shop")}</Link> : <Link href="/register">{t("cta")}</Link>}
          </Button>
          <button
            type="button"
            onClick={dismiss}
            aria-label={t("dismiss")}
            className="rounded p-1 opacity-80 transition-opacity hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
