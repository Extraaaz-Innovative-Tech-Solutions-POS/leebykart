import { Suspense } from "react";
import { setRequestLocale } from "next-intl/server";
import { ConfirmAffiliatePayoutDetails } from "@/components/account/confirm-affiliate-payout-details";

interface PageProps {
  params: Promise<{ locale: string }>;
}

// Deliberately NOT under /account: that area's layout
// (app/[locale]/(store)/account/layout.tsx) redirects every signed-out
// visitor to /login, which would defeat the point of a token-only link (the
// same reason an email-verification link needs no session). An affiliate who
// is signed in on the device stays signed in; one who isn't can still
// confirm.
//
// ConfirmAffiliatePayoutDetails reads useSearchParams(), so this boundary is
// required — same reason the checkout page wraps its own content in one.
export default async function ConfirmAffiliatePayoutDetailsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <Suspense fallback={null}>
      <ConfirmAffiliatePayoutDetails />
    </Suspense>
  );
}
