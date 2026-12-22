/**
 * The chrome-less per-section preview route (`/{locale}/section-preview/…`),
 * shared by the pieces that must recognise it without importing anything
 * server-side: the root layout (to skip app-wide providers), the client
 * instrumentation (to keep analytics out of preview frames) and the preview
 * redirect that builds its URLs.
 */
export const SECTION_PREVIEW_SEGMENT = "section-preview";

/** The Vendor CMS builder's per-section frames — the same kind of document. */
export const VENDOR_SECTION_PREVIEW_SEGMENT = "vendor-section-preview";

/**
 * The shopper app's phone preview (Online Store → Mobile App → Customize):
 * the whole phone screen, or one section of it — the same kind of document.
 */
export const APP_PREVIEW_SEGMENT = "app-preview";

export function isSectionPreviewPath(
  pathname: string | null | undefined,
): boolean {
  if (!pathname) return false;
  const path = pathname.split("?", 1)[0];
  return new RegExp(
    `^/[A-Za-z-]+/(?:${SECTION_PREVIEW_SEGMENT}|${VENDOR_SECTION_PREVIEW_SEGMENT}|${APP_PREVIEW_SEGMENT})(/|$)`,
  ).test(path);
}
