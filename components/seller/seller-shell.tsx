"use client";

import { createContext, useContext, type ReactNode } from "react";
import { motion } from "motion/react";
import { useLocale } from "next-intl";
import { Compass, Home, Package, ShoppingBag, Store, Wallet } from "lucide-react";
import Link from "@/components/language/link";
import { usePathname } from "@/hooks/use-locale-navigation";
import { KART_THEMES, KartRoot, useKartTheme, type KartTheme } from "@/components/kart/kart-root";
import { EmptyState, PrimaryButton, primaryButtonClass, Shimmer } from "@/components/kart/primitives";
import { useSellerViewer, type SellerViewer } from "@/components/seller/seller-data";
import { cn } from "@/lib/utils";

const NAV = [
  { id: "today", href: "/seller", label: "Today", short: "Today", icon: Home },
  { id: "catalogue", href: "/seller/catalogue", label: "Discover", short: "Discover", icon: Compass },
  { id: "products", href: "/seller/products", label: "My products", short: "Products", icon: Package },
  { id: "orders", href: "/seller/orders", label: "Orders", short: "Orders", icon: ShoppingBag },
  { id: "wallet", href: "/seller/wallet", label: "Wallet", short: "Wallet", icon: Wallet },
] as const;

export type SellerScreenId = (typeof NAV)[number]["id"];
export const SELLER_SCREENS = NAV.map((n) => n.id);

/** Which tab is current and where each one links; the gallery swaps both for its own. */
interface NavControl {
  active: SellerScreenId | null;
  hrefFor: (id: SellerScreenId) => string;
}

const routeHref = (id: SellerScreenId) => NAV.find((n) => n.id === id)!.href;

const THEME_SWATCH: Record<KartTheme, string> = {
  saffron: "#f2610d",
  indigo: "#4f46e5",
  rani: "#d61f69",
};

const SellerContext = createContext<SellerViewer | null>(null);

/** The signed-in seller; only rendered below the shell once it is known to be one. */
export function useSeller(): SellerViewer {
  const viewer = useContext(SellerContext);
  if (!viewer) throw new Error("useSeller must be used inside SellerShell");
  return viewer;
}

/** `usePathname` is always locale-prefixed; the nav compares against bare paths. */
function useSellerPath() {
  const pathname = usePathname();
  const locale = useLocale();
  const prefix = `/${locale}`;
  return pathname === prefix ? "/" : pathname.startsWith(`${prefix}/`) ? pathname.slice(prefix.length) : pathname;
}

