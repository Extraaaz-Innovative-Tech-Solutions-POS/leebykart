import { ValidationError } from "@/lib/api/errors";
import { isSealedSecret, openMapsSecret, sealMapsSecret } from "./config";
import { unsafeUrlReason } from "./safe-json";

/**
 * The checks and the sealing a save of Settings → Maps goes through (module
 * spec §14, §20). Run after the credential markers have been applied (an empty
 * key means "unchanged" and is gone from the payload; `null` has become
 * `undefined`, "remove it").
 *
 * - The tile service is fetched by the visitor's browser: it must be an
 *   https link with the tile's {z}, {x} and {y} in it.
 * - The routing service is fetched by this server, so it must be a link the
 *   server may follow (lib/maps/safe-json.ts): https, no credentials in it, a
 *   public host.
 * - The keys are credentials: sealed here, so what reaches the database is
 *   never the key itself.
 * - Google needs both its keys before the store can choose it.
 */
type Bag = Record<string, unknown>;

const isBag = (value: unknown): value is Bag => typeof value === "object" && value !== null && !Array.isArray(value);
const has = (bag: Bag | undefined, key: string) => bag !== undefined && Object.prototype.hasOwnProperty.call(bag, key);

/** The key as it will be after this save: what was sent, else what was there. */
function afterSave(sent: Bag | undefined, before: Bag | undefined, key: string): unknown {
  return has(sent, key) ? sent?.[key] : before?.[key];
}

export function validateMapsSettings(data: Bag, before?: unknown): void {
  const errors: Record<string, string[]> = {};
  const osm = isBag(data.osm) ? data.osm : undefined;
  const google = isBag(data.google) ? data.google : undefined;
  const was = isBag(before) ? before : undefined;
  const wasGoogle = isBag(was?.google) ? (was?.google as Bag) : undefined;

  // ---- links
  if (osm && typeof osm.tileUrl === "string" && osm.tileUrl.trim()) {
    const link = osm.tileUrl.trim();
    if (!/\{z\}/.test(link) || !/\{x\}/.test(link) || !/\{y\}/.test(link)) {
      errors["osm.tileUrl"] = ["Include {z}, {x} and {y} in the tile link."];
    } else {
      let parsed: URL | null = null;
      try {
        parsed = new URL(link.replace(/\{[a-z]\}/g, "0"));
      } catch {
        errors["osm.tileUrl"] = ["Enter a valid link."];
      }
      if (parsed && parsed.protocol !== "https:") errors["osm.tileUrl"] = ["The tile link must start with https://."];
      else if (parsed && (parsed.username || parsed.password)) errors["osm.tileUrl"] = ["The tile link must not carry a user name or password."];
    }
    osm.tileUrl = link;
  }
  if (osm && typeof osm.routingUrl === "string" && osm.routingUrl.trim()) {
    const link = osm.routingUrl.trim().replace(/\/+$/, "");
    const reason = unsafeUrlReason(link);
    if (reason) errors["osm.routingUrl"] = [`The routing link ${reason}.`];
    else if (new URL(link).search || new URL(link).hash) errors["osm.routingUrl"] = ["Enter the service's address without a query."];
    osm.routingUrl = link;
  }

  // ---- keys: sealed, never stored as typed
  const seal = (bag: Bag | undefined, key: string, path: string) => {
    const value = bag?.[key];
    if (typeof value !== "string" || !value.trim()) return;
    if (isSealedSecret(value)) {
      errors[path] = ["Enter the key itself."];
      return;
    }
    try {
      (bag as Bag)[key] = sealMapsSecret(value);
    } catch {
      errors[path] = ["Set DELIVERY_ENCRYPTION_KEY (or MESSAGING_ENCRYPTION_KEY, at least 32 characters) on the server to store keys."];
    }
  };
  seal(google, "serverKey", "google.serverKey");
  seal(osm, "routingKey", "osm.routingKey");

  // ---- Google needs both of its keys
  if (data.provider === "google") {
    const server = afterSave(google, wasGoogle, "serverKey");
    const browser = afterSave(google, wasGoogle, "browserKey");
    if (typeof server !== "string" || !server.trim() || !openMapsSecret(server)) {
      errors["google.serverKey"] = ["Add the Google server key to use Google Maps."];
    }
    if (typeof browser !== "string" || !browser.trim()) {
      errors["google.browserKey"] = ["Add the Google browser key to use Google Maps."];
    }
  }

  if (Object.keys(errors).length) throw new ValidationError(errors);
}
