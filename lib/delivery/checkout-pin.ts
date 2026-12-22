import { deliveryPinRule, resolveMapsConfig } from "@/lib/maps/config";
import { checkoutHasRiderParcels } from "./rider-parcels";

/** What the shopper is told when the store requires a pin and the order has none. */
export const DELIVERY_PIN_REQUIRED_MESSAGE = "Drop a pin on the map to show where to deliver.";

/**
 * The delivery pin at checkout (module spec §11), for every way of paying that
 * prices a cart: the pin is for a delivery by a store rider, so a pickup or
 * digital order has none to keep and a store that does not use pins keeps none
 * (it is taken off the address here), and where the store requires one an order
 * a store rider will carry is refused without it.
 *
 * Returns whether the pin is required and missing. A caller that is only
 * quoting reports that; one that is placing refuses it.
 */
export async function applyDeliveryPinRule(params: {
  settings: {
    maps?: Parameters<typeof resolveMapsConfig>[0];
    delivery?: { enabled?: boolean | null } | null;
    shipping?: { codCollectedBy?: string | null } | null;
  };
  /** The delivery address as it will be stored; its pin is dropped when it has no use. */
  address: { pin?: { lat: number; lng: number } };
  pickup: boolean;
  digitalOnly: boolean;
  /** An address complete enough to deliver to was given: before then nothing is missing yet. */
  addressGiven: boolean;
  /** The order vendor of each line of the cart; read only when a pin is required and absent. */
  vendorIds: () => Promise<readonly string[]>;
  paymentMethod?: string | null;
}): Promise<{ missing: boolean }> {
  const deliveryEnabled = Boolean(params.settings.delivery?.enabled);
  const rule = deliveryPinRule(resolveMapsConfig(params.settings.maps), deliveryEnabled);
  if (!params.address.pin || params.pickup || params.digitalOnly || rule === "off") {
    delete params.address.pin;
  }
  if (rule !== "required" || params.address.pin || !params.addressGiven) return { missing: false };
  const missing = await checkoutHasRiderParcels({
    deliveryEnabled,
    pickup: params.pickup,
    digitalOnly: params.digitalOnly,
    vendorIds: await params.vendorIds(),
    paymentMethod: params.paymentMethod,
    codCollectedByDefault: params.settings.shipping?.codCollectedBy,
  });
  return { missing };
}
