"use client";

import { useTranslations } from "next-intl";
import { Info } from "lucide-react";
import { createTSafe } from "@/components/admin/online-store/t-safe";
import { usePathname } from "@/hooks/use-locale-navigation";
import { appSideReach } from "@/lib/storefront/store-channel";

/**
 * Shown on the Mobile App side of the Online Store screens that open the
 * website's editor, so that a merchant who switched to the app knows what they
 * are changing: something the two share, or something the app never reads.
 */
export function AppSideNotice() {
  const tSafe = createTSafe(useTranslations());
  const reach = appSideReach(usePathname());
  if (!reach) return null;

  return (
    <p
      role="note"
      className="mb-4 flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      {reach === "shared"
        ? tSafe(
            "admin.onlineStoreChannel.sharedNotice",
            "The app and the website share this. A change here shows in both.",
          )
        : tSafe(
            "admin.onlineStoreChannel.webOnlyNotice",
            "This is only for the website. The app doesn't use it, so a change here won't show in the app.",
          )}
    </p>
  );
}
