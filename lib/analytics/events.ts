"use client";

import type { CartItem, IOrder, OrderItem } from "@/types";
import { normalizeMetaPixelId } from "@/lib/analytics/pixel-id";
import {
  CONSENT_COOKIE_NAME,
  CONSENT_SCOPE_COOKIE_NAME,
  parseConsentCookie,
} from "@/lib/consent/cookie";

type AnalyticsConsentState = "granted" | "denied";

export interface AnalyticsItem {
  /** GA4's id: always the product, whatever variant was picked. */
  item_id: string;
  /**
   * The Meta catalog item this is (lib/meta-catalog/map-product.ts): the
   * variant's id when a variant is known, otherwise the product's. Only the
   * Pixel sends it; GA4 keeps `item_id`. Build it with `metaContentId`.
   */
  meta_id?: string;
  item_name: string;
  price?: number;
  quantity?: number;
  item_variant?: string;
  item_category?: string;
  item_brand?: string;
  sku?: string;
}

export interface AnalyticsEcommercePayload {
  /**
   * What the Pixel's ids name. "product_group" for a product page whose
   * variant is not picked yet: the id is then the product's, which the feed
   * sends as `item_group_id`. Anything else is "product".
   */
  metaContentType?: "product" | "product_group";
  currency?: string;
  value?: number;
  items?: AnalyticsItem[];
  orderId?: string;
  searchTerm?: string;
  paymentMethod?: string;
}

export interface AnalyticsConfig {
  googleAnalyticsId?: string;
  googleTagManagerId?: string;
  facebookPixelId?: string;
  tiktokPixelId?: string;
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    fbq?: (...args: unknown[]) => void;
    ttq?: {
      track?: (eventName: string, payload?: Record<string, unknown>) => void;
      page?: () => void;
      identify?: (...args: unknown[]) => void;
      instances?: (...args: unknown[]) => unknown;
      load?: (...args: unknown[]) => void;
    };
    storifyAnalyticsConfig?: AnalyticsConfig;
    storifyAnalyticsRuntime?: AnalyticsRuntime;
    _fbq?: Window["fbq"];
  }
}

const CONSENT_STORAGE_KEY = "storify_analytics_consent";
const PURCHASE_STORAGE_KEY = "storify_tracked_purchase_destinations_v2";
const DIRECT_WARNING_KEY = "storify_analytics_direct_warning_logged";

const MAX_TRACKED_PURCHASE_IDS = 75;

type Destination = "dataLayer" | "ga4" | "meta" | "tiktok";
interface QueuedEvent {
  eventName: string;
  payload?: AnalyticsEcommercePayload;
  pageUrl?: string;
  analytics: boolean;
  marketing: boolean;
  createdAt: number;
  delivered: Set<string>;
}
interface AnalyticsRuntime {
  pending: QueuedEvent[];
  purchases: Set<string>;
  metaPixels: Set<string>;
}

function runtime(): AnalyticsRuntime {
  return window.storifyAnalyticsRuntime ??= {
    pending: [], purchases: new Set(), metaPixels: new Set(),
  };
}

function isBrowser() {
  return typeof window !== "undefined";
}

function storage() {
  if (!isBrowser()) return null;
  // Storage can be readable while writes throw (quota/private browsing).
  // Optional tracking must never interrupt checkout or consent updates.
  return {
    getItem(key: string) {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string) {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // Best effort: quota or privacy settings must not stop shopping.
      }
    },
  };
}

