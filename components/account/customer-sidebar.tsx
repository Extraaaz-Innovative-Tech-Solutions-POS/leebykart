"use client";

import * as React from "react";
import Link from "@/components/language/link";
import { usePathname } from "@/hooks/use-locale-navigation";
import { useTranslations } from "next-intl";
import { Handshake, LogOut } from "lucide-react";
import { cn } from "@/lib/utils";
import { signOutAndReload } from "@/lib/auth/auth-client";
import { useAppSettings } from "@/providers/app-settings-provider";
import {
  dashboardLinks,
  settingsLinks,
  type AccountNavLink,
  type AccountStats,
} from "./account-nav-links";

/**
 * Not in `dashboardLinks` (account-nav-links.ts): whether it shows at all
 * depends on the affiliate program's state, which that file — plain,
 * server-and-client-shared data — has no way to read. Spliced in here,
 * server-computed, by `showAffiliateLink`.
 */
const AFFILIATE_NAV_LINK: AccountNavLink = {
  labelKey: "affiliate.nav.title",
  labelFallback: "Affiliate",
  href: "/account/affiliate",
  icon: Handshake,
};

interface CustomerSidebarProps {
  locale: string;
  stats?: AccountStats;
  /** The program is on, and either this user already has an Affiliate row or applications are open. */
  showAffiliateLink?: boolean;
}

const rowClassName =
  "flex min-h-11 items-center gap-3 px-3 py-2.5 transition-colors";

/**
 * The account area's navigation: a plain card of links beside the page (above
 * it on a phone), the way the storefront's own account pages always drew it —
 * the storefront's header and footer carry on around it, rather than the
 * admin/vendor/staff dashboards' own sidebar-and-top-bar chrome.
 */
export function CustomerSidebar({
  locale,
  stats = {},
  showAffiliateLink = false,
}: CustomerSidebarProps) {
  const t = useTranslations();
  const pathname = usePathname();
  const { loyaltyEnabled } = useAppSettings();
  const [liveStats, setLiveStats] = React.useState(stats);

  // Re-read only when a page reports a change (an address saved, a
  // notification read). There is no read on mount: the layout computed these
  // same numbers on the server for this very render.
  React.useEffect(() => {
    let isActive = true;

    const onStatsChanged = async () => {
      try {
        const res = await fetch("/api/user/account-stats");
        const json = await res.json().catch(() => null);
        if (!isActive || !res.ok || !json?.success) return;
        const nextStats = json?.data?.stats;
        if (nextStats) setLiveStats(nextStats);
      } catch {}
    };

    window.addEventListener("account:stats-changed", onStatsChanged);
    return () => {
      isActive = false;
      window.removeEventListener("account:stats-changed", onStatsChanged);
    };
  }, []);

  const label = (link: AccountNavLink) =>
    link.labelFallback && !t.has(link.labelKey)
      ? link.labelFallback
      : t(link.labelKey);

  const isItemActive = (href: string) => {
    const fullPath = `/${locale}${href}`;
    // Overview is the account root, so it would prefix-match every sub-page.
    if (href === "/account") return pathname === fullPath;
    return pathname === fullPath || pathname.startsWith(`${fullPath}/`);
  };

  const dashboardGroup = (
    showAffiliateLink ? [...dashboardLinks, AFFILIATE_NAV_LINK] : dashboardLinks
  ).filter((link) => !link.hideInSidebar && (loyaltyEnabled || !link.requiresLoyalty));
  const settingsGroup = settingsLinks.filter((link) => !link.hideInSidebar);

  const renderLink = (link: AccountNavLink) => {
    const Icon = link.icon;
    const active = isItemActive(link.href);
    const rawCount = link.countKey ? liveStats[link.countKey] : undefined;
    const count = typeof rawCount === "number" ? rawCount : 0;

    return (
      <Link
        key={link.href}
        prefetch={false}
        href={`/${locale}${link.href}`}
        data-active={active || undefined}
        className={cn(
          rowClassName,
          active
            ? "bg-primary/10 text-primary"
            : "text-foreground hover:bg-muted/50",
        )}
      >
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-md",
            active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
          )}
        >
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {label(link)}
        </span>
        {count > 0 && (
          <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold tabular-nums text-store-link">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </Link>
    );
  };

  return (
    <aside className="w-full shrink-0 space-y-5 lg:w-64">
      <div className="divide-y overflow-hidden rounded-lg border bg-card">
        {dashboardGroup.map(renderLink)}
      </div>

      {/* Unlabelled above: it sits right under the page, where a heading
          would only repeat what a shopper already knows they are in. */}
      <div>
        <p className="mb-2 px-1 text-xs font-bold uppercase tracking-wider text-muted-foreground">
          {t("admin.settings.title")}
        </p>
        <div className="divide-y overflow-hidden rounded-lg border bg-card">
          {settingsGroup.map(renderLink)}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        <button
          type="button"
          onClick={() => signOutAndReload(locale)}
          className={cn(rowClassName, "w-full text-left text-destructive hover:bg-destructive/5")}
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-destructive/10 text-destructive">
            <LogOut className="size-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {t("auth.signOut")}
          </span>
        </button>
      </div>
    </aside>
  );
}
