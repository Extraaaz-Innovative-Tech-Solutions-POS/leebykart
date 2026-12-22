/**
 * The shopper app's navigation (Online Store → Mobile App → Navigation): which
 * tabs its bar shows, and in what order. The app's tabs are five fixed screens
 * (src/config/app-layout.ts in the app's repository) — the store picks among
 * them. Home and Account are always there; the bar holds at most five.
 *
 * Pure — the admin editor, the phone preview and GET /config all read it.
 */

export const APP_TAB_DESTINATIONS = ["home", "search", "categories", "cart", "account"] as const;

export type AppTabDestination = (typeof APP_TAB_DESTINATIONS)[number];

/** The tabs a bar must always hold. */
export const REQUIRED_APP_TABS: readonly AppTabDestination[] = ["home", "account"];

export const DEFAULT_APP_TABS: readonly AppTabDestination[] = APP_TAB_DESTINATIONS;

export interface AppNavigationSettings {
  /** The tab bar, in order. */
  tabs: AppTabDestination[];
}

export const DEFAULT_APP_NAVIGATION: AppNavigationSettings = { tabs: [...DEFAULT_APP_TABS] };

function isTab(value: unknown): value is AppTabDestination {
  return typeof value === "string" && (APP_TAB_DESTINATIONS as readonly string[]).includes(value);
}

/**
 * A stored (or submitted) tab list made valid: unknown destinations and
 * repeats dropped, Home and Account put back (at the ends of the bar when
 * they were missing), none left over the fifth. A list that is not one at all
 * is the app's default bar.
 */
export function normalizeAppNavigation(raw: unknown): AppNavigationSettings {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  if (!Array.isArray(source.tabs)) return { tabs: [...DEFAULT_APP_TABS] };

  const tabs: AppTabDestination[] = [];
  for (const value of source.tabs) {
    if (isTab(value) && !tabs.includes(value)) tabs.push(value);
  }
  if (!tabs.includes("home")) tabs.unshift("home");
  if (!tabs.includes("account")) tabs.push("account");
  return { tabs: tabs.slice(0, APP_TAB_DESTINATIONS.length) };
}

export function isDefaultAppNavigation(navigation: AppNavigationSettings): boolean {
  return (
    navigation.tabs.length === DEFAULT_APP_TABS.length &&
    navigation.tabs.every((tab, index) => tab === DEFAULT_APP_TABS[index])
  );
}
