import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";

const { Schema, models, model } = mongoose;

/**
 * AI calls per organisation per calendar month (AI-1–AI-6). One row per
 * organisation and month; `calls` is what the cap reads, `byFeature` is the
 * AI cost report. The platform's own calls are metered under "platform".
 */
const NetworkAiUsageSchema = new Schema(
  {
    organisationId: { type: String, required: true },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    calls: { type: Number, default: 0 },
    refused: { type: Number, default: 0 },
    byFeature: { type: Map, of: Number, default: {} },
  },
  { timestamps: true },
);

NetworkAiUsageSchema.index({ organisationId: 1, month: 1 }, { unique: true });

export type NetworkAiUsageRecord = InferSchemaType<typeof NetworkAiUsageSchema> & { _id: mongoose.Types.ObjectId };

export const NetworkAiUsage = (models.NetworkAiUsage ||
  model("NetworkAiUsage", NetworkAiUsageSchema)) as Model<NetworkAiUsageRecord>;
