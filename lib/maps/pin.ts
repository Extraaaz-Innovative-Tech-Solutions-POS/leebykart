import { isUsablePoint, type MapPoint } from "./types";

/**
 * The delivery pin (module spec §11): the point the shopper dropped on the map
 * at checkout, kept on the order's shipping address and on a saved address.
 * It is the shopper's own and is shown only to them, to the staff handling the
 * order and to the assigned rider while the job is open (§20). It is never put
 * in a link, a cookie or an analytics event.
 */
export type DeliveryPin = MapPoint;

/** About 0.1 m: a map click is never finer than that, and equal pins compare equal. */
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/** A pin read back from stored or sent data, or nothing when it is not a usable point. */
export function readPin(value: unknown): DeliveryPin | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { lat, lng } = value as { lat?: unknown; lng?: unknown };
  return isUsablePoint(lat, lng) ? { lat: round6(lat as number), lng: round6(lng as number) } : undefined;
}

/** An address in any of its shapes: the words are read by name, whatever else it carries. */
type AddressLike = Record<string, unknown>;

const normalize = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** The words of an address, normalised: what has to change for the old pin to stop being right. */
export function addressWords(address: AddressLike | null | undefined): string {
  return [address?.street, address?.apartment, address?.city, address?.state, address?.postalCode, address?.country]
    .map(normalize)
    .join("|");
}

export const addressWordsChanged = (before: AddressLike | null | undefined, after: AddressLike | null | undefined) =>
  addressWords(before) !== addressWords(after);
