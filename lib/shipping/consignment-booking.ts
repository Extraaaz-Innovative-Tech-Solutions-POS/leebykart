import "server-only";
import type { ClientSession } from "mongoose";
import { ConflictError } from "@/lib/api/errors";
import { ConsignmentBooking } from "@/models/consignment-booking.model";

export function bookingKey(orderId: unknown, subOrderId: unknown): string {
  return `${String(orderId)}:${String(subOrderId)}`;
}

export function carrierBookingOwner(shipment: { _id: unknown; bookingSequence?: number }): string {
  return `carrier:${String(shipment._id)}:${shipment.bookingSequence ?? 0}`;
}

export async function acquireConsignmentBooking(params: {
  orderId: unknown;
  subOrderId: unknown;
  owner: string;
  session?: ClientSession;
}): Promise<void> {
  try {
    // The _id index arbitrates across providers. An existing different owner
    // makes the upsert collide; retrying the same owner is idempotent.
    await ConsignmentBooking.updateOne(
      { _id: bookingKey(params.orderId, params.subOrderId), owner: params.owner },
      { $setOnInsert: { orderId: params.orderId, subOrderId: params.subOrderId, createdAt: new Date() } },
      { upsert: true, session: params.session },
    );
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      throw new ConflictError("This parcel is already booked with a courier or rider.", { reason: "CONSIGNMENT_BOOKED" });
    }
    throw error;
  }
}

export async function releaseConsignmentBooking(params: {
  orderId: unknown;
  subOrderId: unknown;
  owner: string;
  session?: ClientSession;
}): Promise<void> {
  await ConsignmentBooking.deleteOne(
    { _id: bookingKey(params.orderId, params.subOrderId), owner: params.owner },
    { session: params.session },
  );
}
