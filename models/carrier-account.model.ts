import { mongoose } from "@/lib/db";

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  secret: { type: mongoose.Schema.Types.Mixed, required: true, select: false },
  createdAt: { type: Date, default: Date.now },
});

export const CarrierAccount = mongoose.models.CarrierAccount || mongoose.model("CarrierAccount", schema);
