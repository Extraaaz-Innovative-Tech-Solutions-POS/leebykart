import { ValidationError } from "@/lib/api/errors";
import { getDefaultVendorIds } from "@/lib/finance/post-events";
import { checkoutHasRiderParcels } from "./rider-parcels";
import { decideTipOffer, readTipSettings, splitTip, type TipOffer } from "./tip-rules";

/**
 * The rider tip at checkout (module spec §10): whether the cart is offered one,
 * and where an order's tip is kept once it is placed. Kept apart from the
 * refunds (`tips.ts`) so the checkout and the order builders do not carry them.
 */

/**
 * Whether the checkout offers a tip on this cart, and with which presets and
 * maximum. Asked before the order exists, from the cart's sellers.
 */
export async function checkoutTipOffer(params: {
  settings: {
    riderPay?: { tips?: { enabled?: boolean | null; presets?: number[] | null; maximum?: number | null } | null } | null;
    delivery?: { enabled?: boolean | null } | null;
    shipping?: { codCollectedBy?: string | null } | null;
  } | null;
  currency: string;
  /** The order vendor of each line of the cart; read only when the store takes tips. */
  vendorIds: () => Promise<readonly string[]>;
  pickup: boolean;
  digitalOnly: boolean;
  paymentMethod?: string | null;
}): Promise<TipOffer> {
  const tipSettings = readTipSettings(params.settings, params.currency);
  const deliveryEnabled = Boolean(params.settings?.delivery?.enabled);
  // Nothing to look up for a store that does not take tips.
  const hasRiderParcels =
    tipSettings.enabled && deliveryEnabled
      ? await checkoutHasRiderParcels({
          deliveryEnabled,
          pickup: params.pickup,
          digitalOnly: params.digitalOnly,
          vendorIds: await params.vendorIds(),
          paymentMethod: params.paymentMethod,
          codCollectedByDefault: params.settings?.shipping?.codCollectedBy,
        })
      : false;
  return decideTipOffer({
    settings: tipSettings,
    deliveryEnabled,
    hasRiderParcels,
    paymentMethod: params.paymentMethod,
  });
}

/**
 * Put the tip on the consignments of an order being written: split equally
 * across those a store rider will carry (the store's own, not a pickup). The
 * checkout only prices a tip it has offered, so a cart with nowhere to put it
 * is a bug upstream and is refused rather than left floating in the total;
 * `strict: false` is for an order written after the card was charged.
 */
export async function applyTipToSubOrders(
  subOrders: Array<{ vendorId: unknown; tip?: number; fulfillment?: { method?: string | null } | null }>,
  tip: number,
  currency: string,
  options: { strict?: boolean } = {},
): Promise<void> {
  if (!(tip > 0)) return;
  const own = await getDefaultVendorIds();
  const carried = subOrders.filter(
    (sub) => own.has(String(sub.vendorId)) && sub.fulfillment?.method !== "pickup",
  );
  // A tip already paid is never refused. With no parcel a store rider can
  // carry it sits on all of them (the tip sweep gives it back to the customer).
  if (carried.length === 0 && options.strict !== false) {
    throw new ValidationError({ tip: ["Tips are not available for this order."] });
  }
  const holders = carried.length > 0 ? carried : subOrders;
  splitTip(tip, holders.length, currency).forEach((part, index) => {
    holders[index]!.tip = part;
  });
}
