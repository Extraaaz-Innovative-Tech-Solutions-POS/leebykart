import {
  isSupportedCountry,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/min";
import { countryCodeForValue } from "@/lib/intl/country-availability";

/**
 * Turn a phone number as people actually type it into the E.164 form an SMS
 * provider accepts ("+8801712345678"), or nothing.
 *
 * Every number this app holds is free text: a checkout's shipping phone, a
 * profile phone, a vendor's store phone. Most are written the national way
 * ("01712-345678", "(202) 555-0100", "07911 123456"), which only means
 * something next to a country — so the caller passes the country the number
 * was entered for (the shipping address's, the vendor's) and the store's
 * default as the fallback. A number already written internationally ("+44…",
 * "0044…", or the country code without a plus) needs neither.
 *
 * Returns undefined for anything that does not parse to a valid number rather
 * than guessing: a text sent to a wrong number is billed and read by a
 * stranger, which is worse than one not sent at all.
 */
export function normalizePhoneNumber(
  raw: unknown,
  options: {
    /** ISO-2 code or a country name — where this number was entered. */
    country?: unknown;
    /** ISO-2 code or a country name — the store's fallback. */
    defaultCountry?: unknown;
  } = {},
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  if (!/\d/.test(value)) return undefined;

  const parsed = parsePhoneNumberFromString(
    value,
    toCountryCode(options.country) ?? toCountryCode(options.defaultCountry),
  );
  return parsed?.isValid() ? parsed.number : undefined;
}

/** A Bangladeshi mobile number in each shape the country's gateways ask for. */
export type BangladeshMobile = {
  /** "+8801712345678" — the form this app stores and Twilio takes. */
  e164: string;
  /** "01712345678" — Steadfast's recipient phone, bKash's wallet prefill. */
  local: string;
  /** "8801712345678" — MiM SMS's mobile number. */
  msisdn: string;
};

/** +880, a mobile operator prefix (013–019), then eight digits. */
const BANGLADESH_MOBILE = /^\+8801[3-9]\d{8}$/;

/**
 * A Bangladeshi mobile number, or nothing.
 *
 * Steadfast, bKash, SSLCommerz and MiM SMS each want the same number written a
 * different way, and a courier rider, a bKash wallet and a text message all
 * need a mobile. One rule here so the four cannot drift apart: the number is
 * read as `normalizePhoneNumber` reads any number — as entered in Bangladesh
 * unless it says otherwise — and kept only when it is on a Bangladeshi mobile
 * operator.
 */
export function bangladeshMobile(raw: unknown): BangladeshMobile | undefined {
  const e164 = normalizePhoneNumber(raw, { country: "BD" });
  if (!e164 || !BANGLADESH_MOBILE.test(e164)) return undefined;
  return { e164, local: `0${e164.slice(4)}`, msisdn: e164.slice(1) };
}

/** The ISO-2 code libphonenumber knows for a stored country value, if any. */
function toCountryCode(value: unknown): CountryCode | undefined {
  const code = countryCodeForValue(value);
  return code && isSupportedCountry(code) ? code : undefined;
}

/**
 * A phone number for logs and admin screens, with the middle hidden:
 * "+880•••••5678". Enough to recognise a number you already know, not enough
 * to harvest one from a shared screen.
 */
export function maskPhoneNumber(e164: string): string {
  if (e164.length <= 7) return e164;
  return `${e164.slice(0, 4)}${"•".repeat(Math.max(3, e164.length - 8))}${e164.slice(-4)}`;
}
