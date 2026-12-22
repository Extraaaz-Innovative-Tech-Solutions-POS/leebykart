/** Pixel IDs are public numeric identifiers, never executable configuration. */
export function normalizeMetaPixelId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const id = value.trim();
  return /^\d+$/.test(id) ? id : undefined;
}
