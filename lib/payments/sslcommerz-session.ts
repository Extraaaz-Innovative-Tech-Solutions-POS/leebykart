import { ValidationError } from "@/lib/api/errors";
import {
  SSLCOMMERZ_MAX_AMOUNT,
  SSLCOMMERZ_MIN_AMOUNT,
  type SslcommerzAddress,
} from "@/lib/payments/sslcommerz";
import { bangladeshMobile } from "@/lib/sms/phone";

/**
 * The shopper-facing half of an SSLCommerz session — the customer and
 * shipping blocks, the phone, the amount limits — shared by every place that
 * opens one: checkout, the Pay now link, a pre-order balance and a vendor's
 * platform payment. One spelling, so a session opened from any of them carries
 * the same fields.
 */

/** Where SSLCommerz sends the payer back: one URL per outcome. */
export interface SslcommerzReturnUrls {
  success: string;
  fail: string;
  cancel: string;
}

/** An address as an order, a checkout or a vendor profile holds one. */
export type SslcommerzSourceAddress = {
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  street?: string | null;
  apartment?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  phone?: string | null;
};

/** The country SSLCommerz prints on its page: the name, from an ISO code. */
export function sslcommerzCountryName(country: string | null | undefined): string {
  const value = String(country || "").trim();
  if (!/^[a-z]{2}$/i.test(value)) return value || "Bangladesh";
  try {
    return (
      new Intl.DisplayNames(["en"], { type: "region" }).of(value.toUpperCase()) ||
      value
    );
  } catch {
    return value;
  }
}

/** A Storify address as SSLCommerz's `cus_*` / `ship_*` block. */
export function sslcommerzAddress(
  address: SslcommerzSourceAddress | null | undefined,
  fallbackName = "Customer",
): SslcommerzAddress {
  const name =
    address?.fullName?.trim() ||
    [address?.firstName, address?.lastName].filter(Boolean).join(" ").trim() ||
    fallbackName;
  return {
    name,
    address1: address?.street?.trim() || address?.city?.trim() || "N/A",
    address2: address?.apartment?.trim() || undefined,
    city: address?.city?.trim() || "N/A",
    state: address?.state?.trim() || undefined,
    // Mandatory on SSLCommerz's side and optional on a Storify address; the
    // gateway only prints it.
    postcode: address?.postalCode?.trim() || "0000",
    country: sslcommerzCountryName(address?.country),
  };
}

/**
 * `cus_phone`: the local form of a Bangladeshi mobile number (`01XXXXXXXXX`),
 * through the one shared rule. A number that is not one — an international
 * card holder's — goes as typed: SSLCommerz takes any. The first of
 * `candidates` with something in it is used.
 */
export function sslcommerzPhone(
  ...candidates: Array<string | null | undefined>
): string {
  const raw = candidates.map((value) => String(value || "").trim()).find(Boolean) || "";
  const phone = bangladeshMobile(raw)?.local ?? raw;
  if (!phone) {
    throw new ValidationError({
      phone: ["A phone number is required for SSLCommerz checkout"],
    });
  }
  return phone;
}

/** Refuses an amount SSLCommerz opens no session for. */
export function assertSslcommerzAmount(amount: number): void {
  if (amount < SSLCOMMERZ_MIN_AMOUNT || amount > SSLCOMMERZ_MAX_AMOUNT) {
    throw new ValidationError(
      `SSLCommerz takes payments from ৳${SSLCOMMERZ_MIN_AMOUNT} to ৳${SSLCOMMERZ_MAX_AMOUNT.toLocaleString("en")}`,
    );
  }
}

/** The items line SSLCommerz shows: the products' names, or "Order". */
export function sslcommerzProductName(
  names: Array<string | null | undefined>,
  fallback = "Order",
): string {
  return (
    names
      .map((name) => String(name || "").trim())
      .filter(Boolean)
      .join(", ")
      .slice(0, 255) || fallback
  );
}
