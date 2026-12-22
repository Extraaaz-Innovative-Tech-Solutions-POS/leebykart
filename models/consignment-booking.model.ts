import { mongoose } from "@/lib/db";

/** A durable owner, shared by every carrier and the store's rider fleet. */
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  owner: { type: String, required: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, required: true },
  subOrderId: { type: mongoose.Schema.Types.ObjectId, required: true },
  createdAt: { type: Date, default: Date.now },
});

export const ConsignmentBooking = mongoose.models.ConsignmentBooking ||
  mongoose.model("ConsignmentBooking", schema);
