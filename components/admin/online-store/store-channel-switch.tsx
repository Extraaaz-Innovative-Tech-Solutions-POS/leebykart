"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Monitor, Smartphone } from "lucide-react";
import { createTSafe } from "@/components/admin/online-store/t-safe";
import { useApplyOnChange } from "@/hooks/use-apply-on-change";
import { usePathname, useRouter } from "@/hooks/use-locale-navigation";
import {
  APP_HOME_TEMPLATE_KEY,
  HOME_TEMPLATE_KEY,
  isAppPageRef,
  resolveAdminPageRef,
} from "@/lib/storefront/pages/handles";
import {
  readStoreChannel,
  saveStoreChannel,
  type StoreChannel,
} from "@/lib/storefront/store-channel";
import { cn } from "@/lib/utils";

const CUSTOMIZE_PATH = "/admin/online-store/customize";

/**
 * The Web | Mobile App switch above every Online Store screen. The pick is a
 * cookie (lib/storefront/store-channel.ts) the screens read on the server;
 * switching re-renders the screen open for the other side. In Customize the
 * page being edited names its side itself, so there the switch follows the
 * page and moves to its counterpart (the website's home ↔ the app's home).
 */
export function StoreChannelSwitch({
  initial,
  compact = false,
}: {
  initial: StoreChannel;
  /** As tall as the admin header's buttons it sits beside. */
  compact?: boolean;
}) {
  const tSafe = createTSafe(useTranslations());
  const router = useRouter();
  const pathname = usePathname();
  const page = useSearchParams().get("page");
  // The admin header outlives the screens below it, so the side it was
  // rendered with can be stale when its switch mounts; the cookie is not.
  const [picked, setPicked] = useState(() => readStoreChannel() ?? initial);

  const editing =
    pathname.endsWith(CUSTOMIZE_PATH) && page ? resolveAdminPageRef(page) : null;
  const pageChannel: StoreChannel | null = editing
    ? isAppPageRef(editing)
      ? "app"
      : "web"
    : null;
  const current = pageChannel ?? picked;

  // Opening a page of the other side (a link, the back button) moves the
  // switch with it, so the next Online Store screen opens on that side too.
  useApplyOnChange([pageChannel], () => {
    if (pageChannel) setPicked(pageChannel);
  });
  useEffect(() => {
    if (pageChannel) saveStoreChannel(pageChannel);
  }, [pageChannel]);

  const select = (next: StoreChannel) => {
    if (next === current) return;
    saveStoreChannel(next);
    setPicked(next);
    if (editing) {
      const counterpart =
        next === "app"
          ? editing.key === HOME_TEMPLATE_KEY
            ? APP_HOME_TEMPLATE_KEY
            : null
          : editing.key === APP_HOME_TEMPLATE_KEY
            ? "home"
            : null;
      router.push(
        counterpart
          ? `${CUSTOMIZE_PATH}?page=${encodeURIComponent(counterpart)}`
          : CUSTOMIZE_PATH,
      );
      return;
    }
    router.refresh();
  };

  const options = [
    {
      value: "web" as const,
      icon: Monitor,
      label: tSafe("admin.onlineStoreChannel.web", "Web"),
    },
    {
      value: "app" as const,
      icon: Smartphone,
      label: tSafe("admin.onlineStoreChannel.app", "Mobile App"),
    },
  ];

  return (
    <div
      role="radiogroup"
      aria-label={tSafe("admin.onlineStoreChannel.label", "Storefront")}
      className={cn(
        "inline-flex items-center border border-border bg-muted/40",
        compact ? "h-8 gap-0.5 rounded-xl p-0.5" : "gap-1 rounded-lg p-1",
      )}
    >
      {options.map(({ value, icon: Icon, label }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={current === value}
          onClick={() => select(value)}
          className={cn(
            "inline-flex items-center gap-1.5 text-sm font-medium transition-colors",
            compact ? "h-full rounded-lg px-2.5" : "rounded-md px-3 py-1.5",
            current === value
              ? "bg-background text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Icon className="h-4 w-4" aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}
