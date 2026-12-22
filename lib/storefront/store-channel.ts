/**
 * Which storefront the admin's Online Store screens edit: the website or the
 * shopper app (the Web | Mobile App switch above them). Kept in a cookie so
 * every Online Store link — the sidebar's included — opens the same side
 * without carrying it in its URL. Shared by the server pages that read it and
 * the switch that writes it.
 */
export type StoreChannel = "web" | "app";

export const STORE_CHANNEL_COOKIE = "storify-store-channel";

export function parseStoreChannel(value: unknown): StoreChannel {
  return value === "app" ? "app" : "web";
}

/**
 * What an Online Store screen with no app side of its own means for the app,
 * for the notice on its Mobile App side: "shared" edits what the app shows as
 * well, "web-only" never reaches the app.
 */
export type AppSideReach = "shared" | "web-only";

const APP_SIDE_REACH: readonly (readonly [string, AppSideReach])[] = [
  ["/admin/online-store/pages", "shared"],
  ["/admin/online-store/sliders", "shared"],
  ["/admin/online-store/campaign-banners", "web-only"],
  ["/admin/online-store/product-card", "web-only"],
];

/** Null for a screen that has an app side, or that says nothing about the app. */
export function appSideReach(pathname: string): AppSideReach | null {
  return APP_SIDE_REACH.find(([path]) => pathname.includes(path))?.[1] ?? null;
}

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** The side this browser remembers; null on the server or when none is kept. */
export function readStoreChannel(): StoreChannel | null {
  try {
    const match = document.cookie.match(
      new RegExp(`(?:^|; )${STORE_CHANNEL_COOKIE}=([^;]*)`),
    );
    return match ? parseStoreChannel(match[1]) : null;
  } catch {
    return null;
  }
}

/** Remember the side in the browser; a blocked cookie just is not kept. */
export function saveStoreChannel(channel: StoreChannel): void {
  try {
    document.cookie = `${STORE_CHANNEL_COOKIE}=${channel}; path=/; max-age=${COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
  } catch {
    // The switch's own state still shows the pick.
  }
}
