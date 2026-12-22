/**
 * Affiliate tax/KYC document references (P4-2).
 *
 * Same shape and reasoning as `lib/vendors/vendor-documents.ts`: these are
 * identity/tax documents, so every upload lands in PRIVATE storage
 * (uploadPrivateFile) and `Affiliate.tax.documentKey` stores the storage KEY,
 * never a URL — resolvable only through the admin-authenticated download
 * route. Kept free of server imports: the account-side upload field needs
 * the key check to build its own state without pulling in server code.
 */


export const AFFILIATE_TAX_DOCUMENT_KEY_PREFIX = "affiliate-tax-documents/";

/** Accepted document formats — same set vendor verification accepts. */
export const AFFILIATE_TAX_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export const AFFILIATE_TAX_DOCUMENT_ACCEPT =
  AFFILIATE_TAX_DOCUMENT_MIME_TYPES.join(",");

export const AFFILIATE_TAX_DOCUMENT_MAX_SIZE_MB = 10;

const SAFE_KEY_SEGMENT = /^[a-zA-Z0-9._-]+$/;

/** Storage scope for one affiliate's own tax documents. */
export function affiliateTaxDocumentScope(userId: string): string {
  const segment = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `${AFFILIATE_TAX_DOCUMENT_KEY_PREFIX}${segment || "unscoped"}/`;
}

/**
 * A private-storage key minted by the affiliate tax document upload route.
 * The segment check is what keeps the download route scoped: a "." / ".."
 * segment would let a crafted key escape the affiliate-tax-documents/ prefix
 * on the local provider and read other private files.
 */
export function isAffiliateTaxDocumentKey(value: unknown): boolean {
  if (typeof value !== "string") return false;
  if (!value.startsWith(AFFILIATE_TAX_DOCUMENT_KEY_PREFIX)) return false;
  if (value.length > 512) return false;
  const segments = value.split("/");
  return segments.every(
    (segment) =>
      SAFE_KEY_SEGMENT.test(segment) && segment !== "." && segment !== "..",
  );
}

export function isAffiliateTaxDocumentOwnedBy(key: unknown, userId: string): key is string {
  return isAffiliateTaxDocumentKey(key) && (key as string).startsWith(affiliateTaxDocumentScope(userId));
}

/** Where the admin UI's "View" link points — the authenticated download route. */
export function affiliateTaxDocumentViewUrl(key: string): string {
  return `/api/admin/affiliates/documents?key=${encodeURIComponent(key)}`;
}
