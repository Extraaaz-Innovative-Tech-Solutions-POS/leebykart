import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A rider's latest position while on duty (module spec §11, §19): one row per
 * rider, replaced by every location the Rider app sends, and removed when
 * they go off duty. Only the latest is kept; the route of a parcel is
 * RiderTrack's. Dispatchers see every rider on duty here; a customer sees
 * their own rider's, and only between pickup and delivery.
 */
export interface IRiderPresence {
  _id: Types.ObjectId;
  riderId: Types.ObjectId;
  lat: number;
  lng: number;
  /** `lat`/`lng` as GeoJSON `[lng, lat]` (2dsphere), for the dispatch engine's `$geoNear`. Written with every reading. */
  point?: { type: "Point"; coordinates: [number, number] };
  /** Metres, as the phone reported it. */
  accuracy?: number;
  /** Metres per second. */
  speed?: number;
  /** Degrees clockwise from north. */
  heading?: number;
  /** When the phone took the reading. */
  at: Date;
  /** When the server got it. */
  receivedAt: Date;
}

const RiderPresenceSchema = new Schema<IRiderPresence>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    point: {
      type: new Schema(
        {
          type: { type: String, enum: ["Point"], required: true },
          coordinates: { type: [Number], required: true },
        },
        { _id: false },
      ),
    },
    accuracy: { type: Number, min: 0 },
    speed: { type: Number, min: 0 },
    heading: { type: Number, min: 0, max: 360 },
    at: { type: Date, required: true },
    receivedAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: false },
);

// A rider who went quiet without going off duty (a phone that died) leaves a
// row behind; it is dropped a day after its last reading.
RiderPresenceSchema.index({ at: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

// Riders near a pickup (Delivery v2 matching). A row with no `point` yet is skipped by the index.
RiderPresenceSchema.index({ point: "2dsphere" });

export const RiderPresence =
  models.RiderPresence || model<IRiderPresence>("RiderPresence", RiderPresenceSchema);
