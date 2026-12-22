import "server-only";
import { getVisitorCountry } from "@/lib/consent/visitor-country";

/**
 * `_meta.consentGeo`: the country this server reads off the admin's own
 * request, the same way it reads a visitor's (lib/consent/visitor-country.ts).
 * `null` means no edge network adds a country header here, so "Regions"
 * cookie consent shows the banner to every visitor — the Analytics tab says
 * so. Added by both the settings route and the server-rendered settings
 * layout, which seeds the same payload.
 */
export function withConsentGeo<T extends Record<string, unknown>>(
  payload: T,
  headers: { get(name: string): string | null },
): T {
  const meta = (payload._meta ?? {}) as Record<string, unknown>;
  meta.consentGeo = { country: getVisitorCountry(headers) };
  (payload as Record<string, unknown>)._meta = meta;
  return payload;
}
