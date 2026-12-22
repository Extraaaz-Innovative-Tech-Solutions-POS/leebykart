import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * The route of one parcel while it is carried (module spec §11, §19): the
 * points the Rider app sent between pickup and the end of the job, in time
 * order. One row per job. A dispatcher can view a rider's route for any job;
 * it is deleted after the retention period (Settings → Maps, 30 days by
 * default; lib/delivery/retention.ts).
 */
export interface IRiderTrackPoint {
  lat: number;
  lng: number;
  at: Date;
  accuracy?: number;
}

export interface IRiderTrack {
  _id: Types.ObjectId;
  jobId: Types.ObjectId;
  riderId: Types.ObjectId;
  orderId?: Types.ObjectId;
  points: IRiderTrackPoint[];
  /** The newest point, kept apart so the next batch is thinned against it without reading the route. */
  last?: IRiderTrackPoint;
  startedAt: Date;
  lastAt: Date;
}

/** The most points one parcel's route keeps: about a day at one every 40 seconds, the oldest first out. */
export const TRACK_MAX_POINTS = 2000;

const RiderTrackSchema = new Schema<IRiderTrack>(
  {
    jobId: { type: Schema.Types.ObjectId, ref: "DeliveryJob", required: true, unique: true },
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order" },
    points: {
      type: [
        new Schema<IRiderTrackPoint>(
          {
            lat: { type: Number, required: true, min: -90, max: 90 },
            lng: { type: Number, required: true, min: -180, max: 180 },
            at: { type: Date, required: true },
            accuracy: { type: Number, min: 0 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    last: {
      type: new Schema<IRiderTrackPoint>(
        {
          lat: { type: Number, required: true },
          lng: { type: Number, required: true },
          at: { type: Date, required: true },
          accuracy: { type: Number },
        },
        { _id: false },
      ),
    },
    startedAt: { type: Date, required: true },
    lastAt: { type: Date, required: true },
  },
  { timestamps: false },
);

RiderTrackSchema.index({ riderId: 1, lastAt: -1 });
// The retention sweep deletes routes by age.
RiderTrackSchema.index({ lastAt: 1 });

export const RiderTrack = models.RiderTrack || model<IRiderTrack>("RiderTrack", RiderTrackSchema);
