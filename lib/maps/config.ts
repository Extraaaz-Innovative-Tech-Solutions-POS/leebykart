import { decryptSecret, encryptSecret } from "@/lib/auth/secret-box";
import type { DeliveryPinRule, LiveTrackingRule, MapProvider } from "@/models/settings.model";
import { appBaseUrl } from "@/lib/app-url";
import { DEFAULT_TILE_URL } from "./defaults";

/**
 * Settings → Maps as the module reads it (module spec §11, §14, §20). A store
 * that never opened it has OpenStreetMap, an optional delivery pin, tracking
 * for dispatch and customers, and routes kept for 30 days.
 *
 * The keys are credentials. They are sealed (AES-256-GCM, `enc:v1:…`) when the
 * settings are saved and opened here, on the server: the Google server key and
 * a routing service's key never leave it. The only key a page or an app is
 * given is Google's browser key, which is restricted to the store's own
 * domains at Google.
 */
export { DEFAULT_TILE_URL };
export const OSM_ATTRIBUTION = "© OpenStreetMap contributors";

const SEALED_PREFIX = "enc:v1:";

export const isSealedSecret = (value: unknown): boolean =>
  typeof value === "string" && value.startsWith(SEALED_PREFIX);

/** A key as it is stored: sealed under the delivery encryption key. Throws when no key is configured. */
export function sealMapsSecret(plain: string): string {
  const sealed = encryptSecret(plain.trim(), "DELIVERY_ENCRYPTION_KEY");
  return `${SEALED_PREFIX}${sealed.iv}.${sealed.ciphertext}.${sealed.authTag}`;
}

/**
 * A stored key, opened. A value that is not sealed (a key written before
 * sealing existed, or by hand) is used as it is; one that cannot be opened (the
 * encryption key changed) reads as no key at all, never as garbage sent to a
 * provider.
 */
export function openMapsSecret(stored: unknown): string | undefined {
  if (typeof stored !== "string" || !stored.trim()) return undefined;
  if (!isSealedSecret(stored)) return stored.trim();
  const [iv, ciphertext, authTag] = (stored as string).slice(SEALED_PREFIX.length).split(".");
  if (!iv || !ciphertext || !authTag) return undefined;
  try {
    return decryptSecret({ version: 1, algorithm: "aes-256-gcm", iv, ciphertext, authTag }, "DELIVERY_ENCRYPTION_KEY");
  } catch {
    return undefined;
  }
}

export type MapStyleSource = "openfreemap" | "custom" | "raster";

/** Where the map base comes from (Settings → Maps, plan §5.1); a style link counts only when it is a plain https link. */
export interface MapStyleConfig {
  source: MapStyleSource;
  styleUrl?: string;
  styleUrlDark?: string;
}

const STYLE_SOURCES: MapStyleSource[] = ["openfreemap", "custom", "raster"];

const httpsLink = (input: unknown): string | undefined => {
  if (typeof input !== "string" || !input.trim()) return undefined;
  try {
    const url = new URL(input.trim());
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : undefined;
  } catch {
    return undefined;
  }
};

export function resolveMapStyle(raw: unknown): MapStyleConfig {
  const value = (raw ?? {}) as { source?: unknown; styleUrl?: unknown; styleUrlDark?: unknown };
  const source = STYLE_SOURCES.includes(value.source as MapStyleSource) ? (value.source as MapStyleSource) : "openfreemap";
  const styleUrl = httpsLink(value.styleUrl);
  const styleUrlDark = httpsLink(value.styleUrlDark);
  // A custom style with no link of its own is the default one, never a map that cannot load.
  if (source === "custom" && !styleUrl && !styleUrlDark) return { source: "openfreemap" };
  return { source, ...(styleUrl ? { styleUrl } : {}), ...(styleUrlDark ? { styleUrlDark } : {}) };
}

export interface MapsConfig {
  /** What the store chose. */
  provider: MapProvider;
  /**
   * What the module uses: Google only when both its keys are there, so a
   * half-set-up store keeps working on OpenStreetMap rather than half of it
   * on each.
   */
  effectiveProvider: MapProvider;
  tileUrl: string;
  routingUrl?: string;
  routingKey?: string;
  googleServerKey?: string;
  googleBrowserKey?: string;
  /** Google routes include current traffic (costs more per request); off unless the store chose it. */
  googleTrafficAware: boolean;
  deliveryPin: DeliveryPinRule;
  liveTracking: LiveTrackingRule;
  locationHistoryDays: number;
  style: MapStyleConfig;
}

const PINS: DeliveryPinRule[] = ["off", "optional", "required"];
const TRACKING: LiveTrackingRule[] = ["dispatch_and_customers", "dispatch_only", "off"];

