/**
 * The shopper's saved addresses: the address book checkout fills itself from.
 *
 * Every change answers with the whole book, which is short: the app replaces
 * what it shows in one go, default and all. There is always exactly one
 * default while the book is not empty.
 *
 * An address may carry the delivery pin the shopper dropped on the map
 * (`pin`, module spec §11): where a rider takes the parcel. It is the
 * shopper's own, sent back to them and no one else.
 */
import * as z from "zod";

/** A point the shopper dropped on the map, in degrees. */
export const DeliveryPin = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type DeliveryPin = z.infer<typeof DeliveryPin>;

export const Address = z.object({
  /** Names the address in PATCH, DELETE and PUT …/default. */
  id: z.string(),
  /** "home", "work" or "other" today; show another value as it is. */
  label: z.string(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  street: z.string(),
  apartment: z.string().optional(),
  city: z.string(),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  /** As the store's country list writes it. */
  country: z.string(),
  phone: z.string().optional(),
  isDefault: z.boolean(),
  /** The delivery pin, when the shopper dropped one. */
  pin: DeliveryPin.optional(),
});
export type Address = z.infer<typeof Address>;

/** GET /addresses, and the answer to every change. */
export const AddressBook = z.object({
  items: z.array(Address),
});
export type AddressBook = z.infer<typeof AddressBook>;

export const ADDRESS_LABELS = ["home", "work", "other"] as const;

/**
 * POST /addresses. The store decides which countries it serves and may ask
 * for more than this requires: a refusal names the field.
 */
export const AddressRequest = z.object({
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  street: z.string().min(1).max(200),
  apartment: z.string().max(100).optional(),
  city: z.string().min(1).max(100),
  state: z.string().max(100).optional(),
  postalCode: z.string().max(20).optional(),
  country: z.string().min(1).max(100),
  phone: z.string().max(50).optional(),
  label: z.enum(ADDRESS_LABELS).optional(),
  /** Make it the default. The first address always is. */
  isDefault: z.boolean().optional(),
  /**
   * The delivery pin. `null` removes it. A pin that is not sent is kept,
   * unless the street, city, postcode or country changed: then it is dropped,
   * since it no longer marks this address.
   */
  pin: DeliveryPin.nullable().optional(),
});
export type AddressRequest = z.infer<typeof AddressRequest>;

/** PATCH /addresses/{id}: only the fields sent change. */
export const AddressUpdateRequest = AddressRequest.partial();
export type AddressUpdateRequest = z.infer<typeof AddressUpdateRequest>;
