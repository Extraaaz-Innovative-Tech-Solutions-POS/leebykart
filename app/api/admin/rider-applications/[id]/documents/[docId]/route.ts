import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { notFoundResponse } from "@/lib/api/response";
import { connectDB } from "@/lib/db";
import { isRiderDocumentKey } from "@/lib/delivery/private-files";
import { privateFileResponse } from "@/lib/storage/private-file-response";
import { RiderApplication } from "@/models/rider-application.model";

/**
 * GET /api/admin/rider-applications/[id]/documents/[docId] — an applicant's
 * document, for a reviewer (module spec §3, §20): a link that expires in five
 * minutes, or the file streamed where the storage cannot sign one. Never cached.
 */
export const GET = withApi<{ id: string; docId: string }>(
  { auth: "admin", rateLimit: { action: "admin:rider-applications:document", preset: "moderate" } },
  async ({ params }) => {
    if (!Types.ObjectId.isValid(params.id) || !Types.ObjectId.isValid(params.docId)) return notFoundResponse("Document");
    await connectDB();
    const application = await RiderApplication.findById(params.id)
      .select("+documents.storageKey documents")
      .lean<{ documents?: Array<{ _id: unknown; storageKey?: string; fileName: string; mimeType: string }> } | null>();
    const document = application?.documents?.find((candidate) => String(candidate._id) === params.docId);
    if (!document?.storageKey || !isRiderDocumentKey(document.storageKey)) return notFoundResponse("Document");
    return privateFileResponse(document.storageKey, {
      filename: document.fileName,
      inline: true,
      contentType: document.mimeType,
    });
  },
);