export function resolveMapsConfig(raw: unknown): MapsConfig {
  const value = (raw ?? {}) as {
    provider?: unknown;
    osm?: { tileUrl?: unknown; routingUrl?: unknown; routingKey?: unknown };
    google?: { serverKey?: unknown; browserKey?: unknown; trafficAware?: unknown };
    deliveryPin?: unknown;
    liveTracking?: unknown;
    locationHistoryDays?: unknown;
    style?: unknown;
  };
  const text = (input: unknown) => (typeof input === "string" && input.trim() ? input.trim() : undefined);
  const googleServerKey = openMapsSecret(value.google?.serverKey);
  const googleBrowserKey = text(value.google?.browserKey);
  const provider: MapProvider = value.provider === "google" ? "google" : "osm";
  const days = Number(value.locationHistoryDays);
  return {
    provider,
    effectiveProvider: provider === "google" && googleServerKey && googleBrowserKey ? "google" : "osm",
    tileUrl: text(value.osm?.tileUrl) ?? DEFAULT_TILE_URL,
    routingUrl: text(value.osm?.routingUrl)?.replace(/\/+$/, ""),
    routingKey: openMapsSecret(value.osm?.routingKey),
    googleServerKey,
    googleBrowserKey,
    googleTrafficAware: value.google?.trafficAware === true,
    deliveryPin: PINS.includes(value.deliveryPin as DeliveryPinRule) ? (value.deliveryPin as DeliveryPinRule) : "optional",
    liveTracking: TRACKING.includes(value.liveTracking as LiveTrackingRule)
      ? (value.liveTracking as LiveTrackingRule)
      : "dispatch_and_customers",
    locationHistoryDays: Number.isFinite(days) ? Math.min(Math.max(Math.round(days), 1), 365) : 30,
    style: resolveMapStyle(value.style),
  };
}

/** What a page or an app may know about the maps: no server key, no routing key. */
export interface PublicMapsConfig {
  provider: MapProvider;
  /** OpenStreetMap's tile service, or the store's own; absent on Google. */
  tileUrl?: string;
  attribution?: string;
  /**
   * The map base for a map that draws a MapLibre style: the store's own
   * `/api/maps/style/{light|dark}.json`, or its custom style link. Absent on
   * Google, which draws its own tiles.
   */
  styleUrl?: string;
  styleUrlDark?: string;
  /** Where the base comes from, for the style service. */
  styleSource?: MapStyleSource;
  /** Google's browser key; absent on OpenStreetMap. */
  googleBrowserKey?: string;
  deliveryPin: DeliveryPinRule;
  liveTracking: LiveTrackingRule;
}

/**
 * What the pin and the tracking mean for a store whose rider delivery may be
 * off: with it off there is no delivery for a pin to mark or a rider to follow.
 */
export const deliveryPinRule = (config: MapsConfig, deliveryEnabled: boolean): DeliveryPinRule =>
  deliveryEnabled ? config.deliveryPin : "off";

export const liveTrackingRule = (config: MapsConfig, deliveryEnabled: boolean): LiveTrackingRule =>
  deliveryEnabled ? config.liveTracking : "off";

/** The style links a map is given (plan §5.1): the store's own service, or the custom style as the store typed it. */
export function mapStyleUrls(config: MapsConfig): { styleUrl: string; styleUrlDark: string } | undefined {
  if (config.effectiveProvider === "google") return undefined;
  const { source, styleUrl, styleUrlDark } = config.style;
  if (source === "custom") {
    const light = styleUrl ?? styleUrlDark;
    const dark = styleUrlDark ?? styleUrl;
    return light && dark ? { styleUrl: light, styleUrlDark: dark } : undefined;
  }
  const base = `${appBaseUrl()}/api/maps/style`;
  return { styleUrl: `${base}/light.json`, styleUrlDark: `${base}/dark.json` };
}

export function publicMapsConfig(config: MapsConfig, options: { deliveryEnabled?: boolean } = {}): PublicMapsConfig {
  const google = config.effectiveProvider === "google";
  const deliveryEnabled = options.deliveryEnabled ?? true;
  return {
    provider: config.effectiveProvider,
    ...(google
      ? { googleBrowserKey: config.googleBrowserKey }
      : { tileUrl: config.tileUrl, attribution: OSM_ATTRIBUTION, ...mapStyleUrls(config), styleSource: config.style.source }),
    deliveryPin: deliveryPinRule(config, deliveryEnabled),
    liveTracking: liveTrackingRule(config, deliveryEnabled),
  };
}
