import { mongoose } from "@/lib/db";

const { Schema } = mongoose;

/**
 * The delivery pin a shopper drops on the map (module spec §11), as the
 * sub-document of an address: on the order's shipping address, on the saved
 * addresses of an account and of a customer profile. Not a GeoJSON point: it
 * is never searched by distance, only read back for the one delivery.
 */
export const DeliveryPinSchema = new Schema(
  {
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
  },
  { _id: false },
);
