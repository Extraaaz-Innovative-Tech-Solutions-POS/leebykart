"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { Card, CardContent } from "@/components/ui/card";

/**
 * Where the email link in `requestAffiliatePayoutDetailsChange` points.
 * Public — the token itself is the credential, no sign-in required.
 */
export function ConfirmAffiliatePayoutDetails() {
  const t = useTranslations();
  const tr = useFallbackTranslator(t);
  const searchParams = useSearchParams();
  const [state, setState] = useState<"loading" | "success" | "failure" | "missing">("loading");
  // The token is single-use: a second request (Strict Mode runs this effect
  // twice in development) found it spent and showed "invalid or expired"
  // over a change that had just been confirmed.
  const sentFor = useRef<string | null>(null);

  useEffect(() => {
    const token = searchParams.get("token");
    if (!token) {
      setState("missing");
      return;
    }
    if (sentFor.current === token) return;
    sentFor.current = token;
    fetch(`/api/affiliate/payout-details/confirm?token=${encodeURIComponent(token)}`)
      .then((res) => res.json())
      .then((json) => setState(json?.success ? "success" : "failure"))
      .catch(() => setState("failure"));
  }, [searchParams]);

  const label = (key: string) => tr(`affiliate.payouts.${key}`, key);

  return (
    <div className="mx-auto max-w-md py-12">
      <Card>
        <CardContent className="space-y-2 py-8 text-center">
          <h1 className="text-lg font-semibold">{label("confirmTitle")}</h1>
          <p className="text-sm text-muted-foreground">
            {state === "loading"
              ? "…"
              : state === "success"
                ? label("confirmSuccess")
                : state === "missing"
                  ? label("confirmMissing")
                  : label("confirmFailure")}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
