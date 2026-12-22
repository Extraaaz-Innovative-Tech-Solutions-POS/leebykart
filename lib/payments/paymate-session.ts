/**
 * The shopper-facing half of a PayMate checkout session, shared by every place
 * that opens one, so a session opened from any of them carries the same
 * fields.
 */

/**
 * A number PayMate's checkout can prefill the wallet with: nine digits, no
 * leading 0 and no country code (the guide's example is 911000000), which
 * PayMate turns back into +251. Undefined when none of the candidates is an
 * Ethiopian mobile number — the payer then types their own, as the guide
 * says to do when the number is not known.
 */
export function paymateWalletPhone(
  ...candidates: Array<string | null | undefined>
): string | undefined {
  for (const candidate of candidates) {
    let digits = String(candidate || "").replace(/\D/g, "").replace(/^00/, "");
    if (digits.startsWith("251")) digits = digits.slice(3);
    else if (digits.startsWith("0")) digits = digits.slice(1);
    // Ethio telecom numbers start with 9, Safaricom Ethiopia's with 7.
    if (/^[79]\d{8}$/.test(digits)) return digits;
  }
  return undefined;
}

/** The line PayMate's page shows: the products' names, or the fallback. */
export function paymateDescription(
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
