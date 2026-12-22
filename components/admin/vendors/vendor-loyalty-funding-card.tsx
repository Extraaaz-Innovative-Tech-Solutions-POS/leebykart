"use client";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAppSettings } from "@/providers/app-settings-provider";

/**
 * Read-only: whether this seller pays for the loyalty points shoppers spend on
 * their goods. The seller chooses it in their own settings (Vendor settings →
 * Payment); the store's switch and share are in Settings → Loyalty. Not shown
 * while the store has loyalty switched off, or when the store does not allow it
 * and the seller never opted in.
 */
export function VendorLoyaltyFundingReadOnlyCard({
  funding,
  rule,
}: {
  funding?: { enabled?: boolean } | null;
  /** What the store lets sellers do with loyalty points, and the share it asks. */
  rule?: { enabled: boolean; percent: number } | null;
}) {
  const { loyaltyEnabled } = useAppSettings();
  const optedIn = funding?.enabled === true;
  if (!loyaltyEnabled || (!rule?.enabled && !optedIn)) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Loyalty points</CardTitle>
        <CardDescription>
          Read-only. The seller chooses this in their own settings; the share is set in Settings → Loyalty.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p>
          <span className="text-muted-foreground">Pays for the points spent on their goods: </span>
          {optedIn
            ? `Yes, ${rule?.percent ?? 100}% of what points pay of their goods`
            : "No, the store pays for them"}
        </p>
        {optedIn && !rule?.enabled ? (
          <p className="text-muted-foreground">
            Not in force: the store is not letting sellers fund points right now.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