function numberOrUndefined(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function cleanItems(items: AnalyticsItem[] | undefined) {
  return (items || [])
    .map((item) => {
      const quantity = Math.max(1, Number(item.quantity || 1));
      return {
        item_id: String(item.item_id || "").trim(),
        meta_id: item.meta_id ? String(item.meta_id).trim() : undefined,
        item_name: String(item.item_name || "").trim(),
        price: numberOrUndefined(item.price),
        quantity,
        item_variant: item.item_variant,
        item_category: item.item_category,
        item_brand: item.item_brand,
        sku: item.sku,
      };
    })
    .filter((item) => item.item_id && item.item_name);
}

/**
 * Reads `storify_consent_scope` straight off `document.cookie` — a plain
 * hint `proxy.ts` sets on every storefront response (lib/consent/cookie.ts),
 * so it already exists by the time any script on the page runs. `false`
 * server-side (no `document`) and whenever the cookie is missing, which
 * reads as "consent does not apply" — the same default as before this
 * cookie existed.
 */
function appliesToVisitor(): boolean {
  if (!isBrowser()) return false;
  const match = document.cookie.match(
    new RegExp(`(?:^|;\\s*)${CONSENT_SCOPE_COOKIE_NAME}=1(?:;|$)`),
  );
  return match !== null;
}

/**
 * The visitor's own choice from `storify_consent` (lib/consent/cookie.ts) —
 * the cookie the banner writes, never `HttpOnly`, so a plain parse with no
 * network round trip. `null` server-side, when it is missing, malformed, or
 * has expired after its 6 months.
 */
function storedConsentChoice() {
  if (!isBrowser()) return null;
  const match = document.cookie.match(
    new RegExp(`(?:^|;\\s*)${CONSENT_COOKIE_NAME}=([^;]*)`),
  );
  try {
    return match ? parseConsentCookie(decodeURIComponent(match[1])) : null;
  } catch {
    return null;
  }
}

/**
 * The analytics bit of `storify_consent` when the visitor has chosen;
 * otherwise "denied" when consent applies to them (the safe default for an
 * EU/UK/CH/TR visitor who hasn't answered the banner yet), else "granted".
 *
 * The cookie, not the legacy `storify_analytics_consent` localStorage key,
 * is the answer: the key never expires, so once the cookie ran out after 6
 * months a stored "granted" loaded GA4 while the banner was asking again. A
 * stored "denied" is still honoured on its own — an opt-out never needs
 * re-asking.
 */
export function getAnalyticsConsent(): AnalyticsConsentState {
  const choice = storedConsentChoice();
  if (choice) return choice.analytics ? "granted" : "denied";
  if (storage()?.getItem(CONSENT_STORAGE_KEY) === "denied") return "denied";
  return appliesToVisitor() ? "denied" : "granted";
}

function canTrackAnalytics() {
  return getAnalyticsConsent() === "granted";
}

/**
 * The marketing bit of `storify_consent`, or the same scope default as
 * `getAnalyticsConsent()` before the visitor has chosen. There is no legacy
 * localStorage key for this one: marketing consent is new with the consent
 * banner, so it has nothing to stay compatible with.
 *
 * Gates Facebook Pixel and TikTok Pixel — both direct, non-GTM
 * ad/remarketing trackers here, which GDPR/CNIL guidance treats as marketing
 * cookies, not analytics. GTM and GA4 stay under `getAnalyticsConsent()`; a
 * merchant's own ad tags inside their GTM container are reached through
 * Google Consent Mode instead (`consentModeState`).
 */
export function getMarketingConsent(): AnalyticsConsentState {
  const choice = storedConsentChoice();
  if (choice) return choice.marketing ? "granted" : "denied";
  return appliesToVisitor() ? "denied" : "granted";
}

function canTrackMarketing() {
  return getMarketingConsent() === "granted";
}

/**
 * Google Consent Mode v2, for GTM and GA4. They only load once analytics is
 * granted, so `analytics_storage` is always granted by then; the three ad
 * types follow marketing consent. Google's own tags inside a merchant's GTM
 * container (Google Ads, Floodlight, GA4 ads features) obey these on their
 * own, and any other tag there obeys them once the merchant gives it a
 * consent check in GTM — the one way a container's contents can be reached
 * from outside it.
 */
export function consentModeState(marketingGranted: boolean) {
  const ads = marketingGranted ? "granted" : "denied";
  return {
    analytics_storage: "granted",
    ad_storage: ads,
    ad_user_data: ads,
    ad_personalization: ads,
  };
}

/** gtag.js and GTM read a command only in gtag's own shape: an `arguments` object, not an array. */
function gtagCommand(..._args: unknown[]) {
  window.dataLayer = window.dataLayer || [];
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer.push(arguments);
}

/** Tells already-loaded GTM/GA4 that marketing consent changed. */
export function updateConsentMode(marketingGranted: boolean) {
  if (!isBrowser()) return;
  gtagCommand("consent", "update", consentModeState(marketingGranted));
}

/**
 * Called by the consent banner once the visitor chooses. Writes the legacy
 * key (still read for an opt-out) and fires the event `<StorefrontAnalytics>`
 * listens for, so a newly granted script loads without a reload.
 */
export function setStoredAnalyticsConsent(granted: boolean) {
  storage()?.setItem(CONSENT_STORAGE_KEY, granted ? "granted" : "denied");
  if (isBrowser()) {
    // Marketing can change while the analytics bit stays the same.
    storage()?.setItem("storify_consent_updated", `${Date.now()}:${Math.random()}`);
    if (typeof window.BroadcastChannel === "function") {
      safely(() => {
        const channel = new window.BroadcastChannel("storify:consent");
        channel.postMessage("changed");
        channel.close();
      });
    }
    window.dispatchEvent(new Event("storify:analytics-consent"));
  }
}

/** Install Meta's command queue before any product/checkout effects can lose events. */
export function initializeMetaPixel(value: string | undefined) {
  if (!isBrowser() || !canTrackMarketing()) return;
  const id = normalizeMetaPixelId(value);
  if (!id) return;
  if (!window.fbq) {
    type PixelQueue = ((...args: unknown[]) => void) & {
      callMethod?: (...args: unknown[]) => void;
      queue: unknown[][];
      push: PixelQueue;
      loaded: boolean;
      version: string;
    };
    const fbq = function (...args: unknown[]) {
      if (fbq.callMethod) fbq.callMethod(...args);
      else fbq.queue.push(args);
    } as PixelQueue;
    fbq.queue = [];
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    window.fbq = fbq;
    window._fbq ??= fbq;
  }
  safely(() => window.fbq?.("consent", "grant"));
  if (!runtime().metaPixels.has(id) && safely(() => window.fbq?.("init", id))) {
    runtime().metaPixels.add(id);
  }
}

export function configureAnalytics(config: AnalyticsConfig) {
  if (!isBrowser()) return;
  window.storifyAnalyticsConfig = {
    ...config, facebookPixelId: normalizeMetaPixelId(config.facebookPixelId),
  };
  initializeMetaPixel(config.facebookPixelId);
  flushAnalyticsEvents();
}

/** Recheck the cookie at delivery time, including changes made in another tab. */
export function syncAnalyticsConsent() {
  if (!isBrowser()) return;
  const analytics = canTrackAnalytics();
  const marketing = canTrackMarketing();
  safely(() => window.fbq?.("consent", marketing ? "grant" : "revoke"));
  for (const event of runtime().pending) {
    if (event.eventName === "purchase") continue;
    if (!analytics) event.analytics = false;
    if (!marketing) event.marketing = false;
  }
  if (marketing) initializeMetaPixel(window.storifyAnalyticsConfig?.facebookPixelId);
  flushAnalyticsEvents();
}

export function warnAboutDirectAndGtmDuplicates(config?: AnalyticsConfig) {
  if (!isBrowser() || !config?.googleTagManagerId) return;

  const hasDirectIds = Boolean(
    config.googleAnalyticsId || config.facebookPixelId || config.tiktokPixelId,
  );

  if (!hasDirectIds || storage()?.getItem(DIRECT_WARNING_KEY) === "1") return;

  console.warn(
    "Storify analytics: GTM and direct provider IDs are both configured. If GA4, Meta Pixel, or TikTok Pixel are also installed inside GTM, remove the matching direct ID to avoid duplicate events.",
  );
  storage()?.setItem(DIRECT_WARNING_KEY, "1");
}

/**
 * The id the Meta catalog knows a line by: the variant when there is one,
 * the product when there is not — the feed's `id` either way.
 */
export function metaContentId(
  productId: unknown,
  variantId?: unknown,
): string {
  return variantId ? String(variantId) : String(productId);
}

function analyticsItemFromCartItem(item: CartItem): AnalyticsItem {
  return {
    item_id: String(item.productId),
    meta_id: metaContentId(item.productId, item.variantId),
    item_name: item.name,
    item_variant: item.variantId ? String(item.variantId) : item.variantName,
    price: Number(item.price || 0),
    quantity: Number(item.quantity || 1),
  };
}

export function analyticsItemsFromCart(items: CartItem[]) {
  return cleanItems(items.map(analyticsItemFromCartItem));
}

function analyticsItemFromOrderItem(item: OrderItem): AnalyticsItem {
  return {
    item_id: String(item.productId),
    meta_id: metaContentId(item.productId, item.variantId),
    item_name: item.name,
    item_variant: item.variantId ? String(item.variantId) : undefined,
    sku: item.sku,
    price: Number(item.price || 0),
    quantity: Number(item.quantity || 1),
  };
}

export function analyticsPayloadFromOrder(order: Partial<IOrder>) {
  return normalizePayload({
    orderId: order.orderNumber || (order._id ? String(order._id) : undefined),
    // The currency the order was charged in, frozen on it.
    currency: order.currency || undefined,
    value: Number(order.total || 0),
    paymentMethod: order.paymentMethod,
    items: Array.isArray(order.items)
      ? order.items.map((item) => analyticsItemFromOrderItem(item))
      : [],
  });
}

function normalizePayload(payload: AnalyticsEcommercePayload) {
  const items = cleanItems(payload.items);
  const value =
    numberOrUndefined(payload.value) ??
    items.reduce(
      (sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 1),
      0,
    );

  return {
    ...payload,
    value,
    currency: payload.currency || "USD",
    items,
  };
}

function pushDataLayer(eventName: string, payload?: AnalyticsEcommercePayload) {
  if (!isBrowser()) return;

  window.dataLayer = window.dataLayer || [];
  const ecommerce: Record<string, unknown> | undefined = payload ? ga4Payload(payload) : undefined;
  if (ecommerce && eventName === "add_to_wishlist" && !payload?.currency) {
    delete ecommerce.currency;
    delete ecommerce.value;
  }
  window.dataLayer.push({
    event: eventName,
    ecommerce,
    search_term: payload?.searchTerm,
    payment_method: payload?.paymentMethod,
  });
}

function ga4Payload(payload: AnalyticsEcommercePayload) {
  const normalized = normalizePayload(payload);
  return {
    currency: normalized.currency,
    value: normalized.value,
    transaction_id: normalized.orderId,
    payment_type: normalized.paymentMethod,
    search_term: normalized.searchTerm,
    // GA4 is told about products; the Meta id is the Pixel's alone.
    items: normalized.items.map(({ meta_id, ...item }) => item),
  };
}

function metaPayload(payload: AnalyticsEcommercePayload) {
  const normalized = normalizePayload(payload);
  // The catalog's ids, so a catalog ad can match this event to an item.
  const metaId = (item: AnalyticsItem) => item.meta_id || item.item_id;
  return {
    currency: normalized.currency,
    value: normalized.value,
    content_ids: normalized.items.map(metaId),
    contents: normalized.items.map((item) => ({
      id: metaId(item),
      quantity: item.quantity || 1,
      item_price: item.price,
    })),
    num_items: normalized.items.reduce((sum, item) => sum + (item.quantity || 1), 0),
    content_type: normalized.metaContentType ?? "product",
    order_id: normalized.orderId,
    search_string: normalized.searchTerm,
  };
}

function tiktokPayload(payload: AnalyticsEcommercePayload) {
  const normalized = normalizePayload(payload);
  return {
    currency: normalized.currency,
    value: normalized.value,
    contents: normalized.items.map((item) => ({
      content_id: item.item_id,
      content_name: item.item_name,
      quantity: item.quantity || 1,
      price: item.price,
    })),
    content_type: "product",
    order_id: normalized.orderId,
    query: normalized.searchTerm,
  };
}

/** Vendor code and extensions must never break a shopping action. */
function safely(send: () => void): boolean {
  try {
    send();
    return true;
  } catch {
    return false;
  }
}

function track(eventName: string, payload?: AnalyticsEcommercePayload, pageUrl?: string,
  categories?: { analytics: boolean; marketing: boolean }) {
  if (!isBrowser()) return;
  const purchase = eventName === "purchase";
  const analytics = canTrackAnalytics() && categories?.analytics !== false;
  const marketing = canTrackMarketing() && categories?.marketing !== false;
  if (!purchase && !analytics && !marketing) return;
  const state = runtime();
  // Verification may finish twice (React StrictMode or a repeated gateway response).
  if (purchase && state.pending.some((event) =>
    event.eventName === "purchase" && event.payload?.orderId === payload?.orderId,
  )) {
    flushAnalyticsEvents();
    return;
  }
  state.pending.push({
    eventName, payload: payload ? { ...payload, items: cleanItems(payload.items) } : undefined,
    pageUrl, analytics: purchase || analytics, marketing: purchase || marketing,
    createdAt: Date.now(), delivered: new Set(),
  });
  // Bound memory even if a provider is blocked forever.
  if (state.pending.length > 100) {
    const browsing = state.pending.findIndex((event) => event.eventName !== "purchase");
    state.pending.splice(browsing < 0 ? 0 : browsing, 1);
  }
  flushAnalyticsEvents();
}

/** A handoff to each provider's SDK/command queue is recorded independently. */
export function flushAnalyticsEvents() {
  if (!isBrowser() || !window.storifyAnalyticsConfig) return;
  const config = window.storifyAnalyticsConfig;
  const analytics = canTrackAnalytics();
  const marketing = canTrackMarketing();
  const state = runtime();
  const providers: Array<{ name: Destination; id: string }> = [
    { name: "dataLayer", id: config.googleTagManagerId || "dataLayer" },
    ...(config.googleAnalyticsId ? [{ name: "ga4" as const, id: config.googleAnalyticsId }] : []),
    ...(normalizeMetaPixelId(config.facebookPixelId) ? [{ name: "meta" as const, id: config.facebookPixelId! }] : []),
    ...(config.tiktokPixelId ? [{ name: "tiktok" as const, id: config.tiktokPixelId }] : []),
  ];
  state.pending = state.pending.filter((event) => {
    if (Date.now() - event.createdAt > 30 * 60 * 1000) return false;
    let waiting = false;
    for (const provider of providers) {
      const ad = provider.name === "meta" || provider.name === "tiktok";
      if (!(ad ? event.marketing : event.analytics)) continue;
      const key = `${provider.name}:${provider.id}`;
      const purchaseKey = event.eventName === "purchase" && event.payload?.orderId
        ? `${key}:${event.payload.orderId}` : undefined;
      if (event.delivered.has(key) || (purchaseKey && hasTrackedPurchase(purchaseKey))) continue;
      if (!(ad ? marketing : analytics) || !sendToProvider(provider.name, event)) {
        waiting = true;
        continue;
      }
      event.delivered.add(key);
      if (purchaseKey) markPurchaseTracked(purchaseKey);
    }
    return waiting;
  });
}

function sendToProvider(provider: Destination, event: QueuedEvent): boolean {
  const { eventName, payload } = event;
  if (provider === "dataLayer") return safely(() => pushDataLayer(eventName, payload));
  if (provider === "ga4") {
    if (!window.gtag) return false;
    return safely(() => {
      const data: Record<string, unknown> = payload ? ga4Payload(payload) : {};
      if (eventName === "add_to_wishlist" && !payload?.currency) {
        delete data.currency;
        delete data.value;
      }
      window.gtag!("event", eventName, eventName === "page_view" ? { page_location: event.pageUrl }
        : data);
    });
  }
  if (provider === "meta") {
    if (!window.fbq || !META_EVENTS[eventName]) return !META_EVENTS[eventName];
    return safely(() => {
      if (eventName === "page_view") window.fbq!("track", "PageView");
      else {
        const data: Record<string, unknown> = payload ? metaPayload(payload) : {};
        if (eventName === "add_to_wishlist" && !payload?.currency) {
          delete data.currency;
          delete data.value;
        }
        if (eventName === "add_to_wishlist" && !payload?.metaContentType) delete data.content_type;
        window.fbq!("track", META_EVENTS[eventName], data);
      }
    });
  }
  if (!TIKTOK_EVENTS[eventName]) return true;
  if (!window.ttq?.track) return false;
  return safely(() => {
    if (eventName === "page_view") {
      window.ttq?.page?.();
      window.ttq!.track!("PageView", { url: event.pageUrl });
    } else {
      const data: Record<string, unknown> = payload ? tiktokPayload(payload) : {};
      if (eventName === "add_to_wishlist" && !payload?.currency) {
        delete data.currency;
        delete data.value;
      }
      window.ttq!.track!(TIKTOK_EVENTS[eventName], data);
    }
  });
}

const META_EVENTS: Record<string, string> = {
  page_view: "PageView",
  view_item: "ViewContent",
  search: "Search",
  add_to_cart: "AddToCart",
  add_to_wishlist: "AddToWishlist",
  view_cart: "ViewContent",
  begin_checkout: "InitiateCheckout",
  add_payment_info: "AddPaymentInfo",
  purchase: "Purchase",
};

const TIKTOK_EVENTS: Record<string, string> = {
  page_view: "PageView",
  view_item: "ViewContent",
  search: "Search",
  add_to_cart: "AddToCart",
  add_to_wishlist: "AddToWishlist",
  view_cart: "ViewContent",
  begin_checkout: "InitiateCheckout",
  add_payment_info: "AddPaymentInfo",
  purchase: "CompletePayment",
};

export function trackPageView(url?: string, categories?: { analytics: boolean; marketing: boolean }) {
  if (!isBrowser()) return;
  const pageUrl = new URL(url || window.location.href, window.location.origin).href;
  // A late marketing opt-in sends the missing ad PageView without duplicating GA4.
  track("page_view", undefined, pageUrl, categories);
}

export function trackProductView(payload: AnalyticsEcommercePayload) {
  track("view_item", payload);
}

export function trackSearch(searchTerm: string, payload?: AnalyticsEcommercePayload) {
  const term = searchTerm.trim();
  if (!term) return;
  track("search", { ...payload, searchTerm: term });
}

export function trackAddToCart(payload: AnalyticsEcommercePayload) {
  track("add_to_cart", payload);
}

export function trackCartView(payload: AnalyticsEcommercePayload) {
  track("view_cart", payload);
}

export function trackCheckout(payload: AnalyticsEcommercePayload) {
  track("begin_checkout", payload);
}

export function trackPaymentInfo(payload: AnalyticsEcommercePayload) {
  track("add_payment_info", payload);
}

export function trackPurchase(payload: AnalyticsEcommercePayload) {
  const normalized = normalizePayload(payload);
  if (!normalized.orderId?.trim()) return;
  track("purchase", { ...normalized, orderId: normalized.orderId.trim() });
}

export function trackWishlist(payload: AnalyticsEcommercePayload) {
  track("add_to_wishlist", payload);
}

function getTrackedPurchaseIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(storage()?.getItem(PURCHASE_STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch { return []; }
}

function hasTrackedPurchase(key: string) {
  return runtime().purchases.has(key) || getTrackedPurchaseIds().includes(key);
}

function markPurchaseTracked(key: string) {
  const state = runtime();
  state.purchases.add(key);
  const ids = [...new Set([key, ...state.purchases, ...getTrackedPurchaseIds()])]
    .slice(0, MAX_TRACKED_PURCHASE_IDS * 4);
  state.purchases = new Set(ids);
  storage()?.setItem(PURCHASE_STORAGE_KEY, JSON.stringify(ids));
}
