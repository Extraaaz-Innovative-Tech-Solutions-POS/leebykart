import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { notFoundResponse } from "@/lib/api/response";
import { connectDB } from "@/lib/db";
import { isRiderProofKey } from "@/lib/delivery/private-files";
import { privateFileResponse } from "@/lib/storage/private-file-response";
import { DeliveryJob } from "@/models/delivery-job.model";

/**
 * GET /api/admin/dispatch/jobs/[id]/proof — the photo of a delivered parcel,
 * for a dispatcher (module spec §5): a link that expires in five minutes, or
 * the picture streamed where the storage cannot sign one. Never cached.
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:proof", preset: "moderate" } },
  async ({ params }) => {
    if (!Types.ObjectId.isValid(params.id)) return notFoundResponse("Photo");
    await connectDB();
    const job = await DeliveryJob.findById(params.id)
      .select("+proof.photoKey orderNumber")
      .lean<{ orderNumber?: string; proof?: { photoKey?: string } } | null>();
    const key = job?.proof?.photoKey;
    if (!key || !isRiderProofKey(key)) return notFoundResponse("Photo");
    return privateFileResponse(key, {
      filename: `proof-${job?.orderNumber ?? params.id}.jpg`,
      inline: true,
      contentType: "image/jpeg",
    });
  },
);
