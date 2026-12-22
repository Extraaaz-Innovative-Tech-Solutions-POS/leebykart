import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";

const { Schema, models, model } = mongoose;

export const TICKET_STATUSES = ["open", "waiting", "resolved", "closed"] as const;
export const TICKET_CATEGORIES = ["order", "payment", "listing", "store", "account", "other"] as const;

/**
 * A support ticket (FR-43). It starts with the seller's nearest branch and
 * moves up the tree one hop at a time; `assignedTo` is the organisation
 * holding it now (null for the platform) and every hop is in `hops`.
 */
const NetworkTicketSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    subject: { type: String, required: true, maxlength: 200 },
    category: { type: String, enum: TICKET_CATEGORIES, default: "other" },
    status: { type: String, enum: TICKET_STATUSES, default: "open", index: true },
    openedBy: { type: String, required: true },
    requesterVendorId: { type: String, index: true },
    requesterOrganisationId: { type: String },
    /** The requester's path, for tree scoping. */
    orgPath: [{ type: String, index: true }],
    assignedTo: { type: String, default: null, index: true },
    networkOrderId: { type: Schema.Types.ObjectId, ref: "NetworkOrder" },
    messages: [
      new Schema(
        { at: { type: Date, default: Date.now }, by: String, byName: String, text: { type: String, maxlength: 5000 }, internal: { type: Boolean, default: false } },
        { _id: false },
      ),
    ],
    hops: [
      new Schema({ at: { type: Date, default: Date.now }, from: String, to: String, by: String, note: String }, { _id: false }),
    ],
    resolvedAt: { type: Date },
  },
  { timestamps: true },
);

NetworkTicketSchema.index({ status: 1, updatedAt: -1 });

export type NetworkTicketRecord = InferSchemaType<typeof NetworkTicketSchema> & {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const NetworkTicket = (models.NetworkTicket || model("NetworkTicket", NetworkTicketSchema)) as Model<NetworkTicketRecord>;