function activeScreen(pathname: string): SellerScreenId | null {
  const hit = NAV.find(({ href }) => (href === "/seller" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`)));
  return hit?.id ?? null;
}

export function SellerShell({ children }: { children: ReactNode }) {
  const { data: viewer, error } = useSellerViewer();
  return <KartRoot>{error ? <Gate error={error} /> : !viewer ? <Splash /> : <Resolved viewer={viewer}>{children}</Resolved>}</KartRoot>;
}

function Resolved({ viewer, children }: { viewer: SellerViewer; children: ReactNode }) {
  const pathname = useSellerPath();
  const isSeller = viewer.member && viewer.scope?.level === "vendor" && viewer.scope.vendorKind === "seller";
  if (!isSeller) return <NotSeller viewer={viewer} />;
  return (
    <SellerFrame viewer={viewer} nav={{ active: activeScreen(pathname), hrefFor: routeHref }}>
      {children}
    </SellerFrame>
  );
}

/** The app chrome around a screen: sidebar on desktop, header and floating tab bar on phones. */
export function SellerFrame({ viewer, nav, children }: { viewer: SellerViewer; nav: NavControl; children: ReactNode }) {
  return (
    <SellerContext.Provider value={viewer}>
      <div className="md:flex">
        <Sidebar viewer={viewer} nav={nav} />
        <div className="min-w-0 flex-1">
          <MobileHeader viewer={viewer} />
          <main className="mx-auto w-full max-w-6xl px-4 pb-32 pt-4 sm:px-6 md:px-10 md:pb-12 md:pt-10">{children}</main>
        </div>
      </div>
      <BottomNav nav={nav} />
    </SellerContext.Provider>
  );
}

function Wordmark({ viewer }: { viewer: SellerViewer }) {
  return (
    <Link href="/seller" className="flex items-center gap-2.5">
      {viewer.brand.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={viewer.brand.logoUrl} alt="" className="h-8 w-auto" />
      ) : (
        <span className="flex size-9 items-center justify-center rounded-xl bg-kart-ink text-sm font-bold text-white">
          {viewer.brand.name.slice(0, 1)}
        </span>
      )}
      <span className="text-[15px] font-semibold tracking-tight">{viewer.brand.name}</span>
    </Link>
  );
}

function StoreBadge({ viewer, className }: { viewer: SellerViewer; className?: string }) {
  const name = viewer.vendor?.storeName || viewer.userName || "My store";
  return (
    <div className={cn("flex items-center gap-3", className)}>
      {viewer.vendor?.logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={viewer.vendor.logo} alt="" className="size-9 rounded-full object-cover" />
      ) : (
        <span className="flex size-9 items-center justify-center rounded-full bg-kart-accent-soft text-kart-accent">
          <Store className="size-4" aria-hidden />
        </span>
      )}
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{name}</p>
        <p className="text-xs text-kart-ink-soft">Seller</p>
      </div>
    </div>
  );
}

function Sidebar({ viewer, nav }: { viewer: SellerViewer; nav: NavControl }) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-kart-line bg-kart-surface/70 px-4 py-6 backdrop-blur md:flex">
      <div className="px-2">
        <Wordmark viewer={viewer} />
      </div>
      <nav className="mt-8 grid gap-1" aria-label="Seller">
        {NAV.map(({ id, label, icon: Icon }) => {
          const active = nav.active === id;
          return (
            <Link
              key={id}
              href={nav.hrefFor(id)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex h-11 items-center gap-3 rounded-2xl px-3 text-sm font-medium transition-colors",
                active ? "text-kart-ink" : "text-kart-ink-soft hover:bg-kart-paper hover:text-kart-ink",
              )}
            >
              {active ? (
                <motion.span
                  layoutId="seller-sidebar-active"
                  className="absolute inset-0 rounded-2xl bg-kart-accent-soft"
                  transition={{ type: "spring", stiffness: 500, damping: 40 }}
                />
              ) : null}
              <Icon className={cn("relative size-[18px]", active && "text-kart-accent")} aria-hidden />
              <span className="relative">{label}</span>
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto grid gap-4">
        <ThemePicker />
        <StoreBadge viewer={viewer} className="rounded-2xl bg-kart-paper p-3" />
      </div>
    </aside>
  );
}

/** The three accent directions from the UX blueprint, switchable while the look is being chosen. */
export function ThemePicker() {
  const { theme, setTheme } = useKartTheme();
  return (
    <div className="flex items-center justify-between rounded-2xl px-3">
      <span className="text-xs font-medium text-kart-ink-soft">Look</span>
      <div className="flex gap-2" role="radiogroup" aria-label="App colour">
        {KART_THEMES.map((name) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={theme === name}
            aria-label={name}
            onClick={() => setTheme(name)}
            className={cn(
              "size-6 rounded-full ring-offset-2 ring-offset-kart-surface transition-transform hover:scale-110",
              theme === name && "ring-2 ring-kart-ink",
            )}
            style={{ backgroundColor: THEME_SWATCH[name] }}
          />
        ))}
      </div>
    </div>
  );
}

function MobileHeader({ viewer }: { viewer: SellerViewer }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-kart-line/60 bg-kart-paper/85 px-4 backdrop-blur-xl md:hidden">
      <Wordmark viewer={viewer} />
      {viewer.vendor?.logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={viewer.vendor.logo} alt="" className="size-8 rounded-full object-cover" />
      ) : (
        <span className="flex size-8 items-center justify-center rounded-full bg-kart-accent-soft text-xs font-semibold text-kart-accent">
          {(viewer.vendor?.storeName || viewer.userName || "S").slice(0, 1).toUpperCase()}
        </span>
      )}
    </header>
  );
}

function BottomNav({ nav }: { nav: NavControl }) {
  return (
    <nav
      aria-label="Seller"
      className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 grid grid-cols-5 rounded-[26px] border border-kart-line/70 bg-kart-surface/90 p-1.5 shadow-kart-lift backdrop-blur-xl md:hidden"
    >
      {NAV.map(({ id, short, icon: Icon }) => {
        const active = nav.active === id;
        return (
          <Link
            key={id}
            href={nav.hrefFor(id)}
            aria-current={active ? "page" : undefined}
            className="relative flex flex-col items-center justify-center gap-0.5 rounded-[20px] py-2"
          >
            {active ? (
              <motion.span
                layoutId="seller-bottom-active"
                className="absolute inset-0 rounded-[20px] bg-kart-accent-soft"
                transition={{ type: "spring", stiffness: 500, damping: 40 }}
              />
            ) : null}
            <Icon className={cn("relative size-5", active ? "text-kart-accent" : "text-kart-ink-soft")} aria-hidden />
            <span className={cn("relative text-[10px] font-semibold", active ? "text-kart-ink" : "text-kart-ink-soft")}>
              {short}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

function Splash() {
  return (
    <div className="mx-auto grid max-w-6xl gap-4 px-4 pt-8 md:px-10" aria-busy="true">
      <Shimmer className="h-8 w-48 rounded-full" />
      <Shimmer className="h-44" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Shimmer className="h-20" />
        <Shimmer className="h-20" />
      </div>
    </div>
  );
}

function Gate({ error }: { error: string }) {
  return (
    <div className="mx-auto max-w-md px-4 pt-20">
      <EmptyState
        icon={Store}
        title="We couldn't open your seller app"
        description={error}
        action={<PrimaryButton onClick={() => window.location.reload()}>Try again</PrimaryButton>}
      />
    </div>
  );
}

function NotSeller({ viewer }: { viewer: SellerViewer }) {
  const platform = viewer.scope?.level === "platform";
  const org = viewer.scope?.level === "organisation";
  return (
    <div className="mx-auto max-w-md px-4 pt-20">
      <EmptyState
        icon={Store}
        title={platform ? "This is the sellers' app" : org ? "Your account manages a branch" : "Start selling with " + viewer.brand.name}
        description={
          platform
            ? "You're signed in as the platform owner. Sign in with a seller account to use it, or open the design gallery to preview every screen."
            : org
              ? "Branch teams work from the partner portal. Sellers in your branch use this app."
              : "Pick products from our catalogue, set your own price and earn on every order. No stock, no shipping hassle."
        }
        action={
          <Link href={platform ? "/kart-design" : org ? "/network" : "/network/join"} className={primaryButtonClass()}>
            {platform ? "Open design gallery" : org ? "Open partner portal" : "Join as a seller"}
          </Link>
        }
      />
    </div>
  );
}
